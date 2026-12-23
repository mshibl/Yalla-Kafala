import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import {
  type DonationEnv,
  donationSettings,
  isLiveDeployment,
} from "../donations/settings";
import {
  countedMode,
  DETAIL_HISTORY_LIMIT,
  MAX_PAGE_ROWS_READ,
  MAX_TOTAL_ROWS,
  parseAdminSearch,
} from "../lib/adminExport";
import { DONATION_PAID_STATES } from "../lib/donationRules";
import { requireFinance } from "../lib/finance";
import { refundableLeft } from "../lib/refundRules";
import {
  adminDonation,
  adminMonthlyGift,
  checkRange,
  donationByReference,
  donationFiltersValidator,
  donationsQuery,
  emptyPage,
  type AdminDonation,
} from "./adminRows";

// The finance admin's donation pages (YKPAY plan item 17, /admin/donations).
// Every function here starts with `requireFinance`: being signed in is not
// enough. Lists are indexed and paged; nothing loads a whole table.

/**
 * What the admin's banner and totals need: this backend's Paymob mode,
 * whether it is the live deployment, and the one mode that counts in
 * totals and exports (R7). Names no key or variable value.
 */
export const adminStatus = query({
  args: {},
  handler: async (ctx) => {
    await requireFinance(ctx);
    const env = process.env as DonationEnv;
    const settings = donationSettings();
    return {
      available: settings.available,
      mode: settings.available ? settings.mode : null,
      open: settings.open,
      liveDeployment: isLiveDeployment(env),
      countedMode: countedMode(env),
    };
  },
});

/**
 * One page of donations, newest first. `search` is an email (exact, any
 * case) or a reference; a reference finds that one donation whatever the
 * other filters say.
 */
export const listDonations = query({
  args: {
    ...donationFiltersValidator,
    search: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { paginationOpts, search, ...filters }) => {
    await requireFinance(ctx);
    const parsed = parseAdminSearch(search);
    if (parsed.kind === "reference") {
      const row = await donationByReference(ctx, parsed.reference);
      return row
        ? { page: [adminDonation(row)], isDone: true, continueCursor: "" }
        : emptyPage<AdminDonation>();
    }
    const result = await donationsQuery(
      ctx,
      filters,
      parsed.kind === "email" ? parsed.email : undefined,
    ).paginate({ ...paginationOpts, maximumRowsRead: MAX_PAGE_ROWS_READ });
    return { ...result, page: result.page.map(adminDonation) };
  },
});

/**
 * Money received in a date range, by the day it was paid: paid, partly
 * refunded and refunded donations of the counted mode only (on the live
 * deployment, live rows only, R7), with what was returned of them since. A
 * voided payment was cancelled before the money moved, so it is counted in
 * neither. Reads at most MAX_TOTAL_ROWS rows; `truncated` says when the
 * range holds more.
 */
export const donationTotals = query({
  args: { from: v.number(), to: v.number() },
  handler: async (ctx, { from, to }) => {
    await requireFinance(ctx);
    checkRange(from, to);
    const mode = countedMode(process.env as DonationEnv);
    let count = 0;
    let receivedPiastres = 0n;
    let refundedPiastres = 0n;
    let truncated = false;
    for (const state of DONATION_PAID_STATES) {
      if (state === "voided") continue;
      // One row past the cap (even with none left) shows whether there are more.
      const left = MAX_TOTAL_ROWS - count;
      const rows = await ctx.db
        .query("donations")
        .withIndex("by_mode_state_paid", (q) =>
          q
            .eq("mode", mode)
            .eq("state", state)
            .gte("paidAt", from)
            .lt("paidAt", to),
        )
        .take(left + 1);
      for (const row of rows.slice(0, left)) {
        count += 1;
        receivedPiastres += row.amountPiastres;
        refundedPiastres += row.refundedPiastres;
      }
      if (rows.length > left) {
        truncated = true;
        break;
      }
    }
    return { mode, count, receivedPiastres, refundedPiastres, truncated };
  },
});

/**
 * One donation with its history: audit entries, refunds, staff alerts,
 * emails (address and state, never the text) and Paymob callbacks
 * (IDs and outcome only).
 */
export const donationDetail = query({
  args: { donationId: v.id("donations") },
  handler: async (ctx, { donationId }) => {
    await requireFinance(ctx);
    const row = await ctx.db.get(donationId);
    if (row === null) return null;
    const [audit, refunds, alerts, emails, events, gift] = await Promise.all([
      ctx.db
        .query("donationAudit")
        .withIndex("by_donation_time", (q) => q.eq("donationId", donationId))
        .order("desc")
        .take(DETAIL_HISTORY_LIMIT),
      ctx.db
        .query("refunds")
        .withIndex("by_donation", (q) => q.eq("donationId", donationId))
        .take(DETAIL_HISTORY_LIMIT),
      ctx.db
        .query("staffAlerts")
        .withIndex("by_donation", (q) => q.eq("donationId", donationId))
        .take(DETAIL_HISTORY_LIMIT),
      ctx.db
        .query("emailOutbox")
        .withIndex("by_donation", (q) => q.eq("donationId", donationId))
        .take(DETAIL_HISTORY_LIMIT),
      ctx.db
        .query("paymobEvents")
        .withIndex("by_reference", (q) => q.eq("reference", row.reference))
        .take(DETAIL_HISTORY_LIMIT),
      row.monthlyGiftId ? ctx.db.get(row.monthlyGiftId) : null,
    ]);
    // What a refund may still take (convex/finance/refunds.ts checks it
    // again on the server), or why this donation can't be refunded here.
    const settings = donationSettings();
    const refundBlock: string | undefined = !settings.available
      ? "UNAVAILABLE"
      : row.mode !== settings.mode
        ? "WRONG_MODE"
        : row.state !== "paid" && row.state !== "partly_refunded"
          ? "NOT_REFUNDABLE"
          : !row.paymobTransactionId
            ? "NO_TRANSACTION"
            : undefined;
    return {
      donation: adminDonation(row),
      monthlyGift: gift ? adminMonthlyGift(gift) : null,
      refundable: {
        leftPiastres: refundableLeft(
          row.amountPiastres,
          row.refundedPiastres,
          refunds,
        ),
        ...(refundBlock ? { block: refundBlock } : {}),
      },
      audit: audit.map((entry) => ({
        _id: entry._id,
        action: entry.action,
        fromState: entry.fromState,
        toState: entry.toState,
        actor: entry.actor,
        detail: entry.detail,
        time: entry.time,
      })),
      refunds: refunds.map((refund) => ({
        _id: refund._id,
        amountPiastres: refund.amountPiastres,
        reason: refund.reason,
        source: refund.source,
        state: refund.state,
        requestedBy: refund.requestedBy,
        error: refund.error,
        createdAt: refund.createdAt,
        settledAt: refund.settledAt,
      })),
      alerts: alerts.map((alert) => ({
        _id: alert._id,
        kind: alert.kind,
        state: alert.state,
        detail: alert.detail,
        createdAt: alert.createdAt,
        resolvedAt: alert.resolvedAt,
        resolvedNote: alert.resolvedNote,
      })),
      emails: emails.map((email) => ({
        _id: email._id,
        kind: email.kind,
        to: email.to,
        state: email.state,
        attempts: email.attempts,
        lastError: email.lastError,
        createdAt: email.createdAt,
        sentAt: email.sentAt,
      })),
      events: events.map((event) => ({
        _id: event._id,
        kind: event.kind,
        trigger: event.trigger,
        status: event.status,
        detail: event.detail,
        transactionId: event.transactionId,
        receivedAt: event.receivedAt,
      })),
    };
  },
});
