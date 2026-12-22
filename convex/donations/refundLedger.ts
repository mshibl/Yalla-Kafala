import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { settleByTotal } from "../lib/refundRules";
import type { Piastres } from "../lib/money";

// The refunds ledger (YKPAY plan item 18): matches Paymob's refunded total
// for a donation against our `refunds` rows, inside the caller's mutation.
// It writes refunds rows and donationAudit only, never the donation: only
// applyTransaction marks money returned (R2).
//
// Called by applyTransaction when a donation's refunded total grows (a
// callback, a lookup or the daily check), and by convex/finance/refunds.ts
// when a refund's lookup reads the total. Uncertain claims the total covers
// are marked succeeded; money no claim explains, once none is open, is a
// refund made in Paymob's dashboard and gets its own row.

/** How many refunds rows one donation is read with. */
const LEDGER_LIMIT = 200;

/** A donation's refunds rows (bounded: a payment has a handful). */
export async function refundRows(
  ctx: MutationCtx,
  donationId: Doc<"donations">["_id"],
): Promise<Doc<"refunds">[]> {
  return await ctx.db
    .query("refunds")
    .withIndex("by_donation", (q) => q.eq("donationId", donationId))
    .take(LEDGER_LIMIT);
}

/**
 * Settles this donation's refunds rows by Paymob's refunded total. Safe to
 * call again with the same total: covered rows are already succeeded and
 * the dashboard row already explains the rest.
 */
export async function settleRefunds(
  ctx: MutationCtx,
  donation: Doc<"donations">,
  totalRefundedPiastres: Piastres,
  now: number,
): Promise<void> {
  const rows = await refundRows(ctx, donation._id);
  const { succeeded, dashboardPiastres } = settleByTotal(
    totalRefundedPiastres,
    rows,
  );
  for (const row of succeeded) {
    await ctx.db.patch(row._id, {
      state: "succeeded",
      error: undefined,
      settledAt: now,
    });
    await ctx.db.insert("donationAudit", {
      donationId: donation._id,
      refundId: row._id,
      action: "refund_seen_at_paymob",
      fromState: row.state,
      toState: "succeeded",
      actor: "system",
      detail: `total:${totalRefundedPiastres}`,
      time: now,
    });
  }
  if (dashboardPiastres > 0n) {
    const refundId = await ctx.db.insert("refunds", {
      donationId: donation._id,
      mode: donation.mode,
      amountPiastres: dashboardPiastres,
      source: "paymob_dashboard",
      state: "succeeded",
      createdAt: now,
      settledAt: now,
    });
    await ctx.db.insert("donationAudit", {
      donationId: donation._id,
      monthlyGiftId: donation.monthlyGiftId,
      refundId,
      action: "refund_from_paymob_dashboard",
      toState: "succeeded",
      actor: "system",
      detail: `amount:${dashboardPiastres} total:${totalRefundedPiastres}`,
      time: now,
    });
  }
}
