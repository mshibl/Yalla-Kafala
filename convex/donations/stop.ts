import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { insertStaffAlert } from "../email/outbox";
import type {
  MonthlyGiftState,
  MonthlyGiftStopReason,
} from "../lib/monthlyGiftRules";
import { getPaymobClient, type PaymobClient } from "../paymob/client";
import { errorCode } from "../paymob/process";
import { applyGiftFact } from "./applyTransaction";
import { syncSubscription } from "./monthly";
import { donationSettings } from "./settings";
import { monthlyGiftStateValidator } from "./validators";

// Stopping a monthly gift (YKPAY plan item 13, R4, R5). One function stops
// a gift for everyone who can: the donor page (convex/donations/manage.ts),
// staff on the admin (YKPAY-22 calls requestGiftStop from its own
// finance-checked mutation), and a paid replacement stopping the gift it
// replaces (changed amount or card).
//
// - Asking moves the gift to `stopping` (pure rules, monthlyGiftRules.ts)
//   and nothing else: the donor is told "stopping", never "stopped", until
//   Paymob confirms (R5). A second press finds it `stopping` and changes
//   nothing.
// - attemptStop asks Paymob to cancel. The client reads the subscription
//   first and sends the cancel only when it isn't cancelled yet, once per
//   try, so an uncertain cancel is looked up before anything is re-sent
//   (R4). Until Paymob confirms, it is tried again (STOP_RETRY_WAITS_MS,
//   then every STOP_RETRY_LATER_MS, for as long as the gift is stopping).
// - Paymob's confirmation (here, a "canceled" callback, or the daily check)
//   ends the gift through the rules; applyGiftFact queues the donor's
//   "stopped" email in that same step, once per gift.
// - An hour after the ask, a gift still `stopping` raises one
//   `stop_overdue` alert.
// - A gift whose first payment is paid but whose subscription hasn't been
//   linked yet is looked up by that payment (plan item 12) and its
//   subscription cancelled at once when found.
//
// A charge taken after the ask, or on an old gift after its replacement
// was paid, is still recorded as a donation by applyTransaction; the rules
// refuse it for the gift (`charge_after_stop`), which alerts staff and
// offers it as a refund on the alerts page.

/** How long a stop may wait for Paymob before staff are alerted (R5). */
export const STOP_ALERT_AFTER_MS = 60 * 60 * 1000;

/** Waits between unconfirmed tries to cancel, by try number. */
export const STOP_RETRY_WAITS_MS: readonly number[] = [
  60 * 1000,
  4 * 60 * 1000,
  10 * 60 * 1000,
  15 * 60 * 1000,
  30 * 60 * 1000,
  60 * 60 * 1000,
  3 * 60 * 60 * 1000,
];

/** The wait once STOP_RETRY_WAITS_MS is used up: tried until confirmed. */
export const STOP_RETRY_LATER_MS = 6 * 60 * 60 * 1000;

/** The wait after try number `attempt` (0 is the first) was unconfirmed. */
export function stopRetryWait(attempt: number): number {
  return STOP_RETRY_WAITS_MS[attempt] ?? STOP_RETRY_LATER_MS;
}

/** Who may ask through requestGiftStop: Paymob's own cancels end elsewhere. */
export type GiftStopReason = Exclude<MonthlyGiftStopReason, "paymob">;

export const giftStopReasonValidator = v.union(
  v.literal("donor"),
  v.literal("staff"),
  v.literal("replaced"),
);

/** What asking to stop left the gift as. */
export type GiftStopResult =
  /** Asked now or before; waiting for Paymob to confirm. */
  | { result: "stopping" }
  /** Stopped: confirmed by Paymob, or never charged (a pending gift). */
  | { result: "stopped" }
  /** Can't be stopped from here (e.g. pending with a subscription). */
  | { result: "refused"; state: MonthlyGiftState }
  | { result: "not_found" };

export const giftStopResultValidator = v.union(
  v.object({ result: v.literal("stopping") }),
  v.object({ result: v.literal("stopped") }),
  v.object({ result: v.literal("refused"), state: monthlyGiftStateValidator }),
  v.object({ result: v.literal("not_found") }),
);

function resultOf(gift: Doc<"monthlyGifts">): GiftStopResult {
  if (gift.state === "stopping") return { result: "stopping" };
  if (gift.state === "ended") return { result: "stopped" };
  return { result: "refused", state: gift.state };
}

/**
 * Asks to stop a gift, inside the caller's mutation: the shared stop for
 * the donor page, the admin (YKPAY-22, after requireFinance) and a paid
 * replacement. `actor` goes in the audit log: "donor", "system", or a
 * finance user's Clerk ID. Safe to call twice: a gift already stopping or
 * ended is left as it is and nothing new is scheduled.
 */
export async function requestGiftStop(
  ctx: MutationCtx,
  args: {
    monthlyGiftId: Id<"monthlyGifts">;
    reason: GiftStopReason;
    actor: string;
  },
  now: number = Date.now(),
): Promise<GiftStopResult> {
  const gift = await ctx.db.get(args.monthlyGiftId);
  if (!gift) return { result: "not_found" };
  const decision = await applyGiftFact(
    ctx,
    gift._id,
    { type: "stop_requested", reason: args.reason },
    { subscriptionId: gift.paymobSubscriptionId, actor: args.actor },
    now,
  );
  if (decision?.kind === "change" && decision.to === "stopping") {
    await ctx.scheduler.runAfter(0, internal.donations.stop.attemptStop, {
      monthlyGiftId: gift._id,
      attempt: 0,
    });
    await ctx.scheduler.runAfter(
      STOP_ALERT_AFTER_MS,
      internal.donations.stop.checkStopOverdue,
      { monthlyGiftId: gift._id, stopRequestedAt: now },
    );
  }
  const after = await ctx.db.get(gift._id);
  return after ? resultOf(after) : { result: "not_found" };
}

/**
 * The shared stop as a function of its own, for callers that run it
 * outside a mutation of theirs. Never public: the donor page and the admin
 * check who is asking first.
 */
export const stopGift = internalMutation({
  args: {
    monthlyGiftId: v.id("monthlyGifts"),
    reason: giftStopReasonValidator,
    actor: v.string(),
  },
  returns: giftStopResultValidator,
  handler: async (ctx, args) => await requestGiftStop(ctx, args),
});

/** What one try at a stop needs about the gift. */
export const giftForStop = internalQuery({
  args: { monthlyGiftId: v.id("monthlyGifts") },
  handler: async (ctx, { monthlyGiftId }) => {
    const gift = await ctx.db.get(monthlyGiftId);
    if (!gift) return null;
    const first = gift.firstDonationId
      ? await ctx.db.get(gift.firstDonationId)
      : null;
    return {
      state: gift.state,
      mode: gift.mode,
      subscriptionId: gift.paymobSubscriptionId,
      firstTransactionId: first?.paymobTransactionId,
    };
  },
});

/**
 * Records one try: a confirmed cancel ends the gift (and queues the
 * "stopped" email); anything else is tried again later.
 */
export const stopAttemptResult = internalMutation({
  args: {
    monthlyGiftId: v.id("monthlyGifts"),
    subscriptionId: v.optional(v.string()),
    outcome: v.union(v.literal("canceled"), v.literal("uncertain")),
    /** A PaymobError code, or why nothing was sent. Never a body. */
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
    // Ended meanwhile (a "canceled" callback, the daily check): done.
    if (!gift || gift.state !== "stopping") return null;
    const confirmed =
      outcome === "canceled" &&
      subscriptionId !== undefined &&
      subscriptionId === gift.paymobSubscriptionId;
    await ctx.db.insert("donationAudit", {
      monthlyGiftId,
      action: confirmed ? "stop_cancel_confirmed" : "stop_cancel_unconfirmed",
      fromState: gift.state,
      actor: "system",
      detail: [
        `try:${attempt + 1}`,
        subscriptionId ? `sub:${subscriptionId}` : null,
        code ?? null,
      ]
        .filter(Boolean)
        .join(" "),
      time: now,
    });
    if (confirmed) {
      await applyGiftFact(
        ctx,
        monthlyGiftId,
        { type: "cancel_confirmed" },
        { subscriptionId },
        now,
      );
      return null;
    }
    await ctx.scheduler.runAfter(
      stopRetryWait(attempt),
      internal.donations.stop.attemptStop,
      { monthlyGiftId, attempt: attempt + 1 },
    );
    return null;
  },
});

/**
 * One try at stopping: cancel the gift's subscription on Paymob (looked
 * up first by the client, so it is never sent again once cancelled, R4).
 * Records the outcome; stopAttemptResult schedules the next try.
 */
export const attemptStop = internalAction({
  args: { monthlyGiftId: v.id("monthlyGifts"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { monthlyGiftId, attempt }): Promise<null> => {
    const gift = await ctx.runQuery(internal.donations.stop.giftForStop, {
      monthlyGiftId,
    });
    if (!gift || gift.state !== "stopping") return null;

    const record = async (
      outcome: "canceled" | "uncertain",
      code?: string,
      subscriptionId?: string,
    ) => {
      await ctx.runMutation(internal.donations.stop.stopAttemptResult, {
        monthlyGiftId,
        outcome,
        attempt,
        ...(code ? { code } : {}),
        ...(subscriptionId ? { subscriptionId } : {}),
      });
    };

    // Closing donations doesn't stop stops (R8); only a deployment with no
    // usable Paymob (or another mode's gift) waits for the next try.
    const settings = donationSettings();
    if (!settings.available || settings.mode !== gift.mode) {
      await record("uncertain", "UNAVAILABLE");
      return null;
    }
    let paymob: PaymobClient;
    try {
      paymob = getPaymobClient(ctx, settings);
    } catch (error) {
      await record("uncertain", errorCode(error));
      return null;
    }

    if (gift.subscriptionId === undefined) {
      // Paid but not linked yet: find the subscription by the first
      // payment (plan item 12). Linking it to a stopping gift cancels it
      // at once (convex/donations/monthly.ts).
      if (!gift.firstTransactionId) {
        await record("uncertain", "NO_SUBSCRIPTION");
        return null;
      }
      try {
        const subscription = await paymob.findSubscriptionByTransaction(
          gift.firstTransactionId,
        );
        if (!subscription) {
          await record("uncertain", "NO_SUBSCRIPTION");
          return null;
        }
        await syncSubscription(ctx, paymob, settings.mode, subscription);
        // Ended there when the cancel was confirmed; otherwise tried again.
        await record("uncertain", "LINKED", subscription.id);
      } catch (error) {
        const code = errorCode(error);
        console.warn("PAYMOB_STOP_LINK_FAILED", { code });
        await record("uncertain", code);
      }
      return null;
    }

    try {
      const { outcome } = await paymob.cancel(gift.subscriptionId);
      await record(
        outcome,
        outcome === "uncertain" ? "TEMPORARY" : undefined,
        gift.subscriptionId,
      );
    } catch (error) {
      const code = errorCode(error);
      console.warn("PAYMOB_STOP_CANCEL_FAILED", { code });
      await record("uncertain", code, gift.subscriptionId);
    }
    return null;
  },
});

/**
 * An hour after a stop was asked for: still not confirmed by Paymob, so
 * staff are alerted, once per gift and stop (R5). The tries go on.
 */
export const checkStopOverdue = internalMutation({
  args: { monthlyGiftId: v.id("monthlyGifts"), stopRequestedAt: v.number() },
  returns: v.null(),
  handler: async (ctx, { monthlyGiftId, stopRequestedAt }) => {
    const gift = await ctx.db.get(monthlyGiftId);
    if (
      !gift ||
      gift.state !== "stopping" ||
      gift.stopRequestedAt !== stopRequestedAt
    ) {
      return null;
    }
    const detail = "stop_not_confirmed";
    const earlier = await ctx.db
      .query("staffAlerts")
      .withIndex("by_monthly_gift", (q) => q.eq("monthlyGiftId", monthlyGiftId))
      .collect();
    if (
      earlier.some(
        (row) => row.kind === "stop_overdue" && row.detail === detail,
      )
    ) {
      return null;
    }
    await insertStaffAlert(ctx, {
      kind: "stop_overdue",
      mode: gift.mode,
      monthlyGiftId,
      donationId: gift.firstDonationId,
      paymobSubscriptionId: gift.paymobSubscriptionId,
      detail,
      createdAt: Date.now(),
    });
    return null;
  },
});

/**
 * A replacement gift's first payment was paid (scheduled by applyGiftFact):
 * now, and only now, the gift it replaces is stopped (reason `replaced`).
 * Until then the old gift stays exactly as it was. When the old gift was
 * already replaced by another paid gift, the donor now has two charging
 * gifts: staff are alerted to stop one.
 */
export const replacementPaid = internalMutation({
  args: { monthlyGiftId: v.id("monthlyGifts") },
  returns: v.null(),
  handler: async (ctx, { monthlyGiftId }) => {
    const now = Date.now();
    const gift = await ctx.db.get(monthlyGiftId);
    if (!gift?.replacesGiftId) return null;
    if (gift.state !== "active" && gift.state !== "payment_failed") return null;
    const old = await ctx.db.get(gift.replacesGiftId);
    if (!old || old.mode !== gift.mode) return null;

    if (old.state === "active" || old.state === "payment_failed") {
      await ctx.db.insert("donationAudit", {
        monthlyGiftId: old._id,
        action: "replacement_paid",
        fromState: old.state,
        actor: "system",
        detail: `by:${gift._id}`,
        time: now,
      });
      await requestGiftStop(
        ctx,
        { monthlyGiftId: old._id, reason: "replaced", actor: "system" },
        now,
      );
      return null;
    }

    if (old.stopReason !== "replaced") return null;
    const siblings = await ctx.db
      .query("monthlyGifts")
      .withIndex("by_replaces", (q) => q.eq("replacesGiftId", old._id))
      .take(20);
    const otherPaid = siblings.some(
      (row) =>
        row._id !== gift._id &&
        row.lastPaidAt !== undefined &&
        row.state !== "pending",
    );
    if (!otherPaid) return null;
    const earlier = await ctx.db
      .query("staffAlerts")
      .withIndex("by_monthly_gift", (q) => q.eq("monthlyGiftId", gift._id))
      .collect();
    if (earlier.some((row) => row.detail === "second_replacement_paid")) {
      return null;
    }
    await insertStaffAlert(ctx, {
      kind: "other",
      mode: gift.mode,
      monthlyGiftId: gift._id,
      donationId: gift.firstDonationId,
      paymobSubscriptionId: gift.paymobSubscriptionId,
      detail: "second_replacement_paid",
      createdAt: now,
    });
    return null;
  },
});
