import type { ActionCtx } from "../_generated/server";
import { donationSettings, type DonationSettings } from "../donations/settings";
import type { DonationMethod } from "../lib/donationRules";
import type { Piastres } from "../lib/money";
import { PaymobUnavailableError } from "./errors";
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
// prices. Subscriptions and refunds come with YKPAY-7, the fake with YKPAY-8.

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
  /** Mobile wallet. */
  walletIntegrationId: number;
};

/** Where Paymob sends callbacks: the Convex site URL, no trailing slash. */
export type CallbackUrls = { convexSiteUrl: string };

/**
 * The client for this deployment's settings. Throws PaymobUnavailableError
 * when donations are unavailable (a missing value, mixed test and live keys,
 * or no mode) and, until YKPAY-8 adds it, in `fake` mode. A missing mode is
 * never the fake.
 */
export function getPaymobClient(
  ctx: PaymobCtx,
  settings: DonationSettings = donationSettings(),
  convexSiteUrl: string | undefined = process.env.CONVEX_SITE_URL,
): PaymobClient {
  if (!settings.available) throw new PaymobUnavailableError(settings.reason);
  if (settings.mode === "fake") {
    throw new PaymobUnavailableError("the fake Paymob client is not built yet");
  }
  const site = convexSiteUrl?.trim().replace(/\/+$/, "");
  if (!site) throw new PaymobUnavailableError("CONVEX_SITE_URL is not set");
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
  /** The methods the checkout offers; card and wallet together by default (U8). */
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
}
