import { v } from "convex/values";
import { internal } from "../_generated/api";
import {
  type ActionCtx,
  internalAction,
  internalQuery,
} from "../_generated/server";
import {
  modeIntegrationIds,
  motoIntegrationId,
} from "../donations/applyTransaction";
import { syncSubscription } from "../donations/monthly";
import { donationSettings, type PaymobMode } from "../donations/settings";
import { paymobModeValidator } from "../donations/validators";
import { getPaymobClient, type PaymobClient } from "./client";
import { PaymobError } from "./errors";
import { errorCode, isPaymobId } from "./process";

// The daily monthly check (YKPAY plan item 14, R1, R5, R7). A lost
// subscription callback must not leave a card being charged that we don't
// know about and nobody can stop, so once a day:
//
// 1. Every subscription on our shared plan(s) for this mode is listed from
//    Paymob. Only plans saved in `paymobPlans` for this mode and its MOTO
//    integration are listed, and only subscriptions carrying this mode's
//    integration ID on one of those plans are touched (R7); the client
//    refuses anything else with NOT_OURS too.
// 2. Each live one (active or suspended there), and each cancelled one
//    whose gift isn't ended here, is read again and synced
//    (convex/donations/monthly.ts syncSubscription): payments we missed are
//    applied, an unknown one is linked by its first payment or alerted,
//    cancelled there ends the gift, suspended there makes it
//    `payment_failed`, and live there but ended here is cancelled again and
//    alerted.
// 3. Every gift live here (active, payment_failed, stopping) whose
//    subscription the listing didn't show is read by its ID too. One that
//    Paymob says is missing or not ours is alerted.
//
// Each subscription is read and synced on its own: one failing to load is
// logged (a code only) and left for the next run, never stopping the rest.
// Every change goes through the pure rules, so a second run changes
// nothing. Runs while donations are closed (R8); does nothing while they are
// unavailable.

/** Subscriptions one batch reads; each batch is one action. */
export const SUBSCRIPTION_CHECK_BATCH = 10;

/** Gifts per live state the check reads in one run. */
const LIVE_GIFT_LIMIT = 2000;

/** Logs a code only: never an ID list, a body or a key. */
function warn(event: string, code: string): void {
  console.warn(event, { code });
}

/** Our plans for this mode on its MOTO integration (R7). */
export const checkPlans = internalQuery({
  args: { mode: paymobModeValidator, integrationId: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { mode, integrationId }) => {
    const rows = await ctx.db
      .query("paymobPlans")
      .withIndex("by_mode", (q) => q.eq("mode", mode))
      .take(50);
    return rows
      .filter((row) => row.integrationId === integrationId)
      .map((row) => row.paymobPlanId);
  },
});

/** Which of these subscriptions a gift of this mode has, and its state. */
export const giftStates = internalQuery({
  args: { mode: paymobModeValidator, subscriptionIds: v.array(v.string()) },
  returns: v.array(
    v.object({ subscriptionId: v.string(), ended: v.boolean() }),
  ),
  handler: async (ctx, { mode, subscriptionIds }) => {
    const found: { subscriptionId: string; ended: boolean }[] = [];
    for (const subscriptionId of subscriptionIds) {
      const gift = await ctx.db
        .query("monthlyGifts")
        .withIndex("by_paymob_subscription", (q) =>
          q.eq("paymobSubscriptionId", subscriptionId),
        )
        .first();
      if (gift && gift.mode === mode) {
        found.push({ subscriptionId, ended: gift.state === "ended" });
      }
    }
    return found;
  },
});

/** The subscriptions of every gift of this mode live here. */
export const liveGiftSubscriptions = internalQuery({
  args: { mode: paymobModeValidator },
  returns: v.array(v.string()),
  handler: async (ctx, { mode }) => {
    const ids: string[] = [];
    for (const state of ["active", "payment_failed", "stopping"] as const) {
      const gifts = await ctx.db
        .query("monthlyGifts")
        .withIndex("by_state_created", (q) => q.eq("state", state))
        .take(LIVE_GIFT_LIMIT);
      for (const gift of gifts) {
        if (gift.mode === mode && gift.paymobSubscriptionId !== undefined) {
          ids.push(gift.paymobSubscriptionId);
        }
      }
    }
    return ids;
  },
});

/** The client and mode, or null when donations are unavailable. */
function paymobFor(
  ctx: ActionCtx,
): { paymob: PaymobClient; mode: PaymobMode; motoId: number } | null {
  const settings = donationSettings();
  if (!settings.available) return null;
  const motoId = motoIntegrationId(settings);
  // No MOTO integration: no plan or subscription exists for this mode.
  if (motoId === undefined) return null;
  try {
    return {
      paymob: getPaymobClient(ctx, settings),
      mode: settings.mode,
      motoId,
    };
  } catch (error) {
    warn("PAYMOB_SUBSCRIPTION_CHECK_UNAVAILABLE", errorCode(error));
    return null;
  }
}

/**
 * The daily job (crons.ts): lists our plans' subscriptions, picks the ones
 * to read, and hands them to checkBatch, SUBSCRIPTION_CHECK_BATCH at a time.
 */
export const dailySubscriptionCheck = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx): Promise<null> => {
    const client = paymobFor(ctx);
    if (!client) return null;
    const { paymob, mode, motoId } = client;
    const settings = donationSettings();
    const integrations = modeIntegrationIds(settings);

    const planIds: string[] = await ctx.runQuery(
      internal.paymob.subscriptionCheck.checkPlans,
      { mode, integrationId: motoId },
    );

    // Step 1: what Paymob lists on our plans.
    const listed = new Map<string, "active" | "suspended" | "canceled">();
    for (const planId of planIds) {
      try {
        const { subscriptions, complete } =
          await paymob.listPlanSubscriptions(planId);
        if (!complete) warn("PAYMOB_SUBSCRIPTION_CHECK_LIST", "INCOMPLETE");
        for (const sub of subscriptions) {
          // Belt and braces over the client's own check (R7).
          if (sub.paymobPlanId !== planId) continue;
          if (!integrations.has(sub.integrationId)) continue;
          if (!isPaymobId(sub.id)) continue;
          listed.set(sub.id, sub.state);
        }
      } catch (error) {
        // Step 3 still reads every gift live here by its ID.
        warn("PAYMOB_SUBSCRIPTION_CHECK_LIST", errorCode(error));
      }
    }

    // Step 2: live there, or cancelled there and not ended here.
    const known: { subscriptionId: string; ended: boolean }[] =
      await ctx.runQuery(internal.paymob.subscriptionCheck.giftStates, {
        mode,
        subscriptionIds: [...listed.keys()],
      });
    const endedHere = new Map(known.map((k) => [k.subscriptionId, k.ended]));
    const toRead = new Set<string>();
    for (const [id, state] of listed) {
      const ended = endedHere.get(id);
      if (state !== "canceled" || ended === false) toRead.add(id);
    }

    // Step 3: every gift live here that the listing didn't show.
    const live: string[] = await ctx.runQuery(
      internal.paymob.subscriptionCheck.liveGiftSubscriptions,
      { mode },
    );
    for (const id of live) {
      if (!listed.has(id) && isPaymobId(id)) toRead.add(id);
    }

    const ids = [...toRead];
    for (let i = 0; i < ids.length; i += SUBSCRIPTION_CHECK_BATCH) {
      await ctx.scheduler.runAfter(
        0,
        internal.paymob.subscriptionCheck.checkBatch,
        { mode, subscriptionIds: ids.slice(i, i + SUBSCRIPTION_CHECK_BATCH) },
      );
    }
    return null;
  },
});

/**
 * Reads each subscription again from Paymob and syncs it with its gift.
 * One that fails to load is logged and left for the next run; one Paymob
 * says is missing or not ours is alerted when a gift has it.
 */
export const checkBatch = internalAction({
  args: { mode: paymobModeValidator, subscriptionIds: v.array(v.string()) },
  returns: v.null(),
  handler: async (ctx, { mode, subscriptionIds }): Promise<null> => {
    const client = paymobFor(ctx);
    if (!client || client.mode !== mode) return null;
    let failed = 0;
    for (const subscriptionId of subscriptionIds) {
      try {
        const subscription =
          await client.paymob.getSubscription(subscriptionId);
        if (subscription.id !== subscriptionId) {
          throw new PaymobError("BAD_RESPONSE");
        }
        await syncSubscription(ctx, client.paymob, mode, subscription);
      } catch (error) {
        failed += 1;
        const code = errorCode(error);
        warn("PAYMOB_SUBSCRIPTION_CHECK_ITEM_FAILED", code);
        if (code === "NOT_FOUND" || code === "NOT_OURS") {
          await ctx.runMutation(
            internal.donations.monthly.subscriptionUnreadable,
            { mode, subscriptionId, code },
          );
        }
      }
    }
    if (failed > 0) {
      console.warn("PAYMOB_SUBSCRIPTION_CHECK_BATCH", { failed });
    }
    return null;
  },
});
