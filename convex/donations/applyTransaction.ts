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
import { enqueueDonationEmail, insertStaffAlert } from "../email/outbox";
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
// Monthly gifts (activating a gift on its first payment, renewals) are
// YKPAY-16's; this only settles the donation row.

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
  const set = new Set([ids.card, ids.wallet]);
  if (ids.moto !== undefined) set.add(ids.moto);
  return set;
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

/**
 * Raises one alert per transaction and kind, ever: a repeated callback or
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
  if (earlier.some((row) => row.kind === alert.kind)) return;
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
  },
  returns: applyResultValidator,
  handler: async (ctx, { transaction: tx, eventId }): Promise<ApplyResult> => {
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

    const donation = await findDonation(ctx, tx);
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
