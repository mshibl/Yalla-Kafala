/**
 * Shared pieces of the finance admin (YKPAY plan item 17): what an admin
 * list or detail returns for each row (never the checkout URL, the
 * intention ID or the form's one-time key), the list filters, and the
 * indexed, paged queries behind them.
 *
 * Every public function that uses these calls `requireFinance` first.
 */
import type { FilterBuilder, NamedTableInfo } from "convex/server";
import { ConvexError, v } from "convex/values";
import type { DataModel, Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import {
  donationKindValidator,
  donationMethodValidator,
  donationStateValidator,
  monthlyGiftStateValidator,
  paymobModeValidator,
} from "../donations/validators";
import type { PaymobMode } from "../donations/settings";
import { checkExportRange } from "../lib/adminExport";
import type { DonationKind, DonationMethod } from "../lib/donationRules";

/** The donation list's filters. Times are ms; `to` is exclusive. */
export const donationFiltersValidator = {
  from: v.optional(v.number()),
  to: v.optional(v.number()),
  state: v.optional(donationStateValidator),
  kind: v.optional(donationKindValidator),
  method: v.optional(donationMethodValidator),
  mode: v.optional(paymobModeValidator),
};

/** The monthly gift list's filters. */
export const monthlyGiftFiltersValidator = {
  from: v.optional(v.number()),
  to: v.optional(v.number()),
  state: v.optional(monthlyGiftStateValidator),
  mode: v.optional(paymobModeValidator),
};

export const NO_START = 0;
export const NO_END = Number.MAX_SAFE_INTEGER;

/** A donation as the admin sees it: no checkout secret or form key. */
export function adminDonation(row: Doc<"donations">) {
  return {
    _id: row._id,
    reference: row.reference,
    amountPiastres: row.amountPiastres,
    currency: row.currency,
    kind: row.kind,
    method: row.method,
    donorName: row.donorName,
    donorEmail: row.donorEmail,
    donorPhone: row.donorPhone,
    language: row.language,
    mode: row.mode,
    state: row.state,
    refundedPiastres: row.refundedPiastres,
    flag: row.flag,
    monthlyGiftId: row.monthlyGiftId,
    paymobOrderId: row.paymobOrderId,
    paymobTransactionId: row.paymobTransactionId,
    checkoutState: row.checkoutState,
    startedBy: row.startedBy,
    consentAt: row.consentAt,
    createdAt: row.createdAt,
    paidAt: row.paidAt,
    failedAt: row.failedAt,
    expiredAt: row.expiredAt,
    refundedAt: row.refundedAt,
    voidedAt: row.voidedAt,
  };
}
export type AdminDonation = ReturnType<typeof adminDonation>;

/** A monthly gift as the admin sees it. */
export function adminMonthlyGift(row: Doc<"monthlyGifts">) {
  return {
    _id: row._id,
    amountPiastres: row.amountPiastres,
    currency: row.currency,
    donorName: row.donorName,
    donorEmail: row.donorEmail,
    donorPhone: row.donorPhone,
    language: row.language,
    mode: row.mode,
    state: row.state,
    paymobSubscriptionId: row.paymobSubscriptionId,
    firstDonationId: row.firstDonationId,
    replacesGiftId: row.replacesGiftId,
    nextChargeAt: row.nextChargeAt,
    cardLastFour: row.cardLastFour,
    lastPaidAt: row.lastPaidAt,
    lastFailedAt: row.lastFailedAt,
    stopRequestedAt: row.stopRequestedAt,
    stopReason: row.stopReason,
    endedAt: row.endedAt,
    createdAt: row.createdAt,
  };
}
export type AdminMonthlyGift = ReturnType<typeof adminMonthlyGift>;

type DonationFilter = FilterBuilder<NamedTableInfo<DataModel, "donations">>;
type GiftFilter = FilterBuilder<NamedTableInfo<DataModel, "monthlyGifts">>;

/** The donation filters an index can't cover, as one filter expression. */
export function donationRest(
  q: DonationFilter,
  rest: {
    state?: Doc<"donations">["state"];
    kind?: DonationKind;
    method?: DonationMethod;
    mode?: PaymobMode;
  },
) {
  const conditions = [];
  if (rest.state) conditions.push(q.eq(q.field("state"), rest.state));
  if (rest.kind) conditions.push(q.eq(q.field("kind"), rest.kind));
  if (rest.method) conditions.push(q.eq(q.field("method"), rest.method));
  if (rest.mode) conditions.push(q.eq(q.field("mode"), rest.mode));
  return conditions.length > 0 ? q.and(...conditions) : true;
}

/** The monthly gift filters an index can't cover. */
export function giftRest(
  q: GiftFilter,
  rest: { state?: Doc<"monthlyGifts">["state"]; mode?: PaymobMode },
) {
  const conditions = [];
  if (rest.state) conditions.push(q.eq(q.field("state"), rest.state));
  if (rest.mode) conditions.push(q.eq(q.field("mode"), rest.mode));
  return conditions.length > 0 ? q.and(...conditions) : true;
}

type DonationFilters = {
  from?: number;
  to?: number;
  state?: Doc<"donations">["state"];
  kind?: DonationKind;
  method?: DonationMethod;
  mode?: PaymobMode;
};

/**
 * The donations matching the filters, newest first, through the index that
 * narrows them most: an email search uses `by_email_created`, a state
 * `by_state_created`, else `by_created`; all three bound the date range in
 * the index. What no index covers is filtered while paging.
 */
export function donationsQuery(
  ctx: QueryCtx,
  filters: DonationFilters,
  email?: string,
) {
  const from = filters.from ?? NO_START;
  const to = filters.to ?? NO_END;
  const table = ctx.db.query("donations");
  if (email !== undefined) {
    return table
      .withIndex("by_email_created", (q) =>
        q.eq("donorEmail", email).gte("createdAt", from).lt("createdAt", to),
      )
      .order("desc")
      .filter((q) => donationRest(q, filters));
  }
  const state = filters.state;
  if (state !== undefined) {
    return table
      .withIndex("by_state_created", (q) =>
        q.eq("state", state).gte("createdAt", from).lt("createdAt", to),
      )
      .order("desc")
      .filter((q) => donationRest(q, { ...filters, state: undefined }));
  }
  return table
    .withIndex("by_created", (q) =>
      q.gte("createdAt", from).lt("createdAt", to),
    )
    .order("desc")
    .filter((q) => donationRest(q, filters));
}

type GiftFilters = {
  from?: number;
  to?: number;
  state?: Doc<"monthlyGifts">["state"];
  mode?: PaymobMode;
};

/** The monthly gifts matching the filters, newest first, by index. */
export function monthlyGiftsQuery(
  ctx: QueryCtx,
  filters: GiftFilters,
  email?: string,
) {
  const from = filters.from ?? NO_START;
  const to = filters.to ?? NO_END;
  const table = ctx.db.query("monthlyGifts");
  if (email !== undefined) {
    return table
      .withIndex("by_email_created", (q) =>
        q.eq("donorEmail", email).gte("createdAt", from).lt("createdAt", to),
      )
      .order("desc")
      .filter((q) => giftRest(q, filters));
  }
  const state = filters.state;
  if (state !== undefined) {
    return table
      .withIndex("by_state_created", (q) =>
        q.eq("state", state).gte("createdAt", from).lt("createdAt", to),
      )
      .order("desc")
      .filter((q) => giftRest(q, { ...filters, state: undefined }));
  }
  return table
    .withIndex("by_created", (q) =>
      q.gte("createdAt", from).lt("createdAt", to),
    )
    .order("desc")
    .filter((q) => giftRest(q, filters));
}

/** The donation with this reference, if any (references are unique). */
export async function donationByReference(ctx: QueryCtx, reference: string) {
  return await ctx.db
    .query("donations")
    .withIndex("by_reference", (q) => q.eq("reference", reference))
    .first();
}

/**
 * `checkExportRange` with its refusal as a ConvexError code
 * (`BAD_RANGE`, `RANGE_TOO_LONG`), which reaches the browser in
 * production, where a plain Error's message is hidden.
 */
export function checkRange(from: number, to: number): void {
  try {
    checkExportRange(from, to);
  } catch (error) {
    throw new ConvexError({ code: (error as Error).message });
  }
}

/** An empty page, for a search that matches nothing. */
export function emptyPage<T>() {
  return { page: [] as T[], isDone: true, continueCursor: "" };
}
