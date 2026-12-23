// Constants and signed callback bodies for the fake Paymob (YKPAY plan item
// 6, YKPAY-8). Plain values only (no Convex imports), so tests and scripts
// can import it. The fake posts these to this deployment's own callback
// routes (convex/paymob/fakeDelivery.ts), so the real route checks, stores
// and reads back exactly as it would for Paymob (R1). Nothing here is a real
// card, a real phone number or a real Paymob ID, and nothing names a donor.
//
// Shapes follow Vergelo's convex/paymob/fakeCallbacks.ts and the fields our
// signature and parser read (signature.ts, real.ts toPaymobTransaction).
// Which extra fields Paymob sends (`is_refund`, `parent_transaction`, a
// subscription callback's `transaction_id`) is unchecked (U4, U7).

import { subscriptionHmac, transactionHmac } from "./signature";

// ---- The fake's integration IDs and plan ----
//
// Out of the range a real account is likely to use, so a fake row can never
// pass for a test or live one (R7).

export const FAKE_CARD_INTEGRATION_ID = 9_000_001;
export const FAKE_WALLET_INTEGRATION_ID = 9_000_002;
export const FAKE_MOTO_INTEGRATION_ID = 9_000_003;

/** The fake's one shared monthly plan (Paymob plan IDs are integers). */
export const FAKE_PLAN_ID = "9000000";
export const FAKE_PLAN_NAME = "Yalla Kafala monthly gift (fake)";

/** The card every fake card payment shows. */
export const FAKE_CARD_LAST4 = "2346";
export const FAKE_CARD_SUB_TYPE = "MasterCard";
/** What a fake wallet payment shows instead of a phone number. */
export const FAKE_WALLET_PAN = "01000000000";

/** The fake checkout page, on the Convex site (convex/http.ts). */
export const FAKE_CHECKOUT_PATH = "/paymob/fake-checkout";

/** Paymob's subscription callback triggers the fake sends (unchecked names). */
export const SUBSCRIPTION_TRIGGERS = [
  "Subscription Created",
  "Successful Transaction",
  "Failed Transaction",
  "canceled",
  // Paymob's docs list suspended and resumed triggers (checked 22 Dec 2026);
  // the exact spelling Paymob sends is unchecked.
  "suspended",
  "resumed",
] as const;
export type SubscriptionTrigger = (typeof SUBSCRIPTION_TRIGGERS)[number];

/** A fresh, random `paymob_request_id`: 16 digits. Not covered by the HMAC. */
export function fakeRequestId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => String(b % 10)).join("");
}

/** One fake transaction, as a callback describes it. Amounts in piastres. */
export type FakeTransactionFields = {
  transactionId: string;
  paymobOrderId?: string;
  /** Our reference (`merchant_order_id`); renewals carry none. */
  reference?: string;
  amountPiastres: bigint;
  success: boolean;
  pending: boolean;
  sourceType: "card" | "wallet";
  integrationId: number;
  refundedPiastres: bigint;
  isVoided: boolean;
  /** A refund of another transaction (a child): it pays for nothing. */
  isRefund: boolean;
  parentTransactionId?: string;
  /** ms since 1970. */
  createdAt: number;
};

/** Paymob's time text: ISO without the zone (real.ts reads it as UTC). */
function paymobTime(ms: number): string {
  return new Date(ms).toISOString().replace(/Z$/, "");
}

/** Paymob sends IDs as numbers; the fake's are always numeric. */
function asNumber(id: string | undefined): number | null {
  if (id === undefined || !/^\d{1,15}$/.test(id)) return null;
  return Number(id);
}

/** The callback's `obj` for one fake transaction. */
export function fakeTransactionObject(
  tx: FakeTransactionFields,
): Record<string, unknown> {
  const wallet = tx.sourceType === "wallet";
  return {
    id: asNumber(tx.transactionId),
    amount_cents: Number(tx.amountPiastres),
    created_at: paymobTime(tx.createdAt),
    currency: "EGP",
    error_occured: false,
    has_parent_transaction: tx.isRefund,
    integration_id: tx.integrationId,
    is_3d_secure: !wallet,
    is_auth: false,
    is_capture: false,
    is_refunded: tx.refundedPiastres > 0n,
    refunded_amount_cents: Number(tx.refundedPiastres),
    is_standalone_payment: true,
    is_voided: tx.isVoided,
    is_refund: tx.isRefund,
    is_void: false,
    parent_transaction: asNumber(tx.parentTransactionId),
    order: {
      id: asNumber(tx.paymobOrderId),
      merchant_order_id: tx.reference ?? null,
    },
    owner: 1,
    pending: tx.pending,
    source_data: wallet
      ? { pan: FAKE_WALLET_PAN, sub_type: "wallet", type: "wallet" }
      : { pan: FAKE_CARD_LAST4, sub_type: FAKE_CARD_SUB_TYPE, type: "card" },
    success: tx.success,
  };
}

/**
 * A transaction processed callback: the body Paymob posts to
 * PAYMOB_TRANSACTION_CALLBACK_PATH and the HMAC that goes in `?hmac=`.
 */
export async function signedTransactionCallback(
  tx: FakeTransactionFields,
  secret: string,
): Promise<{ body: Record<string, unknown>; hmac: string }> {
  const obj = fakeTransactionObject(tx);
  return {
    body: { type: "TRANSACTION", obj },
    hmac: await transactionHmac(obj, secret),
  };
}

/** A fake subscription as a subscription callback describes it. */
export type FakeSubscriptionFields = {
  subscriptionId: string;
  paymobPlanId: string;
  state: "active" | "suspended" | "canceled";
  amountPiastres: bigint;
  integrationId: number;
  initialTransactionId?: string;
  startsAt: number;
  nextBillingAt?: number;
};

/** YYYY-MM-DD (the fake's dates are UTC; Paymob's zone is unknown, U13). */
function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * A subscription callback body with its HMAC (`trigger_type + "for" +
 * subscription_data.id`) in `hmac`, as Paymob posts it to
 * PAYMOB_SUBSCRIPTION_CALLBACK_PATH. `transactionId` names the charge for
 * the transaction triggers (unchecked whether Paymob sends it, U4).
 */
export async function signedSubscriptionCallback(args: {
  trigger: string;
  subscription: FakeSubscriptionFields;
  transactionId?: string;
  secret: string;
}): Promise<Record<string, unknown>> {
  const sub = args.subscription;
  return {
    paymob_request_id: fakeRequestId(),
    trigger_type: args.trigger,
    subscription_data: {
      id: asNumber(sub.subscriptionId),
      plan_id: asNumber(sub.paymobPlanId),
      state: sub.state,
      amount_cents: Number(sub.amountPiastres),
      frequency: 30,
      integration: sub.integrationId,
      initial_transaction: asNumber(sub.initialTransactionId),
      starts_at: day(sub.startsAt),
      next_billing:
        sub.nextBillingAt === undefined ? null : day(sub.nextBillingAt),
    },
    ...(args.transactionId === undefined
      ? {}
      : { transaction_id: asNumber(args.transactionId) }),
    hmac: await subscriptionHmac(args.trigger, sub.subscriptionId, args.secret),
  };
}
