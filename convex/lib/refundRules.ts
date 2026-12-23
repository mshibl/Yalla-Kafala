import type { Piastres } from "./money";

// Refund bookkeeping rules (YKPAY plan item 18, R2, R4). Pure functions,
// no database: convex/finance/refunds.ts and convex/donations/refundLedger.ts
// call them inside mutations.
//
// A `refunds` row is a claim, not money: only applyTransaction marks a
// donation refunded, from Paymob's own refunded total (R2). The rows exist
// so that
// - an admin refund reserves its amount BEFORE the POST to Paymob: two
//   refunds started together are two mutations on the same rows, so Convex
//   runs them one after the other and the second sees the first's claim;
// - an uncertain refund (the answer was lost) is settled by reading the
//   refunded total back, never by sending it again (R4);
// - a refund made in Paymob's dashboard shows up as a `paymob_dashboard`
//   row once Paymob's total grows by more than our own claims explain.

export type RefundState = "claimed" | "uncertain" | "succeeded" | "failed";

/** What the rules need of one refunds row. */
export type RefundRuleRow = {
  amountPiastres: Piastres;
  state: RefundState;
  createdAt: number;
  /** Paymob's refunded total read just before this claim's POST. */
  refundedBeforePiastres?: Piastres;
  /** Why it failed; REFUND_NOT_SEEN is the one that may still show up. */
  error?: string;
};

/** The `error` of a claim given up on because Paymob never showed it. */
export const REFUND_NOT_SEEN = "NOT_SEEN";

/** Longest reason staff may write. */
export const MAX_REFUND_REASON = 500;

/** Why a refund request is refused, as a ConvexError code. */
export type RefundRequestError =
  | "REASON_REQUIRED"
  | "REASON_TOO_LONG"
  | "AMOUNT_NOT_POSITIVE"
  | "AMOUNT_NOT_CONFIRMED"
  | "AMOUNT_TOO_LARGE"
  | "NOT_REFUNDABLE"
  | "NO_TRANSACTION"
  | "WRONG_MODE"
  | "UNAVAILABLE"
  | "NOT_FOUND";

/** The reason, trimmed; throws REASON_REQUIRED or REASON_TOO_LONG. */
export function checkRefundReason(reason: string): string {
  const trimmed = reason.trim();
  if (trimmed.length === 0) throw new Error("REASON_REQUIRED");
  if (trimmed.length > MAX_REFUND_REASON) throw new Error("REASON_TOO_LONG");
  return trimmed;
}

function sum(rows: readonly RefundRuleRow[], states: RefundState[]): Piastres {
  return rows
    .filter((row) => states.includes(row.state))
    .reduce((total, row) => total + row.amountPiastres, 0n);
}

/**
 * How much may still be refunded: the amount paid, less what Paymob already
 * shows refunded or our succeeded claims (whichever is larger: Paymob may
 * be a moment behind a refund it took), less every claim still open
 * (`claimed` or `uncertain`, whose money may have moved).
 */
export function refundableLeft(
  paidPiastres: Piastres,
  refundedPiastres: Piastres,
  rows: readonly RefundRuleRow[],
): Piastres {
  const done = sum(rows, ["succeeded"]);
  const settled = done > refundedPiastres ? done : refundedPiastres;
  const left = paidPiastres - settled - sum(rows, ["claimed", "uncertain"]);
  return left > 0n ? left : 0n;
}

/** A request's amount checked against what is left; throws a code. */
export function checkRefundAmount(
  amountPiastres: Piastres,
  confirmPiastres: Piastres,
  left: Piastres,
): void {
  if (amountPiastres <= 0n) throw new Error("AMOUNT_NOT_POSITIVE");
  // Staff type the amount twice: a slip of the finger moves no money.
  if (amountPiastres !== confirmPiastres) {
    throw new Error("AMOUNT_NOT_CONFIRMED");
  }
  if (amountPiastres > left) throw new Error("AMOUNT_TOO_LARGE");
}

/** What Paymob's refunded total says about our claims. */
export type RefundSettlement<Row> = {
  /** Uncertain claims Paymob's total now covers: mark them succeeded. */
  succeeded: Row[];
  /**
   * A claim we had given up on (REFUND_NOT_SEEN) whose exact amount Paymob
   * now shows: that refund went through after all.
   */
  late: Row | null;
  /**
   * Money Paymob shows refunded that no claim of ours explains, with no
   * claim left open: a refund made in Paymob's dashboard. Zero for none.
   */
  dashboardPiastres: Piastres;
};

/**
 * Matches Paymob's refunded total against our claims. Each uncertain claim
 * (oldest first) that fits in what the succeeded claims don't explain is
 * covered. A `claimed` one is left to its sender, who gets Paymob's own
 * answer: covering it by total could credit it with another refund's
 * money. Whatever is left over, once no claim is open (until then it may be
 * that claim's money), is a claim we gave up on when the amount is exactly
 * its own, else a dashboard refund.
 *
 * A claim whose POST was preceded by a read of the total is only covered by
 * money that appeared after that read: an earlier dashboard refund we
 * hadn't heard of can't pass for it.
 */
export function settleByTotal<Row extends RefundRuleRow>(
  totalRefundedPiastres: Piastres,
  rows: readonly Row[],
): RefundSettlement<Row> {
  let unexplained = totalRefundedPiastres - sum(rows, ["succeeded"]);
  const uncertain = rows
    .filter((row) => row.state === "uncertain")
    .sort((a, b) => a.createdAt - b.createdAt);
  const appearedSince = (row: Row) =>
    totalRefundedPiastres - (row.refundedBeforePiastres ?? 0n) >=
    row.amountPiastres;
  const succeeded: Row[] = [];
  for (const row of uncertain) {
    if (row.amountPiastres <= unexplained && appearedSince(row)) {
      succeeded.push(row);
      unexplained -= row.amountPiastres;
    }
  }
  const stillOpen =
    uncertain.length > succeeded.length ||
    rows.some((row) => row.state === "claimed");
  if (stillOpen || unexplained <= 0n) {
    return { succeeded, late: null, dashboardPiastres: 0n };
  }
  const late =
    rows.find(
      (row) =>
        row.state === "failed" &&
        row.error === REFUND_NOT_SEEN &&
        row.amountPiastres === unexplained &&
        appearedSince(row),
    ) ?? null;
  return { succeeded, late, dashboardPiastres: late ? 0n : unexplained };
}

/** Waits between the lookups that settle an uncertain refund. */
export const REFUND_CHECK_WAITS_MS: readonly number[] = [
  60 * 1000,
  5 * 60 * 1000,
  15 * 60 * 1000,
  60 * 60 * 1000,
  3 * 60 * 60 * 1000,
];

/** The wait once REFUND_CHECK_WAITS_MS is used up (reads still failing). */
export const REFUND_CHECK_LATER_MS = 6 * 60 * 60 * 1000;

/**
 * After how many lookups that READ Paymob and saw no refund an uncertain
 * refund is marked failed (Paymob had hours to show it). Lookups that
 * couldn't read Paymob don't count: those keep it uncertain and alert.
 */
export const REFUND_NOT_SEEN_AFTER_READS = REFUND_CHECK_WAITS_MS.length;

/** The wait before lookup number `attempt` (0 is the first). */
export function refundCheckWait(attempt: number): number {
  return REFUND_CHECK_WAITS_MS[attempt] ?? REFUND_CHECK_LATER_MS;
}

/** How many lookups that couldn't read Paymob raise the alert. */
export const REFUND_ALERT_AFTER_FAILED_READS = 3;

/**
 * How long a claim may stay `claimed` (the action that sends it never
 * recorded an answer, e.g. it crashed) before it is treated as uncertain:
 * we can't know whether the POST went out, so it is looked up, never sent.
 */
export const REFUND_CLAIM_STALE_MS = 10 * 60 * 1000;
