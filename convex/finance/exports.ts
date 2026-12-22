import { v } from "convex/values";
import { mutation } from "../_generated/server";
import type { DonationEnv } from "../donations/settings";
import {
  donationKindValidator,
  donationMethodValidator,
  donationStateValidator,
  monthlyGiftStateValidator,
} from "../donations/validators";
import {
  countedMode,
  csvLine,
  isoTime,
  MAX_EXPORT_ROWS,
  piastresToPoundsText,
} from "../lib/adminExport";
import { requireFinance } from "../lib/finance";
import { checkRange, donationsQuery, monthlyGiftsQuery } from "./adminRows";

// CSV exports for the finance admin (YKPAY plan item 17). Mutations, not
// queries, so each export is recorded in `donationAudit` in the same step
// (who, which list, how many rows; never donor details). Only rows of the
// counted mode are exported: on the live deployment, live rows only, never
// test or fake ones (R7). Every cell goes through `csvCell`, which
// neutralises spreadsheet formulas. A date range is required and capped,
// and an export holds at most MAX_EXPORT_ROWS rows (`truncated` says so).

const DONATION_COLUMNS = [
  "reference",
  "created_at",
  "paid_at",
  "kind",
  "method",
  "state",
  "amount_egp",
  "refunded_egp",
  "currency",
  "donor_name",
  "donor_email",
  "donor_phone",
  "language",
  "mode",
  "paymob_transaction_id",
  "monthly_gift_id",
];

const GIFT_COLUMNS = [
  "monthly_gift_id",
  "created_at",
  "state",
  "amount_egp",
  "currency",
  "donor_name",
  "donor_email",
  "donor_phone",
  "language",
  "mode",
  "card_last_four",
  "next_charge_at",
  "last_paid_at",
  "stop_requested_at",
  "stop_reason",
  "ended_at",
];

export const exportDonations = mutation({
  args: {
    from: v.number(),
    to: v.number(),
    state: v.optional(donationStateValidator),
    kind: v.optional(donationKindValidator),
    method: v.optional(donationMethodValidator),
  },
  handler: async (ctx, filters) => {
    const userId = await requireFinance(ctx);
    checkRange(filters.from, filters.to);
    const mode = countedMode(process.env as DonationEnv);
    const rows = await donationsQuery(ctx, { ...filters, mode }).take(
      MAX_EXPORT_ROWS + 1,
    );
    const truncated = rows.length > MAX_EXPORT_ROWS;
    const kept = rows.slice(0, MAX_EXPORT_ROWS);
    let csv = csvLine(DONATION_COLUMNS);
    for (const row of kept) {
      csv += csvLine([
        row.reference,
        isoTime(row.createdAt),
        isoTime(row.paidAt),
        row.kind,
        row.method,
        row.state,
        piastresToPoundsText(row.amountPiastres),
        piastresToPoundsText(row.refundedPiastres),
        row.currency,
        row.donorName,
        row.donorEmail,
        row.donorPhone,
        row.language,
        row.mode,
        row.paymobTransactionId,
        row.monthlyGiftId,
      ]);
    }
    await ctx.db.insert("donationAudit", {
      action: "export_donations",
      actor: userId,
      detail: exportDetail(mode, kept.length, truncated, filters),
      time: Date.now(),
    });
    return { csv, rows: kept.length, truncated, mode };
  },
});

export const exportMonthlyGifts = mutation({
  args: {
    from: v.number(),
    to: v.number(),
    state: v.optional(monthlyGiftStateValidator),
  },
  handler: async (ctx, filters) => {
    const userId = await requireFinance(ctx);
    checkRange(filters.from, filters.to);
    const mode = countedMode(process.env as DonationEnv);
    const rows = await monthlyGiftsQuery(ctx, { ...filters, mode }).take(
      MAX_EXPORT_ROWS + 1,
    );
    const truncated = rows.length > MAX_EXPORT_ROWS;
    const kept = rows.slice(0, MAX_EXPORT_ROWS);
    let csv = csvLine(GIFT_COLUMNS);
    for (const row of kept) {
      csv += csvLine([
        row._id,
        isoTime(row.createdAt),
        row.state,
        piastresToPoundsText(row.amountPiastres),
        row.currency,
        row.donorName,
        row.donorEmail,
        row.donorPhone,
        row.language,
        row.mode,
        row.cardLastFour,
        isoTime(row.nextChargeAt),
        isoTime(row.lastPaidAt),
        isoTime(row.stopRequestedAt),
        row.stopReason,
        isoTime(row.endedAt),
      ]);
    }
    await ctx.db.insert("donationAudit", {
      action: "export_monthly_gifts",
      actor: userId,
      detail: exportDetail(mode, kept.length, truncated, filters),
      time: Date.now(),
    });
    return { csv, rows: kept.length, truncated, mode };
  },
});

/** The audit entry's detail: the mode, range, filters and row count. */
function exportDetail(
  mode: string,
  rows: number,
  truncated: boolean,
  filters: { from: number; to: number } & Record<string, unknown>,
): string {
  const parts = [
    `mode=${mode}`,
    `rows=${rows}`,
    `from=${isoTime(filters.from)}`,
    `to=${isoTime(filters.to)}`,
  ];
  for (const key of ["state", "kind", "method"]) {
    const value = filters[key];
    if (typeof value === "string") parts.push(`${key}=${value}`);
  }
  if (truncated) parts.push("truncated");
  return parts.join(" ");
}
