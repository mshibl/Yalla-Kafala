/**
 * Starting a donation (YKPAY plan item 7, R4, R7, R8): the form's rules,
 * the message codes the start endpoint answers with, and the attempt limits.
 *
 * Plain functions with no Convex imports, so the Next route
 * (`src/app/api/donate/start/route.ts`), the Convex action
 * (`convex/donations/start.ts`) and unit tests share one copy. The route
 * checks the form first; the action checks it again, since it is the one
 * that saves the row.
 *
 * The donor's English and Arabic messages for each code are in
 * `src/lib/donations/startMessages.ts`.
 */
import { MIN_DONATION_PIASTRES, PIASTRES_PER_POUND } from "./money";

/** Why a start was refused. Each has its own message, in English and Arabic. */
export const DONATION_START_CODES = [
  /** Donations are closed (DONATIONS_OPEN off) and the caller isn't finance. */
  "CLOSED",
  /** Below 5 EGP. */
  "AMOUNT_TOO_SMALL",
  /** Not a whole number of pounds. */
  "AMOUNT_NOT_WHOLE",
  /** Paymob refused the payment, or the amount is too large to send: try a smaller one. */
  "AMOUNT_REFUSED",
  /** Too many attempts from this address or for this email. */
  "TOO_MANY_ATTEMPTS",
  /** Paymob or donations are unavailable, or creating the checkout timed out. */
  "UNAVAILABLE",
  /** A missing or malformed field (name, email, phone, consent, key). */
  "INVALID_FORM",
  /** The same form is still being sent: try again in a moment. */
  "IN_PROGRESS",
  /** This form's donation was already paid. */
  "ALREADY_PAID",
  /** This form's donation was paid, then refunded or cancelled. */
  "ALREADY_RETURNED",
  /** The site's bot check didn't pass (answered by the Next route only). */
  "BOT_CHECK",
  /** A monthly gift asked for by mobile wallet: monthly is by card only. */
  "MONTHLY_CARD_ONLY",
  /** Monthly gifts are switched off (DONATIONS_MONTHLY, the MOTO ID). */
  "MONTHLY_OFF",
] as const;

export type DonationStartCode = (typeof DONATION_START_CODES)[number];

/** The HTTP status the start endpoint answers each code with. */
export const DONATION_START_STATUS: Readonly<
  Record<DonationStartCode, number>
> = {
  CLOSED: 403,
  AMOUNT_TOO_SMALL: 400,
  AMOUNT_NOT_WHOLE: 400,
  AMOUNT_REFUSED: 422,
  TOO_MANY_ATTEMPTS: 429,
  UNAVAILABLE: 503,
  INVALID_FORM: 400,
  IN_PROGRESS: 409,
  ALREADY_PAID: 409,
  ALREADY_RETURNED: 409,
  BOT_CHECK: 403,
  MONTHLY_CARD_ONLY: 400,
  MONTHLY_OFF: 400,
};

/**
 * Why changing a monthly gift's amount or card from the donor page
 * (YKPAY-18) was refused, besides the start codes above. A change starts a
 * new monthly gift that replaces the old one once its first payment is
 * paid.
 */
export const DONATION_CHANGE_CODES = [
  /** The page's session is unknown or expired: open the link again. */
  "SESSION_EXPIRED",
  /** The gift isn't charging (stopping, stopped, or not started yet). */
  "NOT_CHANGEABLE",
  /** Another change of this gift is waiting for payment. */
  "CHANGE_OPEN",
] as const;

export type DonationChangeCode = (typeof DONATION_CHANGE_CODES)[number];

/** The HTTP status the change endpoint answers each change code with. */
export const DONATION_CHANGE_STATUS: Readonly<
  Record<DonationChangeCode, number>
> = {
  SESSION_EXPIRED: 401,
  NOT_CHANGEABLE: 409,
  CHANGE_OPEN: 409,
};

/** How often the donor gives (plan item 12: monthly is by card only). */
export const DONATION_FREQUENCIES = ["once", "monthly"] as const;
export type DonationFrequency = (typeof DONATION_FREQUENCIES)[number];

export function isDonationStartCode(
  value: unknown,
): value is DonationStartCode {
  return (
    typeof value === "string" &&
    (DONATION_START_CODES as readonly string[]).includes(value)
  );
}

/** The smallest donation, in pounds (5 EGP). */
export const MIN_DONATION_POUNDS = Number(
  MIN_DONATION_PIASTRES / PIASTRES_PER_POUND,
);

/**
 * The largest amount we can send at all: Paymob's `amount_cents` must be a
 * safe integer. Not a limit of our own (there is none); above it the donor
 * is told to try a smaller amount.
 */
export const MAX_SENDABLE_POUNDS = Math.floor(
  Number.MAX_SAFE_INTEGER / Number(PIASTRES_PER_POUND),
);

/** How long the hosted checkout stays usable (plan item 9). */
export const CHECKOUT_TTL_MS = 60 * 60 * 1000;

/**
 * A row still "creating" after this long lost its action (a crash): it is
 * closed to new use like a timed-out one. Longer than Paymob's 10-second
 * timeout plus the auth token's login.
 */
export const CHECKOUT_CREATING_STALE_MS = 2 * 60 * 1000;

/** Attempts allowed per window, counted only for new rows (a repeat is free). */
export const DONATION_START_LIMITS = {
  windowMs: 10 * 60 * 1000,
  perIp: 10,
  perEmail: 5,
} as const;

/** The form's one-time key: made by the browser when the form opens. */
const KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
/** Exported so the donate form checks each field the same way before sending. */
export const DONOR_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Digits with an optional leading +, 8 to 15 digits (E.164 length). */
export const DONOR_PHONE_PATTERN = /^\+?\d{8,15}$/;

/** The phone as the endpoint checks it: spaces, brackets and dashes removed. */
export function cleanDonorPhone(raw: string): string {
  return raw.replace(/[\s()-]/g, "");
}

export const DONOR_NAME_MAX = 100;
export const DONOR_EMAIL_MAX = 254;

/** What the endpoint takes. */
export type DonationStartForm = {
  /** Whole pounds, at least 5. */
  amountPounds: number;
  /**
   * `once` (the default when missing) or `monthly`: a monthly gift on the
   * shared 30-day plan, whose renewals repeat this amount (U2, unchecked).
   */
  frequency: DonationFrequency;
  /**
   * The method the donor chose, when the form sends one. A one-time
   * checkout offers card and wallet whatever this says (U8); a monthly gift
   * is card only, so `wallet` with `monthly` is refused (MONTHLY_CARD_ONLY).
   */
  method?: "card" | "wallet";
  name: string;
  /** Lowercased and trimmed. */
  email: string;
  /** Digits, with a leading + kept when given. */
  phone: string;
  language: "en" | "ar";
  /** The donor ticked the consent box. */
  consent: true;
  /** The form's one-time key. */
  key: string;
};

export type DonationAmountCheck =
  | { ok: true; pounds: number }
  | {
      ok: false;
      code: "AMOUNT_NOT_WHOLE" | "AMOUNT_TOO_SMALL" | "AMOUNT_REFUSED";
    };

/**
 * The amount rule: any whole number of pounds from 5 EGP up, no upper limit
 * of our own. A numeric string ("250") is accepted, since forms send text.
 */
export function checkDonationAmount(raw: unknown): DonationAmountCheck {
  let value: number;
  if (typeof raw === "number") {
    value = raw;
  } else if (typeof raw === "string" && /^\s*\d+(\.\d*)?\s*$/.test(raw)) {
    value = Number(raw);
  } else {
    return { ok: false, code: "AMOUNT_NOT_WHOLE" };
  }
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    return { ok: false, code: "AMOUNT_NOT_WHOLE" };
  }
  if (value < MIN_DONATION_POUNDS)
    return { ok: false, code: "AMOUNT_TOO_SMALL" };
  if (value > MAX_SENDABLE_POUNDS) return { ok: false, code: "AMOUNT_REFUSED" };
  return { ok: true, pounds: value };
}

function cleanText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.replace(/\s+/g, " ").trim();
  return value === "" ? undefined : value;
}

export type DonationFormCheck =
  | { ok: true; form: DonationStartForm }
  | { ok: false; code: DonationStartCode };

/**
 * Checks the whole form. The amount is checked first, so its own codes win
 * over INVALID_FORM. Never echoes a value back.
 */
export function checkDonationForm(raw: unknown): DonationFormCheck {
  if (typeof raw !== "object" || raw === null) {
    return { ok: false, code: "INVALID_FORM" };
  }
  const body = raw as Record<string, unknown>;
  const amount = checkDonationAmount(body.amountPounds);
  if (!amount.ok) return amount;

  const name = cleanText(body.name);
  if (!name || name.length > DONOR_NAME_MAX) {
    return { ok: false, code: "INVALID_FORM" };
  }
  const email = cleanText(body.email)?.toLowerCase();
  if (
    !email ||
    email.length > DONOR_EMAIL_MAX ||
    !DONOR_EMAIL_PATTERN.test(email)
  ) {
    return { ok: false, code: "INVALID_FORM" };
  }
  const phone =
    typeof body.phone === "string" ? cleanDonorPhone(body.phone) : undefined;
  if (!phone || !DONOR_PHONE_PATTERN.test(phone)) {
    return { ok: false, code: "INVALID_FORM" };
  }
  const language = body.language;
  if (language !== "en" && language !== "ar") {
    return { ok: false, code: "INVALID_FORM" };
  }
  if (body.consent !== true) return { ok: false, code: "INVALID_FORM" };
  const key = body.key;
  if (typeof key !== "string" || !KEY_PATTERN.test(key)) {
    return { ok: false, code: "INVALID_FORM" };
  }
  const frequency = body.frequency ?? "once";
  if (frequency !== "once" && frequency !== "monthly") {
    return { ok: false, code: "INVALID_FORM" };
  }
  const method = body.method;
  if (method !== undefined && method !== "card" && method !== "wallet") {
    return { ok: false, code: "INVALID_FORM" };
  }
  // Wallets can't renew by themselves (plan item 15, owner 22 Dec 2026).
  if (frequency === "monthly" && method === "wallet") {
    return { ok: false, code: "MONTHLY_CARD_ONLY" };
  }
  return {
    ok: true,
    form: {
      amountPounds: amount.pounds,
      frequency,
      ...(method === undefined ? {} : { method }),
      name,
      email,
      phone,
      language,
      consent: true,
      key,
    },
  };
}

/** First and last name for Paymob's billing data ("NA" stands in for none). */
export function splitDonorName(name: string): {
  firstName: string;
  lastName: string;
} {
  const [first = "", ...rest] = name.trim().split(" ");
  return { firstName: first || "NA", lastName: rest.join(" ") || "NA" };
}

/**
 * What a saved attempt with the same one-time key means for a new request
 * (plan item 7: the same key returns the same checkout; after a timeout that
 * row is closed to new use and a new try makes a new row and reference).
 */
export type CheckoutState = "creating" | "ready" | "closed";

export type KeyedAttempt = {
  checkoutState: CheckoutState;
  donationState: string;
  amountPiastres: bigint;
  donorEmail: string;
  /** The row's donation kind: `one_time` or `monthly_first`. */
  frequency: DonationFrequency;
  createdAt: number;
  expiresAt?: number;
  hasCheckoutUrl: boolean;
};

export type KeyedDecision =
  /** Hand back this row's checkout. */
  | { kind: "reuse" }
  /** Another request with this key is creating the checkout right now. */
  | { kind: "in_progress" }
  /** This key's donation is paid: never charge again. */
  | { kind: "already_paid" }
  /** Paid, then refunded or voided: never charge again, and say so. */
  | { kind: "already_returned" }
  /** Make a new row and reference. */
  | { kind: "new" };

const PAID_STATES = new Set(["paid", "partly_refunded"]);
const RETURNED_STATES = new Set(["refunded", "voided"]);

/** Decide from the newest row with this key. Pure. */
export function decideKeyedAttempt(
  latest: KeyedAttempt | null,
  form: { amountPiastres: bigint; email: string; frequency: DonationFrequency },
  now: number,
): KeyedDecision {
  if (latest === null) return { kind: "new" };
  // A changed form under the same key is a new donation, not a repeat:
  // switching between one-time and monthly too.
  if (
    latest.amountPiastres !== form.amountPiastres ||
    latest.donorEmail !== form.email ||
    latest.frequency !== form.frequency
  ) {
    return { kind: "new" };
  }
  if (PAID_STATES.has(latest.donationState)) return { kind: "already_paid" };
  if (RETURNED_STATES.has(latest.donationState)) {
    return { kind: "already_returned" };
  }
  if (latest.donationState !== "pending") return { kind: "new" };
  if (latest.checkoutState === "creating") {
    return now - latest.createdAt < CHECKOUT_CREATING_STALE_MS
      ? { kind: "in_progress" }
      : { kind: "new" };
  }
  if (
    latest.checkoutState === "ready" &&
    latest.hasCheckoutUrl &&
    (latest.expiresAt === undefined || now < latest.expiresAt)
  ) {
    return { kind: "reuse" };
  }
  return { kind: "new" };
}

/** Whether a fixed-window counter allows one more attempt. Pure. */
export function attemptAllowed(
  counter: { windowStart: number; count: number } | null,
  limit: number,
  now: number,
  windowMs: number = DONATION_START_LIMITS.windowMs,
): { allowed: boolean; windowStart: number; count: number } {
  if (counter === null || now - counter.windowStart >= windowMs) {
    return { allowed: limit >= 1, windowStart: now, count: 1 };
  }
  if (counter.count >= limit) {
    return { allowed: false, ...counter };
  }
  return {
    allowed: true,
    windowStart: counter.windowStart,
    count: counter.count + 1,
  };
}
