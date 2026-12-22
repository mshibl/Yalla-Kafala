import { paginationOptsValidator } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import { mutation, query, type QueryCtx } from "../_generated/server";
import { staffAlertStateValidator } from "../donations/validators";
import { checkAlertNote } from "../lib/adminExport";
import { requireFinance } from "../lib/finance";

// The finance admin's alerts page (YKPAY plan item 17,
// /admin/donation-alerts): every staff alert (unmatched payments, wrong
// amounts, overdue stops, refund problems…), marked handled with a note,
// and the emails the sender gave up on. Every function starts with
// `requireFinance`; lists are indexed and paged.

async function referenceOf(
  ctx: QueryCtx,
  donationId: Id<"donations"> | undefined,
): Promise<string | undefined> {
  if (!donationId) return undefined;
  return (await ctx.db.get(donationId))?.reference;
}

/** One page of staff alerts in one state, newest first. */
export const listAlerts = query({
  args: {
    state: staffAlertStateValidator,
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { state, paginationOpts }) => {
    await requireFinance(ctx);
    const result = await ctx.db
      .query("staffAlerts")
      .withIndex("by_state_created", (q) => q.eq("state", state))
      .order("desc")
      .paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (alert) => ({
        _id: alert._id,
        kind: alert.kind,
        mode: alert.mode,
        state: alert.state,
        donationId: alert.donationId,
        reference: await referenceOf(ctx, alert.donationId),
        monthlyGiftId: alert.monthlyGiftId,
        paymobTransactionId: alert.paymobTransactionId,
        paymobSubscriptionId: alert.paymobSubscriptionId,
        detail: alert.detail,
        createdAt: alert.createdAt,
        emailedAt: alert.emailedAt,
        resolvedAt: alert.resolvedAt,
        resolvedBy: alert.resolvedBy,
        resolvedNote: alert.resolvedNote,
      })),
    );
    return { ...result, page };
  },
});

/**
 * Marks an open alert handled, with staff's note, and records it in
 * `donationAudit` against the alert's donation, gift or refund. An alert
 * already handled is refused with `ALREADY_RESOLVED`.
 */
export const resolveAlert = mutation({
  args: { alertId: v.id("staffAlerts"), note: v.string() },
  handler: async (ctx, { alertId, note }) => {
    const userId = await requireFinance(ctx);
    let checked: string;
    try {
      checked = checkAlertNote(note);
    } catch (error) {
      throw new ConvexError({ code: (error as Error).message });
    }
    const alert = await ctx.db.get(alertId);
    if (alert === null) throw new ConvexError({ code: "NOT_FOUND" });
    if (alert.state === "resolved") {
      throw new ConvexError({ code: "ALREADY_RESOLVED" });
    }
    const now = Date.now();
    await ctx.db.patch(alertId, {
      state: "resolved",
      resolvedAt: now,
      resolvedBy: userId,
      resolvedNote: checked,
    });
    await ctx.db.insert("donationAudit", {
      donationId: alert.donationId,
      monthlyGiftId: alert.monthlyGiftId,
      refundId: alert.refundId,
      action: "alert_resolved",
      fromState: "open",
      toState: "resolved",
      actor: userId,
      // The alert's kind only: the note stays on the alert.
      detail: `alert=${alert.kind}`,
      time: now,
    });
    return null;
  },
});

/**
 * One page of emails the sender gave up on, newest first: kind, who it was
 * for (donor or staff), the error code and tries. Never the address or
 * the text.
 */
export const listFailedEmails = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    await requireFinance(ctx);
    const result = await ctx.db
      .query("emailOutbox")
      .withIndex("by_state_created", (q) => q.eq("state", "failed"))
      .order("desc")
      .paginate(paginationOpts);
    const page = await Promise.all(
      result.page.map(async (email) => ({
        _id: email._id,
        kind: email.kind,
        to: email.to,
        mode: email.mode,
        donationId: email.donationId,
        reference: await referenceOf(ctx, email.donationId),
        attempts: email.attempts,
        lastError: email.lastError,
        createdAt: email.createdAt,
        updatedAt: email.updatedAt,
      })),
    );
    return { ...result, page };
  },
});
