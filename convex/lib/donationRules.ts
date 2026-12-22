/**
 * What may change into what, for a donation (YKPAY plan item 5, R2, R3, R7).
 *
 * `decideDonation(row, fact, now)` takes the current row, one fact read back
 * from Paymob (or our own expiry or refund bookkeeping) and the time, and
 * returns one of:
 *
 * - `change`: write `patch` (the state moves from `from` to `to`, or stays
 *   for an `update`, e.g. a second partial refund);
 * - `same`: a repeat or a fact that changes nothing; write nothing;
 * - `refuse`: the fact must not be applied; the caller records the reason,
 *   and alerts staff when `alert` is true (a second charge, a wrong amount).
 *
 * Plain functions with no Convex imports, so they can be unit-tested without
 * a database. Only `applyTransaction` (plan item 8) acts on these decisions.
 *
 * Allowed state changes (everything else is refused):
 *
 * | From              | To                                     |
 * | ----------------- | -------------------------------------- |
 * | `pending`         | `paid`, `failed`, `expired`            |
 * | `failed`          | `paid` (a later success wins, R2)      |
 * | `expired`         | `paid` (a late success wins, R2)       |
 * | `paid`            | `partly_refunded`, `refunded`, `voided` |
 * | `partly_refunded` | `refunded` (and more partial refunds)  |
 * | `refunded`        | none                                   |
 * | `voided`          | none                                   |
 *
 * A decline never replaces a success.
 */
import type { PaymobMode } from "../donations/settings";
import { DONATION_CURRENCY, type Piastres } from "./money";

export const DONATION_STATES = [
  "pending",
  "paid",
  "failed",
  "expired",
  "partly_refunded",
  "refunded",
  "voided",
] as const;
export type DonationState = (typeof DONATION_STATES)[number];

export const DONATION_KINDS = [
  "one_time",
  "monthly_first",
  "monthly_renewal",
] as const;
export type DonationKind = (typeof DONATION_KINDS)[number];

export const DONATION_METHODS = ["card", "wallet"] as const;
export type DonationMethod = (typeof DONATION_METHODS)[number];

/** Every allowed state change. A state missing from a list is refused. */
export const DONATION_TRANSITIONS: Readonly<
  Record<DonationState, readonly DonationState[]>
> = {
  pending: ["paid", "failed", "expired"],
  failed: ["paid"],
  expired: ["paid"],
  paid: ["partly_refunded", "refunded", "voided"],
  partly_refunded: ["refunded"],
  refunded: [],
  voided: [],
};

/** True when a donation may move from `from` to `to`. */
export function canDonationMove(
  from: DonationState,
  to: DonationState,
): boolean {
  return DONATION_TRANSITIONS[from].includes(to);
}

/** States where money was received (and may since have been returned). */
export const DONATION_PAID_STATES: readonly DonationState[] = [
  "paid",
  "partly_refunded",
  "refunded",
  "voided",
];

/** The fields of a donation row the rules read. */
export type DonationRuleRow = {
  state: DonationState;
  amountPiastres: Piastres;
  currency: string;
  mode: PaymobMode;
  paymobTransactionId?: string;
  refundedPiastres: Piastres;
  /** When the checkout stops being usable; expiry is refused before it. */
  expiresAt?: number;
};

/** One fact about a donation, read back from Paymob or decided by us. */
export type DonationFact =
  /** Paymob's read-back says this transaction succeeded. */
  | {
      type: "paid";
      transactionId: string;
      amountPiastres: Piastres;
      currency: string;
      mode: PaymobMode;
    }
  /** Paymob's read-back says this transaction was declined. */
  | { type: "declined"; transactionId: string; mode: PaymobMode }
  /** Our expiry job: the checkout was abandoned (plan item 9). */
  | { type: "expired" }
  /**
   * The total refunded on this payment, as read back from Paymob (never a
   * delta, so a repeat or an uncertain refund can't count twice, R4).
   */
  | { type: "refunded"; totalRefundedPiastres: Piastres }
  /** Paymob's read-back says the payment was voided (same-day cancel). */
  | { type: "voided" };

export type DonationPatch = {
  state?: DonationState;
  paymobTransactionId?: string;
  refundedPiastres?: Piastres;
  paidAt?: number;
  failedAt?: number;
  expiredAt?: number;
  refundedAt?: number;
  voidedAt?: number;
  updatedAt: number;
};

export type DonationRefusal =
  /** The fact's mode differs from the row's (R7). Alert. */
  | "mode_mismatch"
  /** Paid amount or currency differs from what we asked for (R3). Alert. */
  | "amount_mismatch"
  /** A different transaction succeeded for an already paid donation. Alert. */
  | "paid_twice"
  /** A decline arrived for a donation already paid (R2). */
  | "decline_after_success"
  /** A decline arrived after we expired the donation. */
  | "decline_after_expiry"
  /** Expiry asked for before the checkout's expiry time. */
  | "not_due"
  /** Expiry asked for a donation that is no longer pending. */
  | "not_pending"
  /** A refund or void for a donation that was never paid. */
  | "not_paid"
  /** A refund total of zero or below. */
  | "refund_not_positive"
  /** A refund total above the amount paid. Alert. */
  | "refund_exceeds_payment"
  /** A refund total lower than one already recorded. Alert. */
  | "refund_went_down"
  /** A void after money was already refunded, or after a refund state. */
  | "cannot_void";

export type DonationDecision =
  | {
      kind: "change";
      from: DonationState;
      to: DonationState;
      patch: DonationPatch;
    }
  | { kind: "same"; reason: "repeat" }
  | { kind: "refuse"; reason: DonationRefusal; alert: boolean };

const ALERTING: ReadonlySet<DonationRefusal> = new Set<DonationRefusal>([
  "mode_mismatch",
  "amount_mismatch",
  "paid_twice",
  "refund_exceeds_payment",
  "refund_went_down",
]);

function refuse(reason: DonationRefusal): DonationDecision {
  return { kind: "refuse", reason, alert: ALERTING.has(reason) };
}

const SAME: DonationDecision = { kind: "same", reason: "repeat" };

function move(
  from: DonationState,
  to: DonationState,
  patch: Omit<DonationPatch, "state">,
): DonationDecision {
  // A state staying put is an update (e.g. another partial refund).
  if (from !== to && !canDonationMove(from, to)) {
    throw new Error(`Donation rules bug: ${from} -> ${to} is not allowed`);
  }
  return { kind: "change", from, to, patch: { ...patch, state: to } };
}

function isPaidState(state: DonationState): boolean {
  return DONATION_PAID_STATES.includes(state);
}

/** Decide what one fact does to a donation. Never throws on a bad fact. */
export function decideDonation(
  row: DonationRuleRow,
  fact: DonationFact,
  now: number,
): DonationDecision {
  const from = row.state;
  switch (fact.type) {
    case "paid": {
      if (fact.mode !== row.mode) return refuse("mode_mismatch");
      if (isPaidState(from)) {
        return fact.transactionId === row.paymobTransactionId
          ? SAME
          : refuse("paid_twice");
      }
      if (
        fact.amountPiastres !== row.amountPiastres ||
        fact.currency !== row.currency ||
        fact.currency !== DONATION_CURRENCY
      ) {
        return refuse("amount_mismatch");
      }
      // pending, failed or expired: a success replaces them (R2).
      return move(from, "paid", {
        paymobTransactionId: fact.transactionId,
        paidAt: now,
        updatedAt: now,
      });
    }

    case "declined": {
      if (fact.mode !== row.mode) return refuse("mode_mismatch");
      if (isPaidState(from)) return refuse("decline_after_success");
      if (from === "failed") return SAME;
      if (from === "expired") return refuse("decline_after_expiry");
      return move(from, "failed", {
        paymobTransactionId: fact.transactionId,
        failedAt: now,
        updatedAt: now,
      });
    }

    case "expired": {
      if (from === "expired") return SAME;
      if (from !== "pending") return refuse("not_pending");
      if (row.expiresAt !== undefined && now < row.expiresAt) {
        return refuse("not_due");
      }
      return move(from, "expired", { expiredAt: now, updatedAt: now });
    }

    case "refunded": {
      const total = fact.totalRefundedPiastres;
      if (!isPaidState(from) || from === "voided") return refuse("not_paid");
      if (total <= 0n) return refuse("refund_not_positive");
      if (total > row.amountPiastres) return refuse("refund_exceeds_payment");
      if (total < row.refundedPiastres) return refuse("refund_went_down");
      if (total === row.refundedPiastres && from !== "paid") return SAME;
      const to: DonationState =
        total === row.amountPiastres ? "refunded" : "partly_refunded";
      return move(from, to, {
        refundedPiastres: total,
        refundedAt: now,
        updatedAt: now,
      });
    }

    case "voided": {
      if (from === "voided") return SAME;
      if (from !== "paid") {
        return isPaidState(from) ? refuse("cannot_void") : refuse("not_paid");
      }
      if (row.refundedPiastres > 0n) return refuse("cannot_void");
      return move(from, "voided", { voidedAt: now, updatedAt: now });
    }
  }
}
