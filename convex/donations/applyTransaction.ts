import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import {
  type DonationDecision,
  type DonationFact,
  type DonationRefusal,
  type DonationRuleRow,
  decideDonation,
  DONATION_METHODS,
  type DonationMethod,
} from "../lib/donationRules";
import {
  decideMonthlyGift,
  type MonthlyGiftDecision,
  type MonthlyGiftFact,
  type MonthlyGiftRefusal,
} from "../lib/monthlyGiftRules";
import { newDonationReference } from "../lib/reference";
import { settleRefunds } from "./refundLedger";
import { internal } from "../_generated/api";
import {
  enqueueDonationEmail,
  enqueueGiftStoppedEmail,
  enqueueRenewalFailedEmail,
  insertStaffAlert,
} from "../email/outbox";
import type { PaymobTransaction } from "../paymob/client";
import {
  FAKE_CARD_INTEGRATION_ID,
  FAKE_MOTO_INTEGRATION_ID,
  FAKE_WALLET_INTEGRATION_ID,
} from "../paymob/fakeCallbacks";
import {
  type DonationSettings,
  donationSettings,
  type PaymobMode,
} from "./settings";
import type {
  paymobEventStatusValidator,
  staffAlertKindValidator,
} from "./validators";

// applyTransaction (YKPAY plan item 8, R1, R2, R3, R7): the ONLY writer that
// marks a donation paid, refunded, partly refunded or voided. Nothing else
// in convex/ may write those states; expiry (plan item 9) moves only
// `pending` to `expired` and never touches money.
//
// It takes a transaction as READ BACK from Paymob (getTransaction or a
// lookup), never a callback body: a callback is only a hint to read
// (convex/paymob/process.ts). Every change is decided by the pure rules in
// convex/lib/donationRules.ts, so each transaction ID and state is applied
// once (a repeat decides `same` and writes nothing), a later success
// replaces an earlier decline or expiry, and a decline never replaces a
// success.
//
// - A wrong amount or currency, a second payment or a mode mismatch is
//   recorded in donationAudit, flagged on the donation and alerted as a
//   staffAlerts row, emailed to staff through the outbox (convex/email/).
// - Paid, refunded and voided changes queue the donor's email in the same
//   step (enqueueDonationEmail): one per event, sent later.
// - A payment that matches no donation is kept as `unmatched` on its
//   paymobEvents row and alerted.
// - A refund or void arrives as a child transaction: the caller is told to
//   read the donation's own paid transaction (`read_parent`) and apply that,
//   whose refunded amount and void flag are Paymob's totals (R4).
//
// Monthly gifts (plan item 12, YKPAY-16):
// - A donation with a monthly gift moves the gift too, by the pure rules in
//   convex/lib/monthlyGiftRules.ts: the first payment paid makes it
//   `active`, a renewal paid keeps it so, a renewal declined makes it
//   `payment_failed` and queues the donor's renewal-failed email, one per
//   failure period (plan item 14). A later success restores the gift. A
//   charge on a gift that is stopping or ended is recorded and alerted (R5).
// - A renewal has no reference of ours. convex/donations/monthly.ts reads
//   every transaction of a linked subscription and calls this with the
//   gift (`monthlyGiftId`): a transaction no donation has yet becomes a new
//   `monthly_renewal` donation here, then settles like any other.
// - A renewal's own transaction callback, arriving before its subscription
//   is read, can't be matched yet: a paid one answers `awaits_subscription`
//   (MOTO integration, no donation) with no alert, and process.ts tries it
//   again later; the subscription's callback creates the donation.
// - The first payment paid on a gift with no subscription yet schedules
//   the 10-minute link check (monthly.ts checkLink).

/** A transaction read back from Paymob (PaymobTransaction in client.ts). */
export const paymobTransactionValidator = v.object({
  id: v.string(),
  success: v.boolean(),
  pending: v.boolean(),
  amount: v.int64(),
  currency: v.string(),
  isVoided: v.boolean(),
  isRefunded: v.boolean(),
  refundedAmount: v.int64(),
  isChild: v.boolean(),
  createdAt: v.number(),
  reference: v.optional(v.string()),
  paymobOrderId: v.optional(v.string()),
  integrationId: v.optional(v.number()),
  sourceType: v.optional(v.string()),
});

export type AppliedTransaction = Infer<typeof paymobTransactionValidator>;

/** A PaymobTransaction as applyTransaction's argument (no undefined fields). */
export function transactionArg(tx: PaymobTransaction): AppliedTransaction {
  const arg: AppliedTransaction = {
    id: tx.id,
    success: tx.success,
    pending: tx.pending,
    amount: tx.amount,
    currency: tx.currency,
    isVoided: tx.isVoided,
    isRefunded: tx.isRefunded,
    refundedAmount: tx.refundedAmount,
    isChild: tx.isChild,
    createdAt: tx.createdAt,
  };
  if (tx.reference !== undefined) arg.reference = tx.reference;
  if (tx.paymobOrderId !== undefined) arg.paymobOrderId = tx.paymobOrderId;
  if (tx.integrationId !== undefined) arg.integrationId = tx.integrationId;
  if (tx.sourceType !== undefined) arg.sourceType = tx.sourceType;
  return arg;
}

export const applyResultValidator = v.union(
  /** At least one change was written to the donation. */
  v.object({ outcome: v.literal("applied"), donationId: v.id("donations") }),
  /** Nothing changed: a repeat, a pending payment or a refused change. */
  v.object({
    outcome: v.literal("ignored"),
    donationId: v.optional(v.id("donations")),
    detail: v.string(),
  }),
  /** No donation matches the transaction. */
  v.object({ outcome: v.literal("unmatched") }),
  /** A refund or void: read this transaction (the donation's) and apply it. */
  v.object({ outcome: v.literal("read_parent"), transactionId: v.string() }),
  /**
   * A MOTO (renewal) transaction with no donation yet: its subscription
   * isn't linked or read yet. Try again later; nothing was written.
   */
  v.object({ outcome: v.literal("awaits_subscription") }),
);

export type ApplyResult = Infer<typeof applyResultValidator>;

type StaffAlertKind = Infer<typeof staffAlertKindValidator>;
type EventStatus = Infer<typeof paymobEventStatusValidator>;

/** This mode's integration IDs: a transaction on any other is not ours (R7). */
export function modeIntegrationIds(settings: DonationSettings): Set<number> {
  if (!settings.available) return new Set();
  if (settings.mode === "fake") {
    return new Set([
      FAKE_CARD_INTEGRATION_ID,
      FAKE_WALLET_INTEGRATION_ID,
      FAKE_MOTO_INTEGRATION_ID,
    ]);
  }
  const ids = settings.paymob.integrationIds;
  const set = new Set([ids.card]);
  if (ids.wallet !== undefined) set.add(ids.wallet);
  if (ids.moto !== undefined) set.add(ids.moto);
  return set;
}

/** This mode's MOTO integration, which takes renewals; undefined without one. */
export function motoIntegrationId(
  settings: DonationSettings,
): number | undefined {
  if (!settings.available) return undefined;
  if (settings.mode === "fake") return FAKE_MOTO_INTEGRATION_ID;
  return settings.paymob.integrationIds.moto;
}

/** How long a first payment waits for its subscription before we look (plan item 12). */
export const SUBSCRIPTION_LINK_WAIT_MS = 10 * 60 * 1000;

type MonthlyGiftRefusalAlert = Partial<
  Record<MonthlyGiftRefusal, StaffAlertKind>
>;

/** The gift refusals that alert staff, and the alert kind each raises. */
const GIFT_ALERT_KIND: MonthlyGiftRefusalAlert = {
  mode_mismatch: "mode_mismatch",
  charge_after_stop: "charge_after_stop",
  charge_after_end: "charge_after_stop",
  subscription_for_stopped_gift: "subscription_for_stopped_gift",
  already_linked: "mismatch",
  stop_not_requested: "other",
};

/**
 * Applies one fact to a monthly gift by the pure rules: writes the change,
 * or records the refusal and alerts when it matters (R5). Shared with
 * convex/donations/monthly.ts.
 */
export async function applyGiftFact(
  ctx: MutationCtx,
  giftId: Id<"monthlyGifts">,
  fact: MonthlyGiftFact,
  note: {
    transactionId?: string;
    subscriptionId?: string;
    donationId?: Id<"donations">;
    /** "system" (the default), "donor", or a finance user's Clerk ID. */
    actor?: string;
  },
  now: number,
): Promise<MonthlyGiftDecision | null> {
  const actor = note.actor ?? "system";
  const gift = await ctx.db.get(giftId);
  if (!gift) return null;
  const decision = decideMonthlyGift(gift, fact, now);
  const detail = [
    note.transactionId ? `tx:${note.transactionId}` : null,
    note.subscriptionId ? `sub:${note.subscriptionId}` : null,
  ]
    .filter(Boolean)
    .join(" ");
  if (decision.kind === "same") return decision;
  if (decision.kind === "change") {
    await ctx.db.patch(giftId, decision.patch);
    await ctx.db.insert("donationAudit", {
      monthlyGiftId: giftId,
      donationId: note.donationId,
      action: `monthly_${fact.type}`,
      fromState: decision.from,
      toState: decision.to,
      actor,
      ...(detail ? { detail } : {}),
      time: now,
    });
    // Paymob confirmed the stop (R5): only now does the donor hear it
    // stopped, once per gift (plan item 13).
    if (decision.from === "stopping" && decision.to === "ended") {
      await enqueueGiftStoppedEmail(ctx, { ...gift, ...decision.patch }, now);
    }
    // A replacement (changed amount or card) was paid: now, and only now,
    // the gift it replaces is stopped (plan item 13, convex/donations/stop.ts).
    if (
      fact.type === "first_payment_paid" &&
      decision.from === "pending" &&
      gift.replacesGiftId
    ) {
      await ctx.scheduler.runAfter(0, internal.donations.stop.replacementPaid, {
        monthlyGiftId: giftId,
      });
    }
    return decision;
  }
  await ctx.db.insert("donationAudit", {
    monthlyGiftId: giftId,
    donationId: note.donationId,
    action: `refused_monthly_${fact.type}`,
    fromState: gift.state,
    actor,
    detail: detail ? `${decision.reason} ${detail}` : decision.reason,
    time: now,
  });
  const kind = decision.alert ? GIFT_ALERT_KIND[decision.reason] : undefined;
  if (kind) {
    const earlier = await ctx.db
      .query("staffAlerts")
      .withIndex("by_monthly_gift", (q) => q.eq("monthlyGiftId", giftId))
      .collect();
    // One alert per gift, kind and transaction (or subscription), ever.
    const repeat = earlier.some(
      (row) =>
        row.kind === kind &&
        row.paymobTransactionId === note.transactionId &&
        row.paymobSubscriptionId === note.subscriptionId,
    );
    if (!repeat) {
      await insertStaffAlert(ctx, {
        kind,
        mode: gift.mode,
        monthlyGiftId: giftId,
        donationId: note.donationId,
        paymobTransactionId: note.transactionId,
        paymobSubscriptionId: note.subscriptionId,
        detail: decision.reason,
        createdAt: now,
      });
    }
  }
  return decision;
}

/** The refusals that alert staff, and the alert kind each raises. */
const ALERT_KIND: Partial<Record<DonationRefusal, StaffAlertKind>> = {
  mode_mismatch: "mode_mismatch",
  amount_mismatch: "amount_mismatch",
  paid_twice: "paid_twice",
  refund_exceeds_payment: "mismatch",
  refund_went_down: "mismatch",
};

/**
 * The donation a transaction belongs to: by our reference, else Paymob's
 * order ID (U11), else a donation already settled by this transaction.
 */
async function findDonation(
  ctx: MutationCtx,
  tx: AppliedTransaction,
): Promise<Doc<"donations"> | null> {
  if (tx.reference) {
    const byReference = await ctx.db
      .query("donations")
      .withIndex("by_reference", (q) => q.eq("reference", tx.reference!))
      .unique();
    if (byReference) return byReference;
  }
  if (tx.paymobOrderId) {
    const byOrder = await ctx.db
      .query("donations")
      .withIndex("by_paymob_order", (q) =>
        q.eq("paymobOrderId", tx.paymobOrderId),
      )
      .first();
    if (byOrder) return byOrder;
  }
  return await ctx.db
    .query("donations")
    .withIndex("by_paymob_transaction", (q) =>
      q.eq("paymobTransactionId", tx.id),
    )
    .first();
}

/** An alert detail's first word: the reason, without amounts after it. */
function alertReason(detail: string | undefined): string {
  return (detail ?? "").split(" ")[0] ?? "";
}

/**
 * Raises one alert per transaction, kind and reason, ever: a repeated callback or
 * read-back doesn't alert again, even after staff resolved the first.
 */
export async function raiseTransactionAlert(
  ctx: MutationCtx,
  alert: {
    kind: StaffAlertKind;
    mode: PaymobMode;
    transactionId: string;
    donationId?: Id<"donations">;
    detail: string;
  },
): Promise<void> {
  const earlier = await ctx.db
    .query("staffAlerts")
    .withIndex("by_paymob_transaction", (q) =>
      q.eq("paymobTransactionId", alert.transactionId),
    )
    .collect();
  const reason = alertReason(alert.detail);
  if (
    earlier.some(
      (row) => row.kind === alert.kind && alertReason(row.detail) === reason,
    )
  ) {
    return;
  }
  await insertStaffAlert(ctx, {
    kind: alert.kind,
    mode: alert.mode,
    donationId: alert.donationId,
    paymobTransactionId: alert.transactionId,
    detail: alert.detail,
    createdAt: Date.now(),
  });
}

function ruleRow(row: Doc<"donations">): DonationRuleRow {
  return {
    state: row.state,
    amountPiastres: row.amountPiastres,
    currency: row.currency,
    mode: row.mode,
    paymobTransactionId: row.paymobTransactionId,
    refundedPiastres: row.refundedPiastres,
    expiresAt: row.expiresAt,
  };
}

function methodOf(tx: AppliedTransaction): DonationMethod | undefined {
  return DONATION_METHODS.find((method) => method === tx.sourceType);
}

/** Paymob's currency text, cut short for an audit note. */
function currencyNote(currency: string): string {
  return currency.replace(/[^A-Za-z]/g, "").slice(0, 8) || "?";
}

/**
 * Applies one transaction read back from Paymob. `eventId` is the callback
 * that asked for it, marked with the outcome; lookups (plan item 9) call it
 * without one.
 */
export const applyTransaction = internalMutation({
  args: {
    transaction: paymobTransactionValidator,
    eventId: v.optional(v.id("paymobEvents")),
    /**
     * The monthly gift whose subscription this transaction was read from
     * (convex/donations/monthly.ts). A transaction no donation has yet then
     * becomes the gift's new renewal donation.
     */
    monthlyGiftId: v.optional(v.id("monthlyGifts")),
  },
  returns: applyResultValidator,
  handler: async (
    ctx,
    { transaction: tx, eventId, monthlyGiftId },
  ): Promise<ApplyResult> => {
    const now = Date.now();

    const finish = async (status: EventStatus, detail: string) => {
      if (!eventId) return;
      const event = await ctx.db.get(eventId);
      if (!event) return;
      await ctx.db.patch(eventId, {
        status,
        detail,
        processedAt: now,
        nextAttemptAt: undefined,
      });
    };

    const settings = donationSettings();
    if (!settings.available) {
      await finish("ignored", "donations_unavailable");
      return { outcome: "ignored", detail: "donations_unavailable" };
    }
    const mode = settings.mode;

    // A transaction on another mode's integration is never applied (R7).
    if (
      tx.integrationId === undefined ||
      !modeIntegrationIds(settings).has(tx.integrationId)
    ) {
      await finish("ignored", "not_this_mode");
      return { outcome: "ignored", detail: "not_this_mode" };
    }

    let donation = await findDonation(ctx, tx);

    // A renewal read from its gift's subscription: a new donation for it.
    if (!donation && monthlyGiftId && !tx.isChild) {
      if (tx.pending) {
        // Paymob calls back again when it settles; the next read of the
        // subscription records it then.
        await finish("ignored", "pending");
        return { outcome: "ignored", detail: "pending" };
      }
      const gift = await ctx.db.get(monthlyGiftId);
      if (!gift || gift.mode !== mode) {
        await finish("ignored", gift ? "gift_mode_mismatch" : "no_gift");
        return {
          outcome: "ignored",
          detail: gift ? "gift_mode_mismatch" : "no_gift",
        };
      }
      const donationId = await ctx.db.insert("donations", {
        reference: newDonationReference(),
        // What the gift asked for: a different charge is flagged (R3, U2).
        amountPiastres: gift.amountPiastres,
        currency: gift.currency,
        kind: "monthly_renewal",
        donorName: gift.donorName,
        donorEmail: gift.donorEmail,
        donorPhone: gift.donorPhone,
        language: gift.language,
        consentAt: gift.createdAt,
        mode: gift.mode,
        state: "pending",
        paymobTransactionId: tx.id,
        ...(tx.paymobOrderId ? { paymobOrderId: tx.paymobOrderId } : {}),
        refundedPiastres: 0n,
        monthlyGiftId,
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("donationAudit", {
        donationId,
        monthlyGiftId,
        action: "renewal_recorded",
        toState: "pending",
        actor: "system",
        detail: `tx:${tx.id}`,
        time: now,
      });
      donation = await ctx.db.get(donationId);
    }

    // A renewal's transaction callback before its subscription is read:
    // the subscription's callback (or a later try) records it. No alert.
    // A declined one is recorded from the subscription's own callback.
    if (
      !donation &&
      !monthlyGiftId &&
      !tx.isChild &&
      tx.success &&
      tx.integrationId === motoIntegrationId(settings)
    ) {
      return { outcome: "awaits_subscription" };
    }

    if (
      donation &&
      monthlyGiftId &&
      donation.monthlyGiftId !== monthlyGiftId &&
      !tx.isChild
    ) {
      // A subscription's transaction already belongs to another donation.
      await raiseTransactionAlert(ctx, {
        kind: "mismatch",
        mode,
        transactionId: tx.id,
        donationId: donation._id,
        detail: "subscription_transaction_of_other_donation",
      });
      await finish("ignored", "subscription_transaction_of_other_donation");
      return {
        outcome: "ignored",
        donationId: donation._id,
        detail: "subscription_transaction_of_other_donation",
      };
    }

    if (!donation) {
      if (tx.success) {
        await raiseTransactionAlert(ctx, {
          kind: "unmatched_payment",
          mode,
          transactionId: tx.id,
          detail: tx.isChild ? "unmatched_refund_or_void" : "unmatched_payment",
        });
      }
      await finish(
        "unmatched",
        tx.success ? "unmatched_payment" : "unmatched_decline",
      );
      return { outcome: "unmatched" };
    }

    // A refund or void: what counts is the paid transaction's totals.
    if (tx.isChild) {
      const parentId = donation.paymobTransactionId;
      if (!parentId || parentId === tx.id) {
        await raiseTransactionAlert(ctx, {
          kind: "mismatch",
          mode,
          transactionId: tx.id,
          donationId: donation._id,
          detail: "refund_or_void_for_unpaid_donation",
        });
        await finish("ignored", "refund_or_void_for_unpaid_donation");
        return {
          outcome: "ignored",
          donationId: donation._id,
          detail: "refund_or_void_for_unpaid_donation",
        };
      }
      return { outcome: "read_parent", transactionId: parentId };
    }

    // Still in progress: Paymob calls back again when it settles, and the
    // lookups of plan item 9 catch it if not.
    if (tx.pending) {
      await finish("ignored", "pending");
      return {
        outcome: "ignored",
        donationId: donation._id,
        detail: "pending",
      };
    }

    let row = donation;
    const notes: string[] = [];
    let changed = false;

    /** What a donation's new state does to its monthly gift. */
    const moveGift = async (
      paidRow: Doc<"donations">,
      fact: DonationFact,
      to: string,
    ) => {
      const giftId = paidRow.monthlyGiftId;
      if (!giftId) return;
      // Paymob's time orders renewals; 0 means it was unreadable.
      const at = tx.createdAt > 0 ? tx.createdAt : now;
      const note = { transactionId: tx.id, donationId: paidRow._id };
      if (fact.type === "paid" && to === "paid") {
        await applyGiftFact(
          ctx,
          giftId,
          paidRow.kind === "monthly_first"
            ? { type: "first_payment_paid", paidAt: at }
            : { type: "renewal_paid", paidAt: at },
          note,
          now,
        );
        // No subscription yet: look for it in 10 minutes (plan item 12),
        // also for a gift already stopped, whose subscription is cancelled
        // at once when found (R5).
        const gift = await ctx.db.get(giftId);
        if (paidRow.kind === "monthly_first" && !gift?.paymobSubscriptionId) {
          await ctx.scheduler.runAfter(
            SUBSCRIPTION_LINK_WAIT_MS,
            internal.donations.monthly.checkLink,
            { monthlyGiftId: giftId, attempt: 0 },
          );
        }
        return;
      }
      if (
        fact.type === "declined" &&
        to === "failed" &&
        paidRow.kind === "monthly_renewal"
      ) {
        const decision = await applyGiftFact(
          ctx,
          giftId,
          { type: "renewal_failed", failedAt: at },
          note,
          now,
        );
        // The donor hears once per failure period (plan item 14): Paymob's
        // retries in the same period share the outbox key.
        if (decision?.kind === "change" && decision.to === "payment_failed") {
          const gift = await ctx.db.get(giftId);
          if (gift) {
            await enqueueRenewalFailedEmail(ctx, gift, paidRow._id, now);
          }
        }
      }
    };

    const apply = async (fact: DonationFact) => {
      const decision: DonationDecision = decideDonation(
        ruleRow(row),
        fact,
        now,
      );
      if (decision.kind === "same") return;
      if (decision.kind === "change") {
        const patch: Partial<Doc<"donations">> = { ...decision.patch };
        const method = methodOf(tx);
        if (fact.type === "paid" && method && row.method === undefined) {
          patch.method = method;
        }
        await ctx.db.patch(row._id, patch);
        row = { ...row, ...patch };
        changed = true;
        // The donor's email, in this same step (plan item 16): one per
        // event by its outbox key, sent later so it can't block this.
        await enqueueDonationEmail(ctx, row, decision.from, decision.to, now);
        notes.push(`${decision.from}->${decision.to}`);
        await ctx.db.insert("donationAudit", {
          donationId: row._id,
          monthlyGiftId: row.monthlyGiftId,
          action: `paymob_${fact.type}`,
          fromState: decision.from,
          toState: decision.to,
          actor: "system",
          detail: `tx:${tx.id}`,
          time: now,
        });
        if (row.monthlyGiftId) {
          await moveGift(row, fact, decision.to);
        }
        // Paymob's new refunded total settles our refund claims, and
        // records a refund made in Paymob's dashboard (plan item 18).
        if (fact.type === "refunded") {
          await settleRefunds(ctx, row, row.refundedPiastres, now);
        }
        return;
      }
      // Refused: recorded always; flagged and alerted when it matters.
      notes.push(decision.reason);
      const amountNote =
        decision.reason === "amount_mismatch"
          ? ` paid:${tx.amount} ${currencyNote(tx.currency)}`
          : "";
      await ctx.db.insert("donationAudit", {
        donationId: row._id,
        monthlyGiftId: row.monthlyGiftId,
        action: `refused_${fact.type}`,
        fromState: row.state,
        actor: "system",
        detail: `${decision.reason} tx:${tx.id}${amountNote}`,
        time: now,
      });
      const kind = decision.alert ? ALERT_KIND[decision.reason] : undefined;
      if (kind) {
        if (row.flag === undefined) {
          await ctx.db.patch(row._id, { flag: kind, flaggedAt: now });
          row = { ...row, flag: kind, flaggedAt: now };
        }
        await raiseTransactionAlert(ctx, {
          kind,
          mode,
          transactionId: tx.id,
          donationId: row._id,
          detail: `${decision.reason}${amountNote}`,
        });
      }
    };

    if (tx.success) {
      await apply({
        type: "paid",
        transactionId: tx.id,
        amountPiastres: tx.amount,
        currency: tx.currency,
        mode,
      });
      // Refund and void totals count only for the donation's own payment,
      // never for a second payment that was refused above.
      if (row.paymobTransactionId === tx.id) {
        if (tx.isVoided) await apply({ type: "voided" });
        else if (tx.refundedAmount > 0n) {
          await apply({
            type: "refunded",
            totalRefundedPiastres: tx.refundedAmount,
          });
        }
      }
    } else {
      await apply({ type: "declined", transactionId: tx.id, mode });
    }

    const detail = notes.length > 0 ? notes.join(",") : "repeat";
    if (changed) {
      await finish("applied", detail);
      return { outcome: "applied", donationId: row._id };
    }
    await finish("ignored", detail);
    return { outcome: "ignored", donationId: row._id, detail };
  },
});
