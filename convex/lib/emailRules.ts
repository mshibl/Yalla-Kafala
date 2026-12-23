/**
 * The email outbox's pure rules (YKPAY plan item 16): the one-per-event
 * keys, the waits between tries, and how a Resend answer is read. No Convex
 * imports, so it can be unit-tested.
 */

/** Tries in all, then the row is `failed` for staff to see. */
export const EMAIL_MAX_ATTEMPTS = 7;

/**
 * The wait after try n (1-based) fails: 1 min, 5 min, 15 min, 1 h, 3 h,
 * 6 h. The last try lands about 10.5 hours after the first, inside Resend's
 * 24-hour idempotency window, so a retry can't send twice.
 */
export const EMAIL_RETRY_WAITS_MS: readonly number[] = [
  60_000,
  5 * 60_000,
  15 * 60_000,
  60 * 60_000,
  3 * 60 * 60_000,
  6 * 60 * 60_000,
];

/** How long one send may take before it counts as a timeout. */
export const EMAIL_SEND_TIMEOUT_MS = 10_000;

/**
 * How long a claimed row stays `sending`. A sender that died is picked up
 * again after this (the idempotency key keeps that from sending twice).
 */
export const EMAIL_LEASE_MS = 2 * 60_000;

/** How often the sweep looks for rows that are due. */
export const EMAIL_SWEEP_MINUTES = 5;

/** Rows one sweep hands to the sender. */
export const EMAIL_SWEEP_BATCH = 50;

/**
 * The oldest event a donor is still written to about. Rows wait while
 * EMAIL_MODE is missing: when it is set weeks later, old receipts must not
 * all go out at once.
 */
export const EMAIL_MAX_AGE_MS = 7 * 24 * 60 * 60_000;

/** Whether a donor row is too old to send, unless staff asked for it. */
export function emailTooOld(
  row: { to: "donor" | "staff"; eventAt: number; resends?: number },
  now: number,
): boolean {
  return (
    row.to === "donor" && !row.resends && now - row.eventAt > EMAIL_MAX_AGE_MS
  );
}

/** The wait after a failed try, or undefined when it was the last. */
export function emailRetryWait(attempts: number): number | undefined {
  if (attempts >= EMAIL_MAX_ATTEMPTS) return undefined;
  const index = Math.min(Math.max(attempts, 1), EMAIL_RETRY_WAITS_MS.length);
  return EMAIL_RETRY_WAITS_MS[index - 1];
}

/** The outbox key for a donation's payment: one email, ever. */
export function paidEmailKey(donationId: string): string {
  return `paid:${donationId}`;
}

/** The outbox key for a refund: one email per refunded total. */
export function refundEmailKey(
  donationId: string,
  refundedPiastres: bigint,
): string {
  return `refund:${donationId}:${refundedPiastres.toString()}`;
}

/** The outbox key for a voided payment. */
export function voidEmailKey(donationId: string): string {
  return `void:${donationId}`;
}

/**
 * The outbox key for a failed renewal: one email per failure period (plan
 * item 14). A period runs from the gift's last successful payment until
 * the next one, so Paymob's retries in between share the key, and a
 * failure after a later success gets a new one.
 */
export function renewalFailedEmailKey(
  monthlyGiftId: string,
  lastPaidAt: number | undefined,
): string {
  return `renewal_failed:${monthlyGiftId}:${lastPaidAt ?? "never"}`;
}

/**
 * The outbox key for a stopped monthly gift (plan item 13): one email per
 * gift, ever, however many times its stop is confirmed.
 */
export function stoppedEmailKey(monthlyGiftId: string): string {
  return `stopped:${monthlyGiftId}`;
}

/** The outbox key for a staff alert. */
export function staffAlertEmailKey(alertId: string): string {
  return `staff_alert:${alertId}`;
}

/**
 * Resend's idempotency key for an outbox row: the same on every try. Each
 * time staff send a failed row again it changes, or Resend could answer
 * with the old result instead of sending.
 */
export function resendIdempotencyKey(outboxId: string, resends = 0): string {
  const key = `ykpay-outbox/${outboxId}`;
  return resends > 0 ? `${key}/${resends}` : key;
}

export type SendResult =
  | { ok: true; id: string }
  | { ok: false; code: string; retry: boolean };

/**
 * Reads Resend's answer. `errorName` is the `name` field of its error body
 * (nothing else of the body is kept). Too many requests, a server error and
 * a concurrent request with the same key are retried; anything else (a bad
 * key, a refused address, the same key with a different mail) fails now.
 */
export function readResendAnswer(
  status: number,
  id: string | undefined,
  errorName: string | undefined,
): SendResult {
  if (status >= 200 && status < 300) {
    return id ? { ok: true, id } : { ok: false, code: "no_id", retry: true };
  }
  const code = `http_${status}${errorName ? `:${errorName.slice(0, 40)}` : ""}`;
  if (status === 429 || status >= 500) return { ok: false, code, retry: true };
  if (status === 409 && errorName === "concurrent_idempotent_requests") {
    return { ok: false, code, retry: true };
  }
  return { ok: false, code, retry: false };
}
