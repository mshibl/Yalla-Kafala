import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { insertStaffAlert } from "../email/outbox";
import type {
  PaymobClient,
  PaymobSubscription,
  PaymobTransaction,
} from "../paymob/client";
import { getPaymobClient } from "../paymob/client";
import { errorCode } from "../paymob/process";
import {
  type AppliedTransaction,
  applyGiftFact,
  paymobTransactionValidator,
  transactionArg,
} from "./applyTransaction";
import { donationSettings, type PaymobMode } from "./settings";
import { paymobModeValidator } from "./validators";

// Monthly gifts and their Paymob subscriptions (YKPAY plan item 12, R1, R2,
// R5, R7).
//
// - The first payment is an ordinary donation (`monthly_first`), started by
//   convex/donations/start.ts and settled by applyTransaction.
// - Its subscription is linked to the gift by the subscription's
//   `initial_transaction` (U3, unchecked against real Paymob), else by the
//   oldest transaction it lists. When no subscription has come 10 minutes
//   after the first payment was paid, checkLink asks Paymob for the
//   subscription of the first payment's transaction ID, and alerts staff
//   only if that fails too.
// - Every subscription callback (and checkLink) reads ALL the
//   subscription's transactions back from Paymob and hands each to
//   applyTransaction with the gift: one Paymob has that no donation has yet
//   becomes a new `monthly_renewal` donation. Order doesn't matter: the
//   rules apply each transaction ID once and a newer payment always wins.
// - A subscription that appears for a gift already stopping or ended is
//   cancelled at once (R5); for an ended gift staff are alerted too (a
//   stopping one is linked first: the donor stopped before it came, and
//   the stop's own retries in convex/donations/stop.ts back the cancel
//   up). A cancel whose outcome is unknown is
//   tried again (cancel reads the state first, so it is never sent twice
//   for a cancelled subscription), then alerted as `stop_overdue`.
// - A live subscription no gift knows about is alerted once
//   (`unknown_subscription`).
//
// Differences with Paymob, fixed whenever a subscription is read (its
// callback, or the daily check in convex/paymob/subscriptionCheck.ts,
// plan item 14):
// - Payments we missed: every transaction is applied (above).
// - Cancelled on Paymob, live here: the gift ends (stop reason `paymob`)
//   and staff are alerted.
// - Suspended on Paymob, active here: the gift is `payment_failed` (a
//   later payment restores it) and staff are alerted. Paymob can resume a
//   suspended subscription, so it isn't treated as a stop.
// - Active or suspended on Paymob, ended here: cancelled again (R5) and
//   alerted.

/** Waits before checkLink looks again when the subscription isn't found. */
export const LINK_RETRY_WAITS_MS = [30 * 60 * 1000, 3 * 60 * 60 * 1000];

/** Waits before an unconfirmed cancel of a stray subscription is tried again. */
export const STRAY_CANCEL_WAITS_MS = [
  5 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
];

const CANCEL_CONFIRMED = { type: "cancel_confirmed" } as const;

/** What linking a subscription found. */
const linkResultValidator = v.union(
  /** Linked now or before: apply its transactions to this gift. */
  v.object({ kind: v.literal("linked"), monthlyGiftId: v.id("monthlyGifts") }),
  /** The gift is stopping or ended: record its charges, cancel it at once. */
  v.object({ kind: v.literal("cancel"), monthlyGiftId: v.id("monthlyGifts") }),
  /** The gift has another subscription, or another mode: alerted, left alone. */
  v.object({
    kind: v.literal("conflict"),
    monthlyGiftId: v.id("monthlyGifts"),
  }),
  /** No gift knows it: alerted once. */
  v.object({ kind: v.literal("unknown") }),
);

type LinkResult =
  | { kind: "linked"; monthlyGiftId: Id<"monthlyGifts"> }
  | { kind: "cancel"; monthlyGiftId: Id<"monthlyGifts"> }
  | { kind: "conflict"; monthlyGiftId: Id<"monthlyGifts"> }
  | { kind: "unknown" };

/** The monthly gift whose first payment is this transaction, if any. */
async function giftOfFirstPayment(
  ctx: MutationCtx,
  tx: AppliedTransaction,
): Promise<Doc<"monthlyGifts"> | null> {
  let donation: Doc<"donations"> | null = await ctx.db
    .query("donations")
    .withIndex("by_paymob_transaction", (q) =>
      q.eq("paymobTransactionId", tx.id),
    )
    .first();
  if (!donation && tx.reference) {
    donation = await ctx.db
      .query("donations")
      .withIndex("by_reference", (q) => q.eq("reference", tx.reference!))
      .unique();
  }
  if (!donation && tx.paymobOrderId) {
    donation = await ctx.db
      .query("donations")
      .withIndex("by_paymob_order", (q) =>
        q.eq("paymobOrderId", tx.paymobOrderId),
      )
      .first();
  }
  if (donation?.kind !== "monthly_first" || !donation.monthlyGiftId) {
    return null;
  }
  return await ctx.db.get(donation.monthlyGiftId);
}

/** One alert per subscription, kind and detail, ever. */
async function raiseSubscriptionAlert(
  ctx: MutationCtx,
  alert: {
    kind:
      | "unknown_subscription"
      | "stop_overdue"
      | "mismatch"
      | "subscription_for_stopped_gift";
    mode: PaymobMode;
    subscriptionId: string;
    monthlyGiftId?: Id<"monthlyGifts">;
    detail: string;
  },
): Promise<void> {
  const earlier = await ctx.db
    .query("staffAlerts")
    .withIndex("by_paymob_subscription", (q) =>
      q.eq("paymobSubscriptionId", alert.subscriptionId),
    )
    .collect();
  if (
    earlier.some(
      (row) => row.kind === alert.kind && row.detail === alert.detail,
    )
  ) {
    return;
  }
  await insertStaffAlert(ctx, {
    kind: alert.kind,
    mode: alert.mode,
    monthlyGiftId: alert.monthlyGiftId,
    paymobSubscriptionId: alert.subscriptionId,
    detail: alert.detail,
    createdAt: Date.now(),
  });
}

/**
 * Finds the gift a subscription read back from Paymob belongs to and links
 * it: by the subscription ID already saved, else by its first payment.
 */
export const linkSubscription = internalMutation({
  args: {
    mode: paymobModeValidator,
    subscriptionId: v.string(),
    subscriptionState: v.union(
      v.literal("active"),
      v.literal("suspended"),
      v.literal("canceled"),
    ),
    initialTransaction: v.optional(paymobTransactionValidator),
  },
  returns: linkResultValidator,
  handler: async (
    ctx,
    { mode, subscriptionId, subscriptionState, initialTransaction },
  ): Promise<LinkResult> => {
    const now = Date.now();
    const known = await ctx.db
      .query("monthlyGifts")
      .withIndex("by_paymob_subscription", (q) =>
        q.eq("paymobSubscriptionId", subscriptionId),
      )
      .first();
    if (known) {
      if (known.mode !== mode) {
        return { kind: "conflict", monthlyGiftId: known._id };
      }
      const live = known.state === "active" || known.state === "payment_failed";
      const note = { subscriptionId };
      if (subscriptionState === "canceled") {
        // Paymob confirms the cancel of a gift being stopped (R5).
        if (known.state === "stopping") {
          await applyGiftFact(ctx, known._id, CANCEL_CONFIRMED, note, now);
        } else if (live) {
          // Cancelled on Paymob (its dashboard, or a lost "canceled"
          // callback): nothing more will be charged, so the gift ends.
          await applyGiftFact(
            ctx,
            known._id,
            { type: "stop_requested", reason: "paymob" },
            note,
            now,
          );
          await applyGiftFact(ctx, known._id, CANCEL_CONFIRMED, note, now);
          await raiseSubscriptionAlert(ctx, {
            kind: "mismatch",
            mode,
            subscriptionId,
            monthlyGiftId: known._id,
            detail: "canceled_on_paymob",
          });
        }
        return { kind: "linked", monthlyGiftId: known._id };
      }
      // Still live on Paymob but ended here: stop it again and alert (R5,
      // plan item 14). A stopping gift's own stop retries handle it.
      if (known.state === "ended") {
        await raiseSubscriptionAlert(ctx, {
          kind: "subscription_for_stopped_gift",
          mode,
          subscriptionId,
          monthlyGiftId: known._id,
          detail: `${subscriptionState}_on_paymob_after_end`,
        });
        return { kind: "cancel", monthlyGiftId: known._id };
      }
      // Suspended on Paymob: nothing is charged, so the gift shows failed
      // until a payment restores it. Paymob can resume it: not a stop.
      if (subscriptionState === "suspended" && known.state === "active") {
        await applyGiftFact(
          ctx,
          known._id,
          { type: "subscription_suspended", at: now },
          note,
          now,
        );
        await raiseSubscriptionAlert(ctx, {
          kind: "mismatch",
          mode,
          subscriptionId,
          monthlyGiftId: known._id,
          detail: "suspended_on_paymob",
        });
      }
      return { kind: "linked", monthlyGiftId: known._id };
    }

    const gift = initialTransaction
      ? await giftOfFirstPayment(ctx, initialTransaction)
      : null;
    if (!gift) {
      // A cancelled stranger charges nobody: only a live one is alerted.
      if (subscriptionState === "canceled") return { kind: "unknown" };
      await raiseSubscriptionAlert(ctx, {
        kind: "unknown_subscription",
        mode,
        subscriptionId,
        detail: "no_gift_for_subscription",
      });
      return { kind: "unknown" };
    }

    const decision = await applyGiftFact(
      ctx,
      gift._id,
      { type: "subscription_linked", subscriptionId, mode },
      {
        subscriptionId,
        transactionId: initialTransaction?.id,
        donationId: gift.firstDonationId,
      },
      now,
    );
    if (decision?.kind === "refuse") {
      if (decision.reason === "subscription_for_stopped_gift") {
        if (subscriptionState === "canceled") {
          // Already cancelled on Paymob: nothing will be charged.
          await confirmStopped(ctx, gift._id, subscriptionId, now);
          return { kind: "linked", monthlyGiftId: gift._id };
        }
        return { kind: "cancel", monthlyGiftId: gift._id };
      }
      return { kind: "conflict", monthlyGiftId: gift._id };
    }
    // The donor asked to stop before the subscription came: now linked,
    // cancel it at once (R5). Its stop's own retries back this up.
    if (decision?.kind === "change" && decision.to === "stopping") {
      if (subscriptionState === "canceled") {
        await confirmStopped(ctx, gift._id, subscriptionId, now);
        return { kind: "linked", monthlyGiftId: gift._id };
      }
      return { kind: "cancel", monthlyGiftId: gift._id };
    }
    return { kind: "linked", monthlyGiftId: gift._id };
  },
});

/** A stray subscription of a stopping gift is cancelled: the gift ends (R5). */
async function confirmStopped(
  ctx: MutationCtx,
  monthlyGiftId: Id<"monthlyGifts">,
  subscriptionId: string,
  now: number,
): Promise<void> {
  const gift = await ctx.db.get(monthlyGiftId);
  if (gift?.state !== "stopping") return;
  await applyGiftFact(
    ctx,
    monthlyGiftId,
    { type: "cancel_confirmed" },
    { subscriptionId },
    now,
  );
}

/**
 * Records what cancelling a stray subscription did: confirmed ends a
 * stopping gift; unknown is tried again, then alerted.
 */
export const strayCancelResult = internalMutation({
  args: {
    monthlyGiftId: v.id("monthlyGifts"),
    subscriptionId: v.string(),
    outcome: v.union(v.literal("canceled"), v.literal("uncertain")),
    code: v.optional(v.string()),
    attempt: v.number(),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { monthlyGiftId, subscriptionId, outcome, code, attempt },
  ) => {
    const now = Date.now();
    const gift = await ctx.db.get(monthlyGiftId);
    if (!gift) return null;
    await ctx.db.insert("donationAudit", {
      monthlyGiftId,
      action:
        outcome === "canceled"
          ? "stray_subscription_cancelled"
          : "stray_subscription_cancel_uncertain",
      fromState: gift.state,
      actor: "system",
      detail: code ? `sub:${subscriptionId} ${code}` : `sub:${subscriptionId}`,
      time: now,
    });
    if (outcome === "canceled") {
      await confirmStopped(ctx, monthlyGiftId, subscriptionId, now);
      return null;
    }
    // A gift being stopped has its own tries and its own overdue alert
    // (convex/donations/stop.ts): one alert, not two.
    if (gift.state === "stopping") return null;
    const wait = STRAY_CANCEL_WAITS_MS[attempt];
    if (wait !== undefined) {
      await ctx.scheduler.runAfter(
        wait,
        internal.donations.monthly.cancelStray,
        {
          monthlyGiftId,
          subscriptionId,
          attempt: attempt + 1,
        },
      );
      return null;
    }
    await raiseSubscriptionAlert(ctx, {
      kind: "stop_overdue",
      mode: gift.mode,
      subscriptionId,
      monthlyGiftId,
      detail: "stray_subscription_not_cancelled",
    });
    return null;
  },
});

/** Cancels a stray subscription once and records the outcome. */
async function cancelOnce(
  ctx: Pick<ActionCtx, "runMutation">,
  paymob: PaymobClient,
  monthlyGiftId: Id<"monthlyGifts">,
  subscriptionId: string,
  attempt: number,
): Promise<"canceled" | "uncertain"> {
  let outcome: "canceled" | "uncertain" = "uncertain";
  let code: string | undefined;
  try {
    outcome = (await paymob.cancel(subscriptionId)).outcome;
  } catch (error) {
    code = errorCode(error);
    console.warn("PAYMOB_STRAY_CANCEL_FAILED", { code });
  }
  await ctx.runMutation(internal.donations.monthly.strayCancelResult, {
    monthlyGiftId,
    subscriptionId,
    outcome,
    ...(code ? { code } : {}),
    attempt,
  });
  return outcome;
}

/** Tries again to cancel a stray subscription whose cancel was unconfirmed. */
export const cancelStray = internalAction({
  args: {
    monthlyGiftId: v.id("monthlyGifts"),
    subscriptionId: v.string(),
    attempt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { monthlyGiftId, subscriptionId, attempt }) => {
    const settings = donationSettings();
    if (!settings.available) return null;
    let paymob: PaymobClient;
    try {
      paymob = getPaymobClient(ctx, settings);
    } catch {
      return null;
    }
    await cancelOnce(ctx, paymob, monthlyGiftId, subscriptionId, attempt);
    return null;
  },
});

export type SyncOutcome = {
  status: "applied" | "ignored" | "unmatched";
  detail: string;
};

/**
 * Links one subscription read back from Paymob to its gift, applies every
 * transaction it has (oldest first) and cancels it when the gift is
 * already stopping or ended. Throws a PaymobError when a read fails, so
 * the caller tries again later.
 */
export async function syncSubscription(
  ctx: Pick<ActionCtx, "runMutation">,
  paymob: PaymobClient,
  mode: PaymobMode,
  subscription: PaymobSubscription,
): Promise<SyncOutcome> {
  const newestFirst = await paymob.listSubscriptionTransactions(
    subscription.id,
  );
  const oldestFirst: PaymobTransaction[] = [...newestFirst]
    .reverse()
    .filter((tx) => !tx.isChild);

  let initial: PaymobTransaction | undefined;
  if (subscription.initialTransactionId) {
    initial =
      oldestFirst.find((tx) => tx.id === subscription.initialTransactionId) ??
      (await paymob.getTransaction(subscription.initialTransactionId));
    if (initial.id !== subscription.initialTransactionId) {
      initial = undefined;
    }
  }
  initial ??= oldestFirst[0];

  const link: LinkResult = await ctx.runMutation(
    internal.donations.monthly.linkSubscription,
    {
      mode,
      subscriptionId: subscription.id,
      subscriptionState: subscription.state,
      ...(initial ? { initialTransaction: transactionArg(initial) } : {}),
    },
  );
  if (link.kind === "unknown") {
    return { status: "unmatched", detail: "unknown_subscription" };
  }
  if (link.kind === "conflict") {
    return { status: "ignored", detail: "subscription_conflict" };
  }

  // Every transaction, whatever order the callbacks came in: the rules
  // write each transaction ID and state once.
  let applied = 0;
  const transactions =
    initial && !oldestFirst.some((tx) => tx.id === initial.id)
      ? [initial, ...oldestFirst]
      : oldestFirst;
  for (const tx of transactions) {
    const result = await ctx.runMutation(
      internal.donations.applyTransaction.applyTransaction,
      { transaction: transactionArg(tx), monthlyGiftId: link.monthlyGiftId },
    );
    if (result.outcome === "applied") applied += 1;
  }

  if (link.kind === "cancel") {
    const outcome = await cancelOnce(
      ctx,
      paymob,
      link.monthlyGiftId,
      subscription.id,
      0,
    );
    return { status: "applied", detail: `stray_${outcome}:${applied}` };
  }
  return {
    status: applied > 0 ? "applied" : "ignored",
    detail: `subscription_${subscription.state}:${applied}`,
  };
}

/** What checkLink needs about a gift. */
export const giftForLink = internalQuery({
  args: { monthlyGiftId: v.id("monthlyGifts") },
  handler: async (ctx, { monthlyGiftId }) => {
    const gift = await ctx.db.get(monthlyGiftId);
    if (!gift) return null;
    const first = gift.firstDonationId
      ? await ctx.db.get(gift.firstDonationId)
      : null;
    return {
      mode: gift.mode,
      linked: gift.paymobSubscriptionId !== undefined,
      firstTransactionId:
        first?.state === "paid" ? first.paymobTransactionId : undefined,
    };
  },
});

/** checkLink gave up: alert staff once for the gift. */
export const linkFailed = internalMutation({
  args: {
    monthlyGiftId: v.id("monthlyGifts"),
    transactionId: v.string(),
    code: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { monthlyGiftId, transactionId, code }) => {
    const gift = await ctx.db.get(monthlyGiftId);
    if (!gift || gift.paymobSubscriptionId !== undefined) return null;
    const earlier = await ctx.db
      .query("staffAlerts")
      .withIndex("by_monthly_gift", (q) => q.eq("monthlyGiftId", monthlyGiftId))
      .collect();
    if (earlier.some((row) => row.detail?.startsWith("no_subscription"))) {
      return null;
    }
    await insertStaffAlert(ctx, {
      kind: "mismatch",
      mode: gift.mode,
      monthlyGiftId,
      donationId: gift.firstDonationId,
      paymobTransactionId: transactionId,
      detail: `no_subscription_for_first_payment:${code}`,
      createdAt: Date.now(),
    });
    return null;
  },
});

/**
 * 10 minutes after a first payment was paid with no subscription linked:
 * look for the subscription by the first payment's transaction ID (plan
 * item 12). Tries again a few times, then alerts.
 */
export const checkLink = internalAction({
  args: { monthlyGiftId: v.id("monthlyGifts"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { monthlyGiftId, attempt }): Promise<null> => {
    const gift = await ctx.runQuery(internal.donations.monthly.giftForLink, {
      monthlyGiftId,
    });
    if (!gift || gift.linked || !gift.firstTransactionId) return null;
    const settings = donationSettings();
    if (!settings.available || settings.mode !== gift.mode) return null;

    let code = "NOT_FOUND";
    try {
      const paymob = getPaymobClient(ctx, settings);
      const subscription = await paymob.findSubscriptionByTransaction(
        gift.firstTransactionId,
      );
      if (subscription) {
        // Linked, or (a stopped gift's stray, a conflict) handled and
        // alerted there.
        await syncSubscription(ctx, paymob, settings.mode, subscription);
        return null;
      }
    } catch (error) {
      code = errorCode(error);
      console.warn("PAYMOB_LINK_CHECK_FAILED", { code });
    }

    const wait = code === "NOT_OURS" ? undefined : LINK_RETRY_WAITS_MS[attempt];
    if (wait !== undefined) {
      await ctx.scheduler.runAfter(wait, internal.donations.monthly.checkLink, {
        monthlyGiftId,
        attempt: attempt + 1,
      });
      return null;
    }
    await ctx.runMutation(internal.donations.monthly.linkFailed, {
      monthlyGiftId,
      transactionId: gift.firstTransactionId,
      code,
    });
    return null;
  },
});

/**
 * Reads one subscription again: for a subscription callback that came
 * while an earlier one for it was still being processed (process.ts), so
 * a renewal it announced isn't missed.
 */
export const syncById = internalAction({
  args: { mode: paymobModeValidator, subscriptionId: v.string() },
  returns: v.null(),
  handler: async (ctx, { mode, subscriptionId }): Promise<null> => {
    const settings = donationSettings();
    if (!settings.available || settings.mode !== mode) return null;
    try {
      const paymob = getPaymobClient(ctx, settings);
      const subscription = await paymob.getSubscription(subscriptionId);
      await syncSubscription(ctx, paymob, settings.mode, subscription);
    } catch (error) {
      // The next callback, the daily check or the event's own retries
      // read it again. Logs the code only.
      console.warn("PAYMOB_SUBSCRIPTION_SYNC_FAILED", {
        code: errorCode(error),
      });
    }
    return null;
  },
});

/**
 * The daily check (plan item 14) couldn't read a live gift's subscription
 * because Paymob says it doesn't exist or isn't ours (R7): nobody can
 * stop it from here, so staff are alerted once per code.
 */
export const subscriptionUnreadable = internalMutation({
  args: {
    mode: paymobModeValidator,
    subscriptionId: v.string(),
    code: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { mode, subscriptionId, code }) => {
    const gift = await ctx.db
      .query("monthlyGifts")
      .withIndex("by_paymob_subscription", (q) =>
        q.eq("paymobSubscriptionId", subscriptionId),
      )
      .first();
    if (!gift || gift.mode !== mode) return null;
    await raiseSubscriptionAlert(ctx, {
      kind: "mismatch",
      mode,
      subscriptionId,
      monthlyGiftId: gift._id,
      detail: `subscription_unreadable:${code}`,
    });
    return null;
  },
});
