import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "../_generated/server";
import {
  type ApplyResult,
  raiseTransactionAlert,
  transactionArg,
} from "../donations/applyTransaction";
import { syncSubscription } from "../donations/monthly";
import { donationSettings } from "../donations/settings";
import { paymobModeValidator } from "../donations/validators";
import { insertStaffAlert } from "../email/outbox";
import { getPaymobClient } from "./client";
import { PaymobError, PaymobUnavailableError } from "./errors";

// What happens to a verified Paymob callback (YKPAY plan item 8, R1, R6).
// Ported in shape from Vergelo's convex/paymob/process.ts.
//
// 1. The route (webhook.ts) checks the HMAC and calls recordCallback with
//    the IDs the HMAC covers: the transaction and order IDs, or the
//    subscription ID and trigger. Nothing else of the body is kept.
// 2. processEvent reads the transaction (or subscription) back from Paymob
//    and hands only what it read to applyTransaction
//    (convex/donations/applyTransaction.ts).
// 3. A failed read-back is tried again after READ_BACK_WAITS_MS, then given
//    up and alerted (`read_back_failed`).
//
// A repeat of a callback while its event is still being processed is
// dropped (a subscription's repeat reads the subscription again a minute
// later, so a renewal it announced isn't missed). A repeat after that
// reads back again: applyTransaction writes nothing for a transaction and
// state it already applied.
//
// A subscription callback links the subscription to its monthly gift and
// applies all its transactions (convex/donations/monthly.ts). A renewal's
// transaction callback that comes before its subscription is read waits
// (`AWAITS_SUBSCRIPTION`, retried like a failed read) and is alerted as an
// unmatched payment only when no subscription read ever claims it.

/** The waits before each new read-back try; after the last, an alert. */
export const READ_BACK_WAITS_MS = [
  30 * 1000,
  2 * 60 * 1000,
  10 * 60 * 1000,
  60 * 60 * 1000,
  6 * 60 * 60 * 1000,
] as const;

/**
 * An event still `received` this long after it came is taken as stuck (its
 * action died), so a repeat callback starts it again.
 */
const STUCK_AFTER_MS = 10 * 60 * 1000;

/** When a repeated subscription callback reads its subscription again. */
const SUBSCRIPTION_RESYNC_MS = 60 * 1000;

/** readBackFailed's code for a renewal waiting for its subscription. */
const AWAITS_SUBSCRIPTION = "AWAITS_SUBSCRIPTION";

/** Paymob's IDs are integers; anything else is never stored or read. */
export function isPaymobId(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,20}$/.test(value);
}

function inFlight(event: Doc<"paymobEvents">, now: number): boolean {
  if (event.status === "received") {
    return now - event.receivedAt < STUCK_AFTER_MS;
  }
  if (event.status === "failed" && event.nextAttemptAt !== undefined) {
    return now < event.nextAttemptAt + STUCK_AFTER_MS;
  }
  return false;
}

/**
 * Stores a verified callback's IDs as a paymobEvents row and starts its
 * read-back. Returns false when it was a repeat of one still in progress.
 */
export const recordCallback = internalMutation({
  args: {
    kind: v.union(v.literal("transaction"), v.literal("subscription")),
    mode: paymobModeValidator,
    transactionId: v.optional(v.string()),
    orderId: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
    trigger: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const id =
      args.kind === "transaction" ? args.transactionId : args.subscriptionId;
    if (!isPaymobId(id)) throw new Error("PAYMOB_EVENT_BAD_ID");
    if (args.orderId !== undefined && !isPaymobId(args.orderId)) {
      throw new Error("PAYMOB_EVENT_BAD_ID");
    }
    const dedupeKey =
      args.kind === "transaction"
        ? `${args.mode}:transaction:${id}`
        : `${args.mode}:subscription:${id}:${args.trigger ?? ""}`;
    const now = Date.now();
    const existing = await ctx.db
      .query("paymobEvents")
      .withIndex("by_dedupe", (q) => q.eq("dedupeKey", dedupeKey))
      .first();
    let eventId = existing?._id;
    if (existing) {
      if (inFlight(existing, now)) {
        if (args.kind === "subscription") {
          // Its read may have started before the renewal this callback
          // announces: read the subscription again a little later.
          await ctx.scheduler.runAfter(
            SUBSCRIPTION_RESYNC_MS,
            internal.donations.monthly.syncById,
            { mode: args.mode, subscriptionId: id },
          );
        }
        return false;
      }
      await ctx.db.patch(existing._id, {
        status: "received",
        detail: undefined,
        attempts: 0,
        nextAttemptAt: undefined,
        receivedAt: now,
        processedAt: undefined,
        ...(args.orderId !== undefined && existing.orderId === undefined
          ? { orderId: args.orderId }
          : {}),
      });
    } else {
      eventId = await ctx.db.insert("paymobEvents", {
        kind: args.kind,
        mode: args.mode,
        transactionId: args.transactionId,
        orderId: args.orderId,
        subscriptionId: args.subscriptionId,
        trigger: args.trigger,
        dedupeKey,
        status: "received",
        attempts: 0,
        receivedAt: now,
      });
    }
    await ctx.scheduler.runAfter(0, internal.paymob.process.processEvent, {
      eventId: eventId!,
    });
    return true;
  },
});

export const eventForProcessing = internalQuery({
  args: { eventId: v.id("paymobEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId);
    if (!event) return null;
    if (event.status !== "received" && event.status !== "failed") return null;
    return event;
  },
});

/** Marks an event done without applying anything (a code, never body text). */
export const finishEvent = internalMutation({
  args: {
    eventId: v.id("paymobEvents"),
    status: v.union(
      v.literal("applied"),
      v.literal("ignored"),
      v.literal("unmatched"),
    ),
    detail: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, { eventId, status, detail }) => {
    const event = await ctx.db.get(eventId);
    if (!event) return null;
    await ctx.db.patch(eventId, {
      status,
      detail,
      processedAt: Date.now(),
      nextAttemptAt: undefined,
    });
    return null;
  },
});

/**
 * A read-back failed with `code`: try again after the next wait, or give
 * up and alert staff. A malformed ID is given up at once.
 */
export const readBackFailed = internalMutation({
  args: { eventId: v.id("paymobEvents"), code: v.string() },
  returns: v.null(),
  handler: async (ctx, { eventId, code }) => {
    const event = await ctx.db.get(eventId);
    if (!event) return null;
    const now = Date.now();
    const attempts = event.attempts + 1;
    const wait =
      code === "BAD_ID" ? undefined : READ_BACK_WAITS_MS[attempts - 1];
    if (wait !== undefined) {
      await ctx.db.patch(eventId, {
        status: "failed",
        detail: code,
        attempts,
        nextAttemptAt: now + wait,
      });
      await ctx.scheduler.runAfter(wait, internal.paymob.process.processEvent, {
        eventId,
      });
      return null;
    }
    await ctx.db.patch(eventId, {
      status: "failed",
      detail: `gave_up:${code}`,
      attempts,
      nextAttemptAt: undefined,
      processedAt: now,
    });
    if (code === AWAITS_SUBSCRIPTION && event.transactionId) {
      // A paid renewal no subscription read ever claimed.
      await raiseTransactionAlert(ctx, {
        kind: "unmatched_payment",
        mode: event.mode,
        transactionId: event.transactionId,
        detail: "renewal_without_subscription",
      });
      return null;
    }
    await insertStaffAlert(ctx, {
      kind: "read_back_failed",
      mode: event.mode,
      paymobTransactionId: event.transactionId,
      paymobSubscriptionId: event.subscriptionId,
      detail: `${event.kind}:${code}`,
      createdAt: now,
    });
    return null;
  },
});

/** A short code for an error, never its message text. */
export function errorCode(error: unknown): string {
  if (error instanceof PaymobError) return error.code;
  if (error instanceof PaymobUnavailableError) return "UNAVAILABLE";
  return "INTERNAL";
}

/**
 * Reads one event's transaction or subscription back from Paymob and
 * applies what was read. Never uses the callback body: it isn't stored.
 */
export const processEvent = internalAction({
  args: { eventId: v.id("paymobEvents") },
  returns: v.null(),
  handler: async (ctx, { eventId }): Promise<null> => {
    const event: Doc<"paymobEvents"> | null = await ctx.runQuery(
      internal.paymob.process.eventForProcessing,
      { eventId },
    );
    if (!event) return null;

    const settings = donationSettings();
    if (!settings.available || settings.mode !== event.mode) {
      // The deployment's mode changed since the callback came (R7).
      await ctx.runMutation(internal.paymob.process.finishEvent, {
        eventId,
        status: "ignored",
        detail: "mode_changed",
      });
      return null;
    }

    try {
      const paymob = getPaymobClient(ctx, settings);
      if (event.kind === "transaction") {
        const transactionId = event.transactionId;
        if (!isPaymobId(transactionId)) throw new PaymobError("BAD_ID");
        const tx = await paymob.getTransaction(transactionId);
        if (tx.id !== transactionId) throw new PaymobError("BAD_RESPONSE");
        const result: ApplyResult = await ctx.runMutation(
          internal.donations.applyTransaction.applyTransaction,
          { transaction: transactionArg(tx), eventId },
        );
        if (result.outcome === "awaits_subscription") {
          // A renewal whose subscription isn't read yet: its callback
          // records it; try this again later, then alert as unmatched.
          await ctx.runMutation(internal.paymob.process.readBackFailed, {
            eventId,
            code: AWAITS_SUBSCRIPTION,
          });
          return null;
        }
        if (result.outcome === "read_parent") {
          // A refund or void: apply the paid transaction's own totals.
          const parent = await paymob.getTransaction(result.transactionId);
          if (parent.id !== result.transactionId || parent.isChild) {
            throw new PaymobError("BAD_RESPONSE");
          }
          await ctx.runMutation(
            internal.donations.applyTransaction.applyTransaction,
            { transaction: transactionArg(parent), eventId },
          );
        }
      } else {
        const subscriptionId = event.subscriptionId;
        if (!isPaymobId(subscriptionId)) throw new PaymobError("BAD_ID");
        const subscription = await paymob.getSubscription(subscriptionId);
        if (subscription.id !== subscriptionId) {
          throw new PaymobError("BAD_RESPONSE");
        }
        // Links it to its gift and applies ALL its transactions (plan
        // item 12, convex/donations/monthly.ts).
        const outcome = await syncSubscription(
          ctx,
          paymob,
          settings.mode,
          subscription,
        );
        await ctx.runMutation(internal.paymob.process.finishEvent, {
          eventId,
          status: outcome.status,
          detail: outcome.detail,
        });
      }
    } catch (error) {
      const code = errorCode(error);
      if (code === "NOT_OURS") {
        // Another mode's or someone else's subscription: never acted on (R7).
        await ctx.runMutation(internal.paymob.process.finishEvent, {
          eventId,
          status: "ignored",
          detail: "NOT_OURS",
        });
        return null;
      }
      // Logs the code only: never the body, an ID list or a key.
      console.warn("PAYMOB_READ_BACK_FAILED", { code });
      await ctx.runMutation(internal.paymob.process.readBackFailed, {
        eventId,
        code,
      });
    }
    return null;
  },
});
