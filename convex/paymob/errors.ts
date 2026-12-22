import { v } from "convex/values";

// What a Paymob call can fail with (YKPAY plan item 6, R6). An error carries
// a code only: never a key, a token, a callback body, a donor detail or
// Paymob's response text. Ported from Vergelo's convex/paymob/errors.ts.

export const PAYMOB_ERROR_CODES = [
  // A timeout, a network failure, 429 or 5xx: may pass later. For the call
  // that starts a payment, the outcome is unknown: look it up, never resend.
  "TEMPORARY",
  // Paymob refused the call (another 4xx).
  "REJECTED",
  // 404: no such transaction, or nothing found for our reference.
  "NOT_FOUND",
  // 401 or 403 even with a fresh token: a wrong API or secret key.
  "UNAUTHORIZED",
  // A 2xx whose body isn't what the docs show.
  "BAD_RESPONSE",
  // An ID or reference that isn't the expected shape never goes to Paymob.
  "BAD_ID",
  // A plan, subscription or transaction that doesn't carry this mode's
  // integration ID, or a plan or subscription we didn't create: never acted
  // on (R7). The API key is shared by test and live, so Paymob can't refuse
  // it for us.
  "NOT_OURS",
] as const;

export type PaymobErrorCode = (typeof PAYMOB_ERROR_CODES)[number];

export const paymobErrorCodeValidator = v.union(
  ...PAYMOB_ERROR_CODES.map((code) => v.literal(code)),
);

export class PaymobError extends Error {
  constructor(readonly code: PaymobErrorCode) {
    super(`PAYMOB_${code}`);
    this.name = "PaymobError";
  }

  /** Whether a read may be tried again. Never a reason to resend a POST. */
  get retryable(): boolean {
    return this.code === "TEMPORARY";
  }
}

/** The code for a non-2xx HTTP status. */
export function paymobErrorForStatus(status: number): PaymobErrorCode {
  if (status === 429 || status >= 500) return "TEMPORARY";
  if (status === 404) return "NOT_FOUND";
  if (status === 401 || status === 403) return "UNAUTHORIZED";
  return "REJECTED";
}

/**
 * Real mode was asked for but the settings can't start it (a missing value,
 * or test and live keys mixed). A deployment mistake, not an answer from
 * Paymob. The message names the problem, never a value.
 */
export class PaymobUnavailableError extends Error {
  constructor(readonly reason: string) {
    super(`PAYMOB_UNAVAILABLE: ${reason}`);
    this.name = "PaymobUnavailableError";
  }
}
