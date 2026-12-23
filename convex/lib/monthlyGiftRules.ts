/**
 * What may change into what, for a monthly gift (YKPAY plan item 5, R2, R5,
 * R7). Same shape as `donationRules.ts`: `decideMonthlyGift(row, fact, now)`
 * returns `change` (write `patch`), `same` (write nothing) or `refuse`
 * (record the reason; alert staff when `alert` is true).
 *
 * Plain functions with no Convex imports, so they can be unit-tested.
 *
 * Allowed state changes (everything else is refused):
 *
 * | From             | To                                                |
 * | ---------------- | ------------------------------------------------- |
 * | `pending`        | `active` (first payment, or any renewal, is paid) |
 * | `pending`        | `ended` (abandoned: never paid, no subscription)  |
 * | `active`         | `payment_failed` (renewal declined, or suspended  |
 * |                  | on Paymob), `stopping`                            |
 * | `payment_failed` | `active` (a later success wins), `stopping`       |
 * | `stopping`       | `ended` (Paymob confirmed the cancel, R5)         |
 * | `ended`          | none                                              |
 *
 * `pending` → `ended` is not drawn in the plan's chain; it is the only way
 * out for a gift whose first payment never completed, and it is refused
 * once a Paymob subscription is linked (that gift must be stopped through
 * Paymob instead).
 */
import type { PaymobMode } from "../donations/settings";

export const MONTHLY_GIFT_STATES = [
  "pending",
  "active",
  "payment_failed",
  "stopping",
  "ended",
] as const;
export type MonthlyGiftState = (typeof MONTHLY_GIFT_STATES)[number];

/** Who or what asked for a stop. */
export const MONTHLY_GIFT_STOP_REASONS = [
  /** The donor, from the donor page. */
  "donor",
  /** Staff, from the admin. */
  "staff",
  /** A new gift replaced this one (changed amount or card) and was paid. */
  "replaced",
  /**
   * Paymob cancelled it (its dashboard, or a lost "canceled" callback found
   * by the daily check). A suspension is not a stop: see
   * `subscription_suspended`.
   */
  "paymob",
] as const;
export type MonthlyGiftStopReason = (typeof MONTHLY_GIFT_STOP_REASONS)[number];

/** Every allowed state change. A state missing from a list is refused. */
export const MONTHLY_GIFT_TRANSITIONS: Readonly<
  Record<MonthlyGiftState, readonly MonthlyGiftState[]>
> = {
  pending: ["active", "ended"],
  active: ["payment_failed", "stopping"],
  payment_failed: ["active", "stopping"],
  stopping: ["ended"],
  ended: [],
};

/** True when a monthly gift may move from `from` to `to`. */
export function canMonthlyGiftMove(
  from: MonthlyGiftState,
  to: MonthlyGiftState,
): boolean {
  return MONTHLY_GIFT_TRANSITIONS[from].includes(to);
}

/** The fields of a monthly gift row the rules read. */
export type MonthlyGiftRuleRow = {
  state: MonthlyGiftState;
  mode: PaymobMode;
  paymobSubscriptionId?: string;
  /** Paymob time of the newest successful payment applied. */
  lastPaidAt?: number;
  /** Paymob time of the newest failed renewal applied. */
  lastFailedAt?: number;
};

/** One fact about a monthly gift. Times are Paymob's transaction times. */
export type MonthlyGiftFact =
  /** The gift's first payment succeeded (its donation became `paid`). */
  | {
      type: "first_payment_paid";
      paidAt: number;
      cardLastFour?: string;
      nextChargeAt?: number;
    }
  /** A renewal succeeded. */
  | { type: "renewal_paid"; paidAt: number; nextChargeAt?: number }
  /** A renewal was declined. */
  | { type: "renewal_failed"; failedAt: number }
  /**
   * Paymob shows the subscription suspended while the gift is live (the
   * daily check, plan item 14). It charges nothing while suspended, so the
   * gift is `payment_failed` until a later payment restores it. Paymob can
   * resume a suspended subscription, so it is not a stop.
   */
  | { type: "subscription_suspended"; at: number }
  /** A Paymob subscription was found for this gift (plan item 12). */
  | { type: "subscription_linked"; subscriptionId: string; mode: PaymobMode }
  /** Someone asked to stop the gift; Paymob has not confirmed yet. */
  | { type: "stop_requested"; reason: MonthlyGiftStopReason }
  /** Paymob confirmed the subscription is cancelled (R5). */
  | { type: "cancel_confirmed" }
  /** The first payment never completed (failed or expired, no subscription). */
  | { type: "abandoned" };

export type MonthlyGiftPatch = {
  state?: MonthlyGiftState;
  paymobSubscriptionId?: string;
  cardLastFour?: string;
  nextChargeAt?: number;
  lastPaidAt?: number;
  lastFailedAt?: number;
  stopRequestedAt?: number;
  stopReason?: MonthlyGiftStopReason;
  endedAt?: number;
  updatedAt: number;
};

export type MonthlyGiftRefusal =
  /** The subscription's mode differs from the gift's (R7). Alert. */
  | "mode_mismatch"
  /** A charge was taken after a stop was asked for (R5). Alert, offer refund. */
  | "charge_after_stop"
  /** A charge was taken on an ended gift (R5). Alert, offer refund. */
  | "charge_after_end"
  /** A renewal failed before the gift ever started. */
  | "not_started"
  /**
   * A subscription appeared for a gift already ended (R5): the caller
   * cancels it at once. Alert. (One that appears for a gift still
   * `stopping` is linked, and the caller cancels it at once: the donor
   * asked to stop before Paymob's subscription came, which is no fault.)
   */
  | "subscription_for_stopped_gift"
  /** A different subscription is already linked to this gift. Alert. */
  | "already_linked"
  /** A stop or abandon on a pending gift that already has a subscription. */
  | "has_subscription"
  /** A cancel confirmation for a gift nobody asked to stop. Alert. */
  | "stop_not_requested"
  /** Abandon asked for a gift that is no longer pending. */
  | "not_pending";

export type MonthlyGiftDecision =
  | {
      kind: "change";
      from: MonthlyGiftState;
      to: MonthlyGiftState;
      patch: MonthlyGiftPatch;
    }
  | { kind: "same"; reason: "repeat" | "older_than_last_success" | "not_live" }
  | { kind: "refuse"; reason: MonthlyGiftRefusal; alert: boolean };

const ALERTING: ReadonlySet<MonthlyGiftRefusal> = new Set<MonthlyGiftRefusal>([
  "mode_mismatch",
  "charge_after_stop",
  "charge_after_end",
  "subscription_for_stopped_gift",
  "already_linked",
  "stop_not_requested",
]);

function refuse(reason: MonthlyGiftRefusal): MonthlyGiftDecision {
  return { kind: "refuse", reason, alert: ALERTING.has(reason) };
}

function same(
  reason: "repeat" | "older_than_last_success" | "not_live" = "repeat",
): MonthlyGiftDecision {
  return { kind: "same", reason };
}

function move(
  from: MonthlyGiftState,
  to: MonthlyGiftState,
  patch: Omit<MonthlyGiftPatch, "state">,
): MonthlyGiftDecision {
  // A state staying put is an update (e.g. a renewal on an active gift).
  if (from !== to && !canMonthlyGiftMove(from, to)) {
    throw new Error(`Monthly gift rules bug: ${from} -> ${to} is not allowed`);
  }
  return { kind: "change", from, to, patch: { ...patch, state: to } };
}

function later(a: number | undefined, b: number): number {
  return a === undefined || b > a ? b : a;
}

/** A payment succeeded: the shared rule for first payments and renewals. */
function decidePaid(
  row: MonthlyGiftRuleRow,
  paidAt: number,
  extra: Pick<MonthlyGiftPatch, "cardLastFour" | "nextChargeAt">,
  now: number,
): MonthlyGiftDecision {
  const from = row.state;
  if (from === "stopping") return refuse("charge_after_stop");
  if (from === "ended") return refuse("charge_after_end");
  const isNewer = row.lastPaidAt === undefined || paidAt > row.lastPaidAt;
  const patch: Omit<MonthlyGiftPatch, "state"> = {
    lastPaidAt: later(row.lastPaidAt, paidAt),
    updatedAt: now,
  };
  if (extra.cardLastFour !== undefined) patch.cardLastFour = extra.cardLastFour;
  if (isNewer && extra.nextChargeAt !== undefined) {
    patch.nextChargeAt = extra.nextChargeAt;
  }
  if (from === "pending") return move(from, "active", patch);
  if (from === "payment_failed") {
    // A success newer than the failure restores the gift (R2); an older
    // success that arrived late leaves it failed.
    const winsOverFailure =
      row.lastFailedAt === undefined || paidAt > row.lastFailedAt;
    return move(from, winsOverFailure ? "active" : "payment_failed", patch);
  }
  // active
  return isNewer ? move(from, "active", patch) : same("repeat");
}

/** Decide what one fact does to a monthly gift. Never throws on a bad fact. */
export function decideMonthlyGift(
  row: MonthlyGiftRuleRow,
  fact: MonthlyGiftFact,
  now: number,
): MonthlyGiftDecision {
  const from = row.state;
  switch (fact.type) {
    case "first_payment_paid": {
      // A repeat of the first payment once the gift is live changes nothing.
      if (from === "active" || from === "payment_failed") return same();
      return decidePaid(
        row,
        fact.paidAt,
        { cardLastFour: fact.cardLastFour, nextChargeAt: fact.nextChargeAt },
        now,
      );
    }

    case "renewal_paid":
      return decidePaid(
        row,
        fact.paidAt,
        { nextChargeAt: fact.nextChargeAt },
        now,
      );

    case "renewal_failed": {
      if (from === "pending") return refuse("not_started");
      if (from === "stopping" || from === "ended") return same("not_live");
      // A decline never replaces a newer success (R2).
      if (row.lastPaidAt !== undefined && fact.failedAt <= row.lastPaidAt) {
        return same("older_than_last_success");
      }
      if (row.lastFailedAt !== undefined && fact.failedAt <= row.lastFailedAt) {
        return same();
      }
      return move(from, "payment_failed", {
        lastFailedAt: fact.failedAt,
        updatedAt: now,
      });
    }

    case "subscription_suspended": {
      // Only a live, charging gift changes; a repeat finds it failed.
      if (from !== "active")
        return same(from === "payment_failed" ? "repeat" : "not_live");
      // A payment newer than the suspension already shows it charging.
      if (row.lastPaidAt !== undefined && fact.at <= row.lastPaidAt) {
        return same("older_than_last_success");
      }
      return move(from, "payment_failed", {
        lastFailedAt: later(row.lastFailedAt, fact.at),
        updatedAt: now,
      });
    }

    case "subscription_linked": {
      if (fact.mode !== row.mode) return refuse("mode_mismatch");
      if (row.paymobSubscriptionId !== undefined) {
        return row.paymobSubscriptionId === fact.subscriptionId
          ? same()
          : refuse("already_linked");
      }
      if (from === "ended") return refuse("subscription_for_stopped_gift");
      // Stopping: linked so the stop can cancel it (the caller does, at
      // once, R5).
      return move(from, from, {
        paymobSubscriptionId: fact.subscriptionId,
        updatedAt: now,
      });
    }

    case "stop_requested": {
      if (from === "stopping" || from === "ended") return same();
      if (from === "pending") {
        if (row.paymobSubscriptionId !== undefined) {
          return refuse("has_subscription");
        }
        return move(from, "ended", {
          stopRequestedAt: now,
          stopReason: fact.reason,
          endedAt: now,
          updatedAt: now,
        });
      }
      return move(from, "stopping", {
        stopRequestedAt: now,
        stopReason: fact.reason,
        updatedAt: now,
      });
    }

    case "cancel_confirmed": {
      if (from === "ended") return same();
      if (from !== "stopping") return refuse("stop_not_requested");
      return move(from, "ended", { endedAt: now, updatedAt: now });
    }

    case "abandoned": {
      if (from === "ended") return same();
      if (from !== "pending") return refuse("not_pending");
      if (row.paymobSubscriptionId !== undefined) {
        return refuse("has_subscription");
      }
      return move(from, "ended", { endedAt: now, updatedAt: now });
    }
  }
}
