/**
 * Convex validators for the donation tables (YKPAY plan item 5), built from
 * the state lists in convex/lib/donationRules.ts and monthlyGiftRules.ts so
 * the schema and the rules can't drift apart (`ValidatorsMatchRules` below
 * fails the typecheck if they do).
 *
 * Money fields are `v.int64()`: whole piastres as a bigint, so no amount
 * can be stored in pounds or hold a fraction (R9).
 */
import { v, type Infer } from "convex/values";
import type {
  DonationKind,
  DonationMethod,
  DonationState,
} from "../lib/donationRules";
import type {
  MonthlyGiftState,
  MonthlyGiftStopReason,
} from "../lib/monthlyGiftRules";
import type { CheckoutState } from "../lib/donationStart";
import type { PaymobMode } from "./settings";

/** Whole piastres. Every amount field uses this. */
export const piastresValidator = v.int64();

/** The Paymob mode a row was made in (R7): test rows never count. */
export const paymobModeValidator = v.union(
  v.literal("fake"),
  v.literal("test"),
  v.literal("live"),
);

export const currencyValidator = v.literal("EGP");

export const languageValidator = v.union(v.literal("en"), v.literal("ar"));

export const donationStateValidator = v.union(
  v.literal("pending"),
  v.literal("paid"),
  v.literal("failed"),
  v.literal("expired"),
  v.literal("partly_refunded"),
  v.literal("refunded"),
  v.literal("voided"),
);

export const donationKindValidator = v.union(
  v.literal("one_time"),
  v.literal("monthly_first"),
  v.literal("monthly_renewal"),
);

/** The hosted checkout of a donation row (start endpoint, plan item 7). */
export const checkoutStateValidator = v.union(
  v.literal("creating"),
  v.literal("ready"),
  v.literal("closed"),
);

/**
 * Why a checkout was closed: `timed_out` (Paymob's answer is unknown, so an
 * intention may exist: look it up, never resend, R4), `refused` (Paymob
 * answered with a refusal), `failed` (anything else).
 */
export const checkoutClosedReasonValidator = v.union(
  v.literal("timed_out"),
  v.literal("refused"),
  v.literal("failed"),
);

export const donationMethodValidator = v.union(
  v.literal("card"),
  v.literal("wallet"),
);

export const monthlyGiftStateValidator = v.union(
  v.literal("pending"),
  v.literal("active"),
  v.literal("payment_failed"),
  v.literal("stopping"),
  v.literal("ended"),
);

export const monthlyGiftStopReasonValidator = v.union(
  v.literal("donor"),
  v.literal("staff"),
  v.literal("replaced"),
  v.literal("paymob"),
);

/**
 * A verified Paymob callback's processing: `applied` changed something,
 * `ignored` changed nothing (a repeat, a refused change), `unmatched` found
 * no row, `failed` threw or the read-back failed and is retried.
 */
export const paymobEventStatusValidator = v.union(
  v.literal("received"),
  v.literal("applied"),
  v.literal("ignored"),
  v.literal("unmatched"),
  v.literal("failed"),
);

/**
 * A refund's claim state (Hakimy `convex/refunds.ts` shape): `claimed`
 * before the POST, `uncertain` when the POST's outcome is unknown (look it
 * up, never re-send, R4), then `succeeded` or `failed`.
 */
export const refundStateValidator = v.union(
  v.literal("claimed"),
  v.literal("uncertain"),
  v.literal("succeeded"),
  v.literal("failed"),
);

/** Who started a refund: staff on our admin, or Paymob's dashboard. */
export const refundSourceValidator = v.union(
  v.literal("admin"),
  v.literal("paymob_dashboard"),
);

/** What a staff alert is about. */
export const staffAlertKindValidator = v.union(
  /** A payment matched no donation. */
  v.literal("unmatched_payment"),
  /** Paid amount or currency differs from what we asked for (R3). */
  v.literal("amount_mismatch"),
  /** A row's mode differs from the fact's (R7). */
  v.literal("mode_mismatch"),
  /** A second successful payment for one donation. */
  v.literal("paid_twice"),
  /** A charge after a stop was asked for, or on an ended gift (R5). */
  v.literal("charge_after_stop"),
  /** A subscription appeared for a gift already stopping or ended (R5). */
  v.literal("subscription_for_stopped_gift"),
  /** A subscription on our plan that no gift knows about (plan item 14). */
  v.literal("unknown_subscription"),
  /** A stop not confirmed by Paymob after the first hour (R5). */
  v.literal("stop_overdue"),
  /** Reading a transaction or subscription back from Paymob kept failing. */
  v.literal("read_back_failed"),
  /** A refund whose outcome is still unknown, or that failed. */
  v.literal("refund_problem"),
  /** Paymob and our rows disagree (daily check). */
  v.literal("mismatch"),
  /** The sender gave up on an email to the donor. */
  v.literal("email_failed"),
  /** Any other refused change worth a look. */
  v.literal("other"),
);

export const staffAlertStateValidator = v.union(
  v.literal("open"),
  v.literal("resolved"),
);

/** What an outbox email is about (plan item 16; templates in YKPAY-15). */
export const emailKindValidator = v.union(
  /** A one-time donation was paid. */
  v.literal("receipt"),
  /** A monthly gift's first payment was paid. */
  v.literal("monthly_started"),
  /** A monthly gift's renewal was paid. */
  v.literal("renewal_receipt"),
  /** A monthly gift's renewal failed (plan item 14 queues it). */
  v.literal("renewal_failed"),
  /** A monthly gift stopped (plan item 13 queues it). */
  v.literal("stopped"),
  /** A donation was refunded (in part or whole) or voided. */
  v.literal("refund"),
  /** The donor asked for a new manage link (plan item 13 queues it). */
  v.literal("manage_link"),
  /** A staffAlerts row, to the staff address. */
  v.literal("staff_alert"),
);

/**
 * An outbox row: `queued` waits for the sender (or for EMAIL_MODE),
 * `sending` is claimed by one sender until its lease ends, then `sent`,
 * `failed` (gave up, staff see it), `kept` (EMAIL_MODE=fake: never sent)
 * or `skipped` (EMAIL_MODE=test and the address isn't on the allowed list).
 */
export const emailStateValidator = v.union(
  v.literal("queued"),
  v.literal("sending"),
  v.literal("sent"),
  v.literal("failed"),
  v.literal("kept"),
  v.literal("skipped"),
);

// The validators and the rules' types must name the same values.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Compile-time only: fails the typecheck when a validator and type differ. */
export type ValidatorsMatchRules = [
  Assert<Same<Infer<typeof donationStateValidator>, DonationState>>,
  Assert<Same<Infer<typeof donationKindValidator>, DonationKind>>,
  Assert<Same<Infer<typeof donationMethodValidator>, DonationMethod>>,
  Assert<Same<Infer<typeof monthlyGiftStateValidator>, MonthlyGiftState>>,
  Assert<
    Same<Infer<typeof monthlyGiftStopReasonValidator>, MonthlyGiftStopReason>
  >,
  Assert<Same<Infer<typeof paymobModeValidator>, PaymobMode>>,
  Assert<Same<Infer<typeof checkoutStateValidator>, CheckoutState>>,
];
