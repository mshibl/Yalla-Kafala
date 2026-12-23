/**
 * Money in whole piastres (YKPAY plan item 5, R9). 100 piastres = 1 EGP.
 *
 * Every stored amount is a `bigint` of piastres (`v.int64()` in the schema),
 * so no amount field can hold pounds or a fraction. Pounds exist only on
 * screen (`piastresToPounds`, `formatPounds`) and in what a donor types
 * (`poundsToPiastres`). Paymob's `amount_cents` is piastres too; convert at
 * the edge with `fromPaymobAmountCents` and `toPaymobAmountCents`.
 *
 * Plain functions with no Convex imports, so they can be unit-tested.
 * Shape follows Hakimy's `convex/lib/payments/money.ts`.
 */

/** A whole, non-negative number of piastres. */
export type Piastres = bigint;

export const PIASTRES_PER_POUND = 100n;

/** The only currency donations take. */
export const DONATION_CURRENCY = "EGP" as const;
export type DonationCurrency = typeof DONATION_CURRENCY;

/** Smallest donation we accept: 5 EGP (owner's default, plan item 7). */
export const MIN_DONATION_PIASTRES: Piastres = 500n;

/** True for a whole, non-negative bigint. */
export function isPiastres(value: unknown): value is Piastres {
  return typeof value === "bigint" && value >= 0n;
}

/** Throws unless `value` is a whole, non-negative bigint of piastres. */
export function assertPiastres(value: unknown): asserts value is Piastres {
  if (!isPiastres(value)) {
    throw new Error("Amount must be a whole, non-negative piastre amount");
  }
}

/**
 * Pounds a person typed, with at most two decimals, to piastres. Throws on
 * a negative, non-finite or over-precise amount, or one too large to be
 * exact. Use `wholePoundsToPiastres` where only whole pounds are allowed.
 */
export function poundsToPiastres(pounds: number): Piastres {
  if (!Number.isFinite(pounds) || pounds < 0) {
    throw new Error("Amount must be a non-negative number of pounds");
  }
  const scaled = Math.round(pounds * 100);
  // Reject 1.005 and the like: the rounded value must give back the input.
  if (!Number.isSafeInteger(scaled) || Math.abs(scaled / 100 - pounds) > 1e-9) {
    throw new Error("Amount must have at most two decimals");
  }
  return BigInt(scaled);
}

/** Whole pounds (the donate form's rule, plan item 7) to piastres. */
export function wholePoundsToPiastres(pounds: number): Piastres {
  if (!Number.isSafeInteger(pounds) || pounds < 0) {
    throw new Error("Amount must be a whole, non-negative number of pounds");
  }
  return BigInt(pounds) * PIASTRES_PER_POUND;
}

/** Piastres to pounds, for display only. Never store the result. */
export function piastresToPounds(amount: Piastres): number {
  assertPiastres(amount);
  const whole = amount / PIASTRES_PER_POUND;
  const rest = amount % PIASTRES_PER_POUND;
  return Number(whole) + Number(rest) / 100;
}

/**
 * Piastres as pounds for the screen, e.g. "1,250 EGP" or "12.50 EGP" in
 * English and Arabic digits in Arabic. Whole amounts show no decimals.
 */
export function formatPounds(amount: Piastres, locale: "en" | "ar"): string {
  const pounds = piastresToPounds(amount);
  const whole = amount % PIASTRES_PER_POUND === 0n;
  const number = new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-US", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(pounds);
  return locale === "ar" ? `${number} جنيه` : `${number} EGP`;
}

/**
 * Paymob's `amount_cents` (a number, or a numeric string in some bodies) to
 * piastres. Returns undefined for anything that is not a whole,
 * non-negative amount, so a malformed value is refused, never rounded.
 */
export function fromPaymobAmountCents(value: unknown): Piastres | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0
      ? BigInt(value)
      : undefined;
  }
  if (typeof value === "string" && /^\d{1,15}$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  return undefined;
}

/** Piastres to the number Paymob's `amount_cents` takes. */
export function toPaymobAmountCents(amount: Piastres): number {
  assertPiastres(amount);
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Amount is too large to send to Paymob");
  }
  return Number(amount);
}

/** The smaller of two amounts. */
export function minPiastres(a: Piastres, b: Piastres): Piastres {
  return a < b ? a : b;
}
