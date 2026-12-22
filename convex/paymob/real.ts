import {
  DONATION_CURRENCY,
  fromPaymobAmountCents,
  toPaymobAmountCents,
} from "../lib/money";
import { isDonationReference } from "../lib/reference";
import { clearPaymobAuthToken, paymobAuthToken } from "./authToken";
import type {
  CallbackUrls,
  PaymobClient,
  PaymobCtx,
  PaymobTransaction,
  RealPaymobConfig,
  StartPaymentInput,
} from "./client";
import {
  ITEM_NAME_MAX,
  PAYMOB_API_BASE_URL,
  PAYMOB_READ_RETRIES,
  PAYMOB_RETRY_BACKOFF_MS,
  PAYMOB_TIMEOUT_MS,
  PAYMOB_TRANSACTION_CALLBACK_PATH,
  paymobCheckoutUrl,
} from "./config";
import { PaymobError, paymobErrorForStatus } from "./errors";

// The real Paymob client: plain fetch, no SDK (YKPAY plan item 6). Ported
// from Vergelo's convex/paymob/real.ts, which never ran against Paymob
// either; the shapes below were checked against Paymob's docs on 22 Dec 2026
// (developers.paymob.com): "Create Intention", "Generate Auth Token",
// "Transaction Inquiry by Transaction ID" and "by Order ID or Reference".
//
// - Every call has a 10-second timeout (R9), body read included.
// - Reads (GET, and the inquiry POST that only reads) are tried twice more
//   with backoff on TEMPORARY. The intention POST that starts a payment is
//   sent exactly once (R4). The token POST is not retried on its own.
// - Keys and tokens travel only in headers and request bodies to Paymob;
//   nothing is logged and errors carry a code only (R6).
//
// Two kinds of auth:
// - the secret key (`Token <secret key>`) creates the intention;
// - the auth token (`Bearer`, authToken.ts) reads transactions.

type Method = "GET" | "POST";
type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Paymob's transaction and order IDs are integers; nothing else goes to Paymob. */
function numericId(id: string): string {
  if (!/^\d{1,15}$/.test(id)) throw new PaymobError("BAD_ID");
  return id;
}

/** An ID Paymob gives as a number or as text. */
function idText(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return String(value);
  }
  if (typeof value === "string" && value !== "") return value;
  return undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function integer(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) ? n : undefined;
}

/** Paymob's times ("2026-01-10T00:01:51.305855", maybe with an offset). */
function time(value: unknown): number {
  if (typeof value !== "string") return 0;
  // Without an offset Paymob's examples look like UTC (unchecked, U13).
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const ms = Date.parse(withZone);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * A transaction as the inquiry calls and the transaction callback's `obj`
 * give it. `order` may be an object (with `id` and `merchant_order_id`) or
 * a bare order ID; both are read.
 */
export function toPaymobTransaction(body: unknown): PaymobTransaction {
  if (!isObject(body)) throw new PaymobError("BAD_RESPONSE");
  const id = idText(body.id);
  const amount = fromPaymobAmountCents(body.amount_cents);
  if (!id || typeof body.success !== "boolean" || amount === undefined) {
    throw new PaymobError("BAD_RESPONSE");
  }
  const order = isObject(body.order) ? body.order : {};
  const source = isObject(body.source_data) ? body.source_data : {};
  return {
    id,
    success: body.success,
    pending: body.pending === true,
    amount,
    currency: text(body.currency) ?? DONATION_CURRENCY,
    isVoided: body.is_voided === true,
    isRefunded: body.is_refunded === true,
    refundedAmount: fromPaymobAmountCents(body.refunded_amount_cents) ?? 0n,
    isChild:
      body.has_parent_transaction === true ||
      body.is_void === true ||
      body.is_refund === true,
    createdAt: time(body.created_at),
    reference: text(order.merchant_order_id) ?? text(body.merchant_order_id),
    paymobOrderId: idText(order.id) ?? idText(body.order),
    integrationId: integer(body.integration_id),
    sourceType: text(source.type),
  };
}

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export function realPaymobClient(
  ctx: PaymobCtx,
  config: RealPaymobConfig,
  urls: CallbackUrls,
  fetchImpl: typeof fetch = fetch,
): PaymobClient {
  /**
   * One HTTP call with a timeout over the whole exchange, body included.
   * The body is parsed JSON, or null when empty or not JSON.
   */
  async function send(
    method: Method,
    path: string,
    authorization: string | null,
    body?: Json,
  ): Promise<{ status: number; json: unknown }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PAYMOB_TIMEOUT_MS);
    try {
      let response: Response;
      let raw: string;
      try {
        response = await fetchImpl(`${PAYMOB_API_BASE_URL}${path}`, {
          method,
          headers: {
            Accept: "application/json",
            ...(authorization && { Authorization: authorization }),
            ...(body && { "Content-Type": "application/json" }),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: controller.signal,
        });
        raw = await response.text();
      } catch {
        // A timeout or a network failure. The error is dropped: its text
        // could carry the request.
        throw new PaymobError("TEMPORARY");
      }
      let json: unknown = null;
      try {
        json = raw ? JSON.parse(raw) : null;
      } catch {
        json = null;
      }
      return { status: response.status, json };
    } finally {
      clearTimeout(timer);
    }
  }

  function ok(status: number): void {
    if (status < 200 || status >= 300) {
      throw new PaymobError(paymobErrorForStatus(status));
    }
  }

  /** `POST api/auth/tokens` with the API key → `{ token }`. */
  async function fetchToken(): Promise<string> {
    const { status, json } = await send("POST", "api/auth/tokens", null, {
      api_key: config.apiKey,
    });
    ok(status);
    const token = isObject(json) ? text(json.token) : undefined;
    if (!token) throw new PaymobError("BAD_RESPONSE");
    return token;
  }

  /**
   * One call with the auth token (as a Bearer header, and in the body where
   * `withBody` puts it). A refused cached token is renewed once.
   */
  async function withToken(
    method: Method,
    path: string,
    withBody?: (token: string) => Json,
  ) {
    const call = (token: string) =>
      send(method, path, `Bearer ${token}`, withBody?.(token));
    const first = await paymobAuthToken(ctx, config.apiKey, fetchToken);
    const response = await call(first.token);
    if (response.status !== 401 || !first.cached) return response;
    await clearPaymobAuthToken(ctx);
    const fresh = await paymobAuthToken(ctx, config.apiKey, fetchToken);
    return call(fresh.token);
  }

  /**
   * A read with the auth token, its 2xx body returned. Tried twice more,
   * with backoff, on TEMPORARY. Only for calls that change nothing.
   */
  async function read(
    method: Method,
    path: string,
    withBody?: (token: string) => Json,
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const { status, json } = await withToken(method, path, withBody);
        ok(status);
        return json;
      } catch (error) {
        const retry =
          error instanceof PaymobError &&
          error.retryable &&
          attempt < PAYMOB_READ_RETRIES;
        if (!retry) throw error;
      }
      await wait(PAYMOB_RETRY_BACKOFF_MS[attempt] ?? 1_500);
    }
  }

  /** `POST api/ecommerce/orders/transaction_inquiry`: a read, the last transaction. */
  async function inquire(field: Json): Promise<PaymobTransaction | null> {
    try {
      return toPaymobTransaction(
        await read(
          "POST",
          "api/ecommerce/orders/transaction_inquiry",
          // The docs put the token in the body; it also goes as a Bearer.
          (token) => ({ auth_token: token, ...field }),
        ),
      );
    } catch (error) {
      // Unchecked: what Paymob answers when nothing matches (a 404 here).
      if (error instanceof PaymobError && error.code === "NOT_FOUND") {
        return null;
      }
      throw error;
    }
  }

  function integrationIds(methods: StartPaymentInput["methods"]): number[] {
    const ids = new Set<number>();
    for (const method of methods) {
      ids.add(
        method === "card"
          ? config.cardIntegrationId
          : config.walletIntegrationId,
      );
    }
    if (ids.size === 0) throw new PaymobError("BAD_ID");
    return [...ids];
  }

  return {
    async startPayment(input) {
      if (!isDonationReference(input.reference)) {
        throw new PaymobError("BAD_ID");
      }
      const amount = toPaymobAmountCents(input.amount);
      const name = input.itemName.slice(0, ITEM_NAME_MAX);
      // Sent once, never retried (R4): a timeout leaves the outcome unknown.
      const { status, json } = await send(
        "POST",
        "v1/intention/",
        `Token ${config.secretKey}`,
        {
          amount,
          currency: DONATION_CURRENCY,
          payment_methods: integrationIds(input.methods),
          // The docs require the amount to equal the items' total.
          items: [{ name, amount, description: input.itemName, quantity: 1 }],
          billing_data: {
            first_name: input.donor.firstName || "NA",
            last_name: input.donor.lastName || "NA",
            email: input.donor.email,
            phone_number: input.donor.phoneNumber,
          },
          // Comes back as the transaction's `merchant_order_id`.
          special_reference: input.reference,
          notification_url: `${urls.convexSiteUrl}${PAYMOB_TRANSACTION_CALLBACK_PATH}`,
          redirection_url: input.redirectionUrl,
        },
      );
      ok(status);
      const intentionId = isObject(json) ? idText(json.id) : undefined;
      const clientSecret = isObject(json)
        ? text(json.client_secret)
        : undefined;
      if (!intentionId || !clientSecret) throw new PaymobError("BAD_RESPONSE");
      return {
        intentionId,
        paymobOrderId: isObject(json)
          ? idText(json.intention_order_id)
          : undefined,
        checkoutUrl: paymobCheckoutUrl(config.publicKey, clientSecret),
      };
    },

    async getTransaction(id) {
      return toPaymobTransaction(
        await read("GET", `api/acceptance/transactions/${numericId(id)}`),
      );
    },

    async lookUpByReference(reference) {
      if (!isDonationReference(reference)) throw new PaymobError("BAD_ID");
      return await inquire({ merchant_order_id: reference });
    },

    async lookUpByOrderId(paymobOrderId) {
      return await inquire({ order_id: numericId(paymobOrderId) });
    },
  };
}
