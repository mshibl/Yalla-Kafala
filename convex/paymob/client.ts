import type { ActionCtx } from "../_generated/server";
import { donationSettings, type DonationSettings } from "../donations/settings";
import type { DonationMethod } from "../lib/donationRules";
import type { Piastres } from "../lib/money";
import { PaymobUnavailableError } from "./errors";
import { fakePaymobClient } from "./fake";
import { realPaymobClient } from "./real";

// The Paymob seam (YKPAY plan item 6, R4, R7, R9): every call to Paymob goes
// through a PaymobClient, and only convex/paymob/ may name Paymob's hosts
// (lint rule `paymob/only-in-paymob-folder`). Calls run only in actions:
//
//   const paymob = getPaymobClient(ctx);
//   const { checkoutUrl } = await paymob.startPayment({ ... });
//
// Every method returns plain values or throws a PaymobError
// (convex/paymob/errors.ts), which carries a code only. Nothing here logs a
// key, a token, a callback body or a donor detail.
//
// Ported from Vergelo's convex/paymob/client.ts without business plans and
// prices, and with one shared 30-day plan per mode instead of one per price
// (YKPAY-7). In `fake` mode the same interface is answered by fake.ts
// (YKPAY-8), from Convex tables, with no network call.
//
// What is sent at most once, never retried (R4): the intentions that start
// a payment or a subscription, the refund, the cancel and the plan's
// creation. On TEMPORARY each is read back, never resent.

/** The context the client needs: it caches the auth token. */
export type PaymobCtx = Pick<ActionCtx, "runQuery" | "runMutation">;

/** Real mode's values, checked together by readDonationSettings (R7). */
export type RealPaymobConfig = {
  mode: "test" | "live";
  secretKey: string;
  publicKey: string;
  apiKey: string;
  /** Online 3-D Secure card. */
  cardIntegrationId: number;
  /** Mobile wallet. Missing until the integration exists: card only. */
  walletIntegrationId: number | undefined;
  /**
   * MOTO, which renews monthly gifts on the shared plan. Missing until the
   * integration exists: every plan and subscription call then throws
   * PaymobUnavailableError.
   */
  motoIntegrationId: number | undefined;
};

/** Where Paymob sends callbacks: the Convex site URL, no trailing slash. */
export type CallbackUrls = { convexSiteUrl: string };

/**
 * The client for this deployment's settings. Throws PaymobUnavailableError
 * when donations are unavailable (a missing value, mixed test and live keys,
 * or no mode). The fake (fake.ts, no network) only when PAYMOB_MODE is
 * `fake`: a missing mode is never the fake, and the live deployment refuses
 * `fake` (convex/donations/settings.ts).
 */
export function getPaymobClient(
  ctx: PaymobCtx,
  settings: DonationSettings = donationSettings(),
  convexSiteUrl: string | undefined = process.env.CONVEX_SITE_URL,
): PaymobClient {
  if (!settings.available) throw new PaymobUnavailableError(settings.reason);
  const site = convexSiteUrl?.trim().replace(/\/+$/, "");
  if (!site) throw new PaymobUnavailableError("CONVEX_SITE_URL is not set");
  if (settings.mode === "fake") {
    return fakePaymobClient(ctx, { convexSiteUrl: site });
  }
  return realPaymobClient(ctx, realPaymobConfig(settings), {
    convexSiteUrl: site,
  });
}

/** The real client's config from available test or live settings. */
export function realPaymobConfig(
  settings: Extract<DonationSettings, { mode: "test" | "live" }>,
): RealPaymobConfig {
  const { paymob } = settings;
  return {
    mode: settings.mode,
    secretKey: paymob.secretKey,
    publicKey: paymob.publicKey,
    apiKey: paymob.apiKey,
    cardIntegrationId: paymob.integrationIds.card,
    walletIntegrationId: paymob.integrationIds.wallet,
    motoIntegrationId: paymob.integrationIds.moto,
  };
}

/** The donor, as Paymob's `billing_data` needs it. Never logged. */
export type PaymobDonor = {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
};

export type StartPaymentInput = {
  /** Our donation reference (convex/lib/reference.ts), new per attempt (U7). */
  reference: string;
  amount: Piastres;
  /** The methods the checkout offers: `oneTimeMethods(settings)` (U8). */
  methods: readonly DonationMethod[];
  /** What the donor sees on Paymob's checkout. */
  itemName: string;
  donor: PaymobDonor;
  /** Where Paymob sends the donor back (never trusted, R1). */
  redirectionUrl: string;
};

export type StartPaymentResult = {
  /** Paymob's intention ID. */
  intentionId: string;
  /** Paymob's order ID (`intention_order_id`), for lookups when a callback is lost (U11). */
  paymobOrderId?: string;
  /** Unified Checkout, holding the intention's client secret: never logged. */
  checkoutUrl: string;
};

export type PaymobTransaction = {
  id: string;
  success: boolean;
  pending: boolean;
  amount: Piastres;
  currency: string;
  isVoided: boolean;
  isRefunded: boolean;
  refundedAmount: Piastres;
  /** A void or refund of another transaction: it pays for nothing. */
  isChild: boolean;
  /** When Paymob made it, ms since 1970; 0 when unreadable. */
  createdAt: number;
  /** Our reference (`merchant_order_id`), when Paymob returns it. */
  reference?: string;
  /** Paymob's order ID. */
  paymobOrderId?: string;
  /** The integration that took it: tells card, wallet and mode apart (R7). */
  integrationId?: number;
  /** `source_data.type`, e.g. "card" or "wallet". */
  sourceType?: string;
};

/** Our shared monthly plan for this mode (a `paymobPlans` row). */
export type PaymobPlan = {
  paymobPlanId: string;
  /** paymobPlanName(mode): the mode is part of it (R7). */
  name: string;
  /** This mode's MOTO integration. */
  integrationId: number;
  intervalDays: number;
  useTransactionAmount: boolean;
};

/** A monthly gift's first payment: card only, on the shared plan. */
export type StartSubscriptionInput = Omit<StartPaymentInput, "methods">;

export type StartSubscriptionResult = StartPaymentResult & {
  /** The plan the subscription will be on. */
  paymobPlanId: string;
};

export type PaymobSubscriptionState = "active" | "suspended" | "canceled";

/** A subscription that passed the ownership check (R7). */
export type PaymobSubscription = {
  id: string;
  state: PaymobSubscriptionState;
  /** Our plan's ID: a subscription on any other plan is refused. */
  paymobPlanId: string;
  /** This mode's MOTO or card integration: any other is refused. */
  integrationId: number;
  /** Paymob's amount, when it gives one (U2: renewals repeat the first payment). */
  amount?: Piastres;
  /** The first payment's transaction ID (U3, unchecked). */
  initialTransactionId?: string;
  /** Dates as Paymob gives them; their time zone is unknown (U13). */
  startsAt?: string;
  nextBilling?: string;
  endsAt?: string;
};

export type ListPlanSubscriptionsResult = {
  /** Our plan's subscriptions; any of another mode or plan is left out. */
  subscriptions: PaymobSubscription[];
  /** False when more pages remained after PAYMOB_LIST_MAX_PAGES. */
  complete: boolean;
};

/**
 * - `canceled`: Paymob confirms it, now or before this call (R5).
 * - `uncertain`: the cancel timed out and the read-back didn't show it
 *   cancelled. Call cancel again later: it reads the state first and only
 *   sends the cancel if the subscription is still not cancelled.
 */
export type CancelResult = { outcome: "canceled" } | { outcome: "uncertain" };

export type RefundInput = {
  /** The paid transaction to refund. */
  transactionId: string;
  amount: Piastres;
};

/**
 * - `refunded`: Paymob took it (`pending` while it settles); the
 *   transaction callback and read-back confirm it (R1, R2).
 * - `declined`: Paymob answered and refused it; nothing moved.
 * - `uncertain`: the answer was lost (a timeout, or a 2xx we can't read).
 *   Never resent by the client (R4). Read the transaction's refunded amount
 *   next and compare it with `refundedBefore`: `refundedNow` is a first
 *   read-back, null when even that failed. Paymob may not show the refund
 *   at once, so a refunded amount that hasn't grown proves nothing yet.
 */
export type RefundResult =
  | { outcome: "refunded"; refundTransactionId: string; pending: boolean }
  | { outcome: "declined"; refundTransactionId?: string }
  | {
      outcome: "uncertain";
      refundedBefore: Piastres;
      refundedNow: Piastres | null;
    };

export interface PaymobClient {
  /**
   * Starts a one-time payment: an intention offering the given methods, our
   * reference as `special_reference`. Sent once and never retried (R4): on
   * TEMPORARY the outcome is unknown, so look up by reference before
   * starting another attempt with a new reference.
   */
  startPayment(input: StartPaymentInput): Promise<StartPaymentResult>;

  /** A transaction by Paymob's ID. Read, so retried on TEMPORARY. */
  getTransaction(id: string): Promise<PaymobTransaction>;

  /** The last transaction for our reference, or null when Paymob has none. */
  lookUpByReference(reference: string): Promise<PaymobTransaction | null>;

  /** The last transaction for Paymob's order ID, or null (U11's fallback). */
  lookUpByOrderId(paymobOrderId: string): Promise<PaymobTransaction | null>;

  // ---- Monthly gifts (plan item 12) and refunds (item 18) ----
  //
  // Every plan and subscription call needs the MOTO integration and throws
  // PaymobUnavailableError without it. A subscription that doesn't carry
  // this mode's integration ID, or isn't on a plan we saved, throws
  // NOT_OURS and is never acted on (R7).

  /**
   * Our shared plan for this mode: the saved row, else a plan on Paymob
   * with our name, the MOTO integration, 30 days and
   * `use_transaction_amount`, else a new one. Creating is sent once; after
   * a timeout the list is read again before giving up, never resent.
   */
  ensurePlan(): Promise<PaymobPlan>;

  /**
   * A monthly gift's first payment: an intention with
   * `subscription_plan_id` and the card integration only. Sent once and
   * never retried (R4), like startPayment.
   */
  startSubscription(
    input: StartSubscriptionInput,
  ): Promise<StartSubscriptionResult>;

  /** One subscription, ownership checked. Read, so retried on TEMPORARY. */
  getSubscription(id: string): Promise<PaymobSubscription>;

  /**
   * The subscription whose first payment is this transaction, or null
   * (plan item 12's link after 10 minutes). Throws NOT_OURS when it exists
   * but isn't ours.
   */
  findSubscriptionByTransaction(
    transactionId: string,
  ): Promise<PaymobSubscription | null>;

  /** Every subscription on one of our plans, page by page. */
  listPlanSubscriptions(
    paymobPlanId: string,
  ): Promise<ListPlanSubscriptionsResult>;

  /** Every transaction of one of our subscriptions, newest first. */
  listSubscriptionTransactions(id: string): Promise<PaymobTransaction[]>;

  /**
   * Cancels for good. Reads the state first, so an already cancelled
   * subscription is never sent again; the cancel itself is sent once.
   */
  cancel(id: string): Promise<CancelResult>;

  /**
   * Refunds part or all of a paid transaction of this mode. Checks the
   * transaction first (ours, paid, enough left), then sends once and never
   * again (R4).
   */
  refund(input: RefundInput): Promise<RefundResult>;
}
