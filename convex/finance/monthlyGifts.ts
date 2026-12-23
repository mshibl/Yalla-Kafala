import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import {
  DETAIL_HISTORY_LIMIT,
  MAX_PAGE_ROWS_READ,
  parseAdminSearch,
} from "../lib/adminExport";
import { requireFinance } from "../lib/finance";
import {
  adminDonation,
  adminMonthlyGift,
  type AdminMonthlyGift,
  donationByReference,
  emptyPage,
  monthlyGiftFiltersValidator,
  monthlyGiftsQuery,
} from "./adminRows";

// The finance admin's monthly gift pages (YKPAY plan item 17,
// /admin/monthly-gifts). Every function starts with `requireFinance`.
// Lists are indexed and paged; nothing loads a whole table. Monthly gifts
// are by card only, so there is no kind or method filter here.

/**
 * One page of monthly gifts, newest first. `search` is an email or the
 * reference of any of the gift's payments; a reference finds that gift
 * whatever the other filters say.
 */
export const listMonthlyGifts = query({
  args: {
    ...monthlyGiftFiltersValidator,
    search: v.optional(v.string()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { paginationOpts, search, ...filters }) => {
    await requireFinance(ctx);
    const parsed = parseAdminSearch(search);
    if (parsed.kind === "reference") {
      const donation = await donationByReference(ctx, parsed.reference);
      const gift = donation?.monthlyGiftId
        ? await ctx.db.get(donation.monthlyGiftId)
        : null;
      return gift
        ? { page: [adminMonthlyGift(gift)], isDone: true, continueCursor: "" }
        : emptyPage<AdminMonthlyGift>();
    }
    const result = await monthlyGiftsQuery(
      ctx,
      filters,
      parsed.kind === "email" ? parsed.email : undefined,
    ).paginate({ ...paginationOpts, maximumRowsRead: MAX_PAGE_ROWS_READ });
    return { ...result, page: result.page.map(adminMonthlyGift) };
  },
});

/** One monthly gift with its payments, audit entries and staff alerts. */
export const monthlyGiftDetail = query({
  args: { monthlyGiftId: v.id("monthlyGifts") },
  handler: async (ctx, { monthlyGiftId }) => {
    await requireFinance(ctx);
    const gift = await ctx.db.get(monthlyGiftId);
    if (gift === null) return null;
    const [payments, audit, alerts] = await Promise.all([
      ctx.db
        .query("donations")
        .withIndex("by_monthly_gift_created", (q) =>
          q.eq("monthlyGiftId", monthlyGiftId),
        )
        .order("desc")
        .take(DETAIL_HISTORY_LIMIT),
      ctx.db
        .query("donationAudit")
        .withIndex("by_monthly_gift_time", (q) =>
          q.eq("monthlyGiftId", monthlyGiftId),
        )
        .order("desc")
        .take(DETAIL_HISTORY_LIMIT),
      ctx.db
        .query("staffAlerts")
        .withIndex("by_monthly_gift", (q) =>
          q.eq("monthlyGiftId", monthlyGiftId),
        )
        .take(DETAIL_HISTORY_LIMIT),
    ]);
    return {
      gift: adminMonthlyGift(gift),
      payments: payments.map(adminDonation),
      audit: audit.map((entry) => ({
        _id: entry._id,
        action: entry.action,
        fromState: entry.fromState,
        toState: entry.toState,
        actor: entry.actor,
        detail: entry.detail,
        time: entry.time,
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
    };
  },
});
