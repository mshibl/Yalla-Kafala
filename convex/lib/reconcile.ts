/**
 * Expiry and read-back rules (YKPAY plan item 9). Paymob calls back only on
 * success or decline, so an abandoned checkout is silent and so is a lost
 * callback. The jobs in convex/paymob/reconcile.ts use these pure rules:
 *
 * - every QUARTER HOUR, each pending donation whose checkout expired (one
 *   hour, CHECKOUT_TTL_MS) is looked up with Paymob; only a lookup that
 *   succeeded and found no usable payment lets it be marked `expired`;
 * - 24 hours after an expiry it is looked up again (a late success);
 * - DAILY, recent rows (failed and expired ones from the last 48 hours
 *   included) and open refunds are read back and applied through
 *   applyTransaction.
 *
 * Plain functions with no Convex imports, so they can be unit-tested.
 */
import type { DonationState } from "./donationRules";

/** How often the expiry job runs (crons.ts). */
export const EXPIRY_JOB_MINUTES = 15;

/** Donations one batch looks at; each batch is one action. */
export const RECONCILE_BATCH_SIZE = 20;

/** Batches one run of a job may chain before it waits for the next run. */
export const RECONCILE_MAX_BATCHES = 25;

/** A pending donation is looked up again at most this often. */
export const LOOKUP_GAP_MS = 50 * 60 * 1000;

/** After this many failed lookups in a row, staff are alerted (once). */
export const LOOKUP_ALERT_AFTER_FAILURES = 6;

/** The second look after an expiry, for a late success. */
export const LATE_LOOKUP_AFTER_MS = 24 * 60 * 60 * 1000;

/** How far back the daily job re-reads donations. */
export const DAILY_REREAD_WINDOW_MS = 48 * 60 * 60 * 1000;

/** How far back the weekly job re-reads paid donations. */
export const WEEKLY_REREAD_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** At most this many pending rows are scanned in one query. */
export const PENDING_SCAN_LIMIT = 500;

/** The fields of a pending donation the due check reads. */
export type LookupRow = {
  state: DonationState;
  createdAt: number;
  expiresAt?: number;
  lookedUpAt?: number;
};

/** When a donation's checkout stops being usable. */
export function checkoutExpiresAt(row: LookupRow, ttlMs: number): number {
  return row.expiresAt ?? row.createdAt + ttlMs;
}

/**
 * True when a pending donation should be looked up now: its checkout has
 * expired and it wasn't looked up in the last LOOKUP_GAP_MS.
 */
export function isDueForLookup(
  row: LookupRow,
  now: number,
  ttlMs: number,
): boolean {
  if (row.state !== "pending") return false;
  if (now < checkoutExpiresAt(row, ttlMs)) return false;
  return row.lookedUpAt === undefined || now - row.lookedUpAt >= LOOKUP_GAP_MS;
}

/** What a lookup found, reduced to what the decision needs. */
export type LookupFound = { success: boolean; pending: boolean } | null;

/**
 * What to do with a pending donation after a lookup that SUCCEEDED (a
 * failed lookup never reaches here, so it never expires anything):
 *
 * - `expire`: Paymob has no transaction for it: the checkout was abandoned.
 * - `apply`: a settled transaction: hand it to applyTransaction. A decline
 *   makes the donation `failed`; a success makes it `paid` (or flags it).
 * - `wait`: Paymob's transaction is still in progress: look again later.
 */
export type LookupDecision = "expire" | "apply" | "wait";

export function decideAfterLookup(found: LookupFound): LookupDecision {
  if (found === null) return "expire";
  if (found.pending) return "wait";
  return "apply";
}

/**
 * How the daily job reads one donation back:
 *
 * - `transaction`: read its own paid transaction by ID (refunds and voids
 *   show in its totals, so a refund made in Paymob's dashboard is found);
 * - `lookup`: look up the last transaction for our reference, then Paymob's
 *   order ID (a failed or expired one may have been paid later, R2);
 * - `skip`: nothing to read (still pending: the expiry job has it; refunded
 *   in full or voided: final).
 */
export type RereadHow = "transaction" | "lookup" | "skip";

export function rereadHow(row: {
  state: DonationState;
  paymobTransactionId?: string;
}): RereadHow {
  switch (row.state) {
    case "paid":
    case "partly_refunded":
      return row.paymobTransactionId ? "transaction" : "lookup";
    case "failed":
    case "expired":
      return "lookup";
    case "pending":
    case "refunded":
    case "voided":
      return "skip";
  }
}
