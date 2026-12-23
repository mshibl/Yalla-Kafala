import { internal } from "../_generated/api";
import {
  DONATION_CURRENCY,
  MIN_DONATION_PIASTRES,
  fromPaymobAmountCents,
  toPaymobAmountCents,
  type Piastres,
} from "../lib/money";
import { isDonationReference } from "../lib/reference";
import { clearPaymobAuthToken, paymobAuthToken } from "./authToken";
import type {
  CallbackUrls,
  PaymobClient,
  PaymobCtx,
  PaymobPlan,
  PaymobSubscription,
  PaymobSubscriptionState,
  PaymobTransaction,
  RealPaymobConfig,
  RefundResult,
  StartPaymentInput,
  StartPaymentResult,
  StartSubscriptionInput,
} from "./client";
import {
  ITEM_NAME_MAX,
  PAYMOB_API_BASE_URL,
  PAYMOB_LIST_MAX_PAGES,
  PAYMOB_PLAN_INTERVAL_DAYS,
  PAYMOB_PLAN_RETRIAL_DAYS,
  PAYMOB_READ_RETRIES,
  PAYMOB_RETRY_BACKOFF_MS,
  PAYMOB_SUBSCRIPTION_CALLBACK_PATH,
  PAYMOB_TIMEOUT_MS,
  PAYMOB_TRANSACTION_CALLBACK_PATH,
  paymobCheckoutUrl,
  paymobPlanName,
} from "./config";
import {
  PaymobError,
  PaymobUnavailableError,
  paymobErrorForStatus,
} from "./errors";

// The real Paymob client: plain fetch, no SDK (YKPAY plan item 6). Ported
// from Vergelo's convex/paymob/real.ts, which never ran against Paymob
// either; the shapes below were checked against Paymob's docs on 22 Dec 2026
// (developers.paymob.com): "Create Intention", "Generate Auth Token",
// "Transaction Inquiry by Transaction ID" and "by Order ID or Reference".
//
// - Every call has a 10-second timeout (R9), body read included.
// - Reads (GET, and the inquiry POST that only reads) are tried twice more
//   with backoff on TEMPORARY. The POSTs that start a payment or a
//   subscription, refund, cancel or create the plan are sent at most once
//   (R4); a 401 on a cached token means Paymob did nothing, so that one
//   call goes again with a fresh token. The token POST is not retried on
//   its own.
// - Keys and tokens travel only in headers and request bodies to Paymob;
//   nothing is logged and errors carry a code only (R6).
//
// Two kinds of auth:
// - the secret key (`Token <secret key>`) creates intentions and refunds;
// - the auth token (`Bearer`, authToken.ts) reads transactions and manages
//   plans and subscriptions.
//
// Subscriptions and refunds (YKPAY-7): shapes from Paymob's Subscription
// Module and "Refund & Void & Capture" API collections
// (github.com/PaymobAccept/API-Postman-Collections, read 22 Dec 2026;
// Paymob's reference pages could not be read that day). Hakimy's
// convex/refunds.ts gave the refund call's shape, not its retry rule: the
// refund POST is sent once, and a timeout returns "uncertain" (R4).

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
 *
 * The currency and the refunded total are never guessed: without either,
 * the read fails and is tried again later. (Paymob's test mode gave both on
 * payments and refunds, read 23 Dec 2026.)
 */
export function toPaymobTransaction(body: unknown): PaymobTransaction {
  if (!isObject(body)) throw new PaymobError("BAD_RESPONSE");
  const id = idText(body.id);
  const amount = fromPaymobAmountCents(body.amount_cents);
  const currency = text(body.currency);
  const refundedAmount = fromPaymobAmountCents(body.refunded_amount_cents);
  if (
    !id ||
    typeof body.success !== "boolean" ||
    amount === undefined ||
    currency === undefined ||
    refundedAmount === undefined
  ) {
    throw new PaymobError("BAD_RESPONSE");
  }
  const order = isObject(body.order) ? body.order : {};
  const source = isObject(body.source_data) ? body.source_data : {};
  const isVoided = body.is_voided === true;
  // An authorisation only holds the money: it isn't a payment until the
  // whole amount is captured. Our integrations take payments directly.
  const onlyHeld =
    body.is_auth === true &&
    body.success &&
    !isVoided &&
    (fromPaymobAmountCents(body.captured_amount) ?? 0n) < amount;
  return {
    id,
    success: body.success,
    pending: body.pending === true || onlyHeld,
    amount,
    currency,
    isVoided,
    isRefunded: body.is_refunded === true,
    refundedAmount,
    isChild:
      body.has_parent_transaction === true ||
      body.is_void === true ||
      body.is_refund === true ||
      body.is_capture === true,
    createdAt: time(body.created_at),
    reference: text(order.merchant_order_id) ?? text(body.merchant_order_id),
    paymobOrderId: idText(order.id) ?? idText(body.order),
    integrationId: integer(body.integration_id),
    sourceType: text(source.type),
  };
}

/** What `read` gives for a 404 that means "there is none". */
const ABSENT = Symbol("absent");

/**
 * The inquiry's own "nothing matches" answer: `Order Not Found` or
 * `Transaction Not Found` (an open checkout), read in test mode 23 Dec 2026.
 * Any other 404 (a moved address, a proxy) is a failed lookup, so it never
 * expires a donation.
 */
function isNoTransaction(body: unknown): boolean {
  return (
    isObject(body) &&
    /^(order|transaction) not found\b/i.test(text(body.detail)?.trim() ?? "")
  );
}

/** A subscription as Paymob gives it, before the ownership check. */
type RawSubscription = Omit<
  PaymobSubscription,
  "paymobPlanId" | "integrationId"
> & { paymobPlanId?: string; integrationId?: number };

const SUBSCRIPTION_STATES: Record<string, PaymobSubscriptionState> = {
  active: "active",
  suspended: "suspended",
  canceled: "canceled",
  // The collection spells it both ways.
  cancelled: "canceled",
};

/**
 * A subscription as `GET api/acceptance/subscriptions/{id}` and the list
 * give it (Subscription Module collection, read 22 Dec 2026): `id`,
 * `state`, `plan_id`, `integration`, `initial_transaction`, `amount_cents`,
 * `starts_at`, `next_billing`, `ends_at`. Unchecked whether `integration`
 * is the MOTO or the card integration, so the ownership check takes either
 * of this mode's.
 */
export function toRawSubscription(body: unknown): RawSubscription {
  if (!isObject(body)) throw new PaymobError("BAD_RESPONSE");
  const id = idText(body.id);
  const state = SUBSCRIPTION_STATES[String(body.state).toLowerCase()];
  if (!id || !state) throw new PaymobError("BAD_RESPONSE");
  return {
    id,
    state,
    paymobPlanId: idText(body.plan_id),
    integrationId: integer(body.integration),
    amount: fromPaymobAmountCents(body.amount_cents),
    initialTransactionId: idText(body.initial_transaction),
    startsAt: text(body.starts_at),
    nextBilling: text(body.next_billing),
    endsAt: text(body.ends_at),
  };
}

/**
 * One page of a list. The collection shows no pagination for these lists;
 * we read the usual `{ next, results }` and also take a bare array as the
 * only page (unchecked which Paymob sends).
 */
function page(body: unknown): { results: unknown[]; hasNext: boolean } {
  if (Array.isArray(body)) return { results: body, hasNext: false };
  if (!isObject(body) || !Array.isArray(body.results)) {
    throw new PaymobError("BAD_RESPONSE");
  }
  return {
    results: body.results,
    hasNext: typeof body.next === "string" && body.next !== "",
  };
}

/** A plan's `integration`: a number in the examples, an array in the text. */
function planIntegrations(value: unknown): number[] {
  const values = Array.isArray(value) ? value : [value];
  return values
    .map(integer)
    .filter((id): id is number => typeof id === "number");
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
   * with backoff, on TEMPORARY. Only for calls that change nothing. A 404
   * whose body `isAbsent` recognises gives ABSENT; any other 404 throws.
   */
  async function read(
    method: Method,
    path: string,
    withBody?: (token: string) => Json,
    isAbsent?: (body: unknown) => boolean,
  ): Promise<unknown> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        const { status, json } = await withToken(method, path, withBody);
        if (status === 404 && isAbsent?.(json)) return ABSENT;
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
    const body = await read(
      "POST",
      "api/ecommerce/orders/transaction_inquiry",
      // The docs put the token in the body; it also goes as a Bearer.
      (token) => ({ auth_token: token, ...field }),
      isNoTransaction,
    );
    return body === ABSENT ? null : toPaymobTransaction(body);
  }

  function integrationIds(methods: StartPaymentInput["methods"]): number[] {
    const ids = new Set<number>();
    for (const method of methods) {
      const integrationId =
        method === "card"
          ? config.cardIntegrationId
          : config.walletIntegrationId;
      // A wallet asked for without its integration: a caller's mistake.
      if (integrationId === undefined) {
        throw new PaymobUnavailableError(
          "PAYMOB_WALLET_INTEGRATION_ID is not set",
        );
      }
      ids.add(integrationId);
    }
    if (ids.size === 0) throw new PaymobError("BAD_ID");
    return [...ids];
  }

  /**
   * `POST v1/intention/`: sent once, never retried (R4). A timeout leaves
   * the outcome unknown, so the caller looks up by reference before trying
   * again with a new reference. `extra` adds `subscription_plan_id`.
   */
  async function createIntention(
    input: StartSubscriptionInput,
    paymentMethods: number[],
    extra: Json = {},
  ): Promise<StartPaymentResult> {
    if (!isDonationReference(input.reference)) {
      throw new PaymobError("BAD_ID");
    }
    const amount = toPaymobAmountCents(input.amount);
    const name = input.itemName.slice(0, ITEM_NAME_MAX);
    const { status, json } = await send(
      "POST",
      "v1/intention/",
      `Token ${config.secretKey}`,
      {
        amount,
        currency: DONATION_CURRENCY,
        payment_methods: paymentMethods,
        ...extra,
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
    const clientSecret = isObject(json) ? text(json.client_secret) : undefined;
    if (!intentionId || !clientSecret) throw new PaymobError("BAD_RESPONSE");
    return {
      intentionId,
      paymobOrderId: isObject(json)
        ? idText(json.intention_order_id)
        : undefined,
      checkoutUrl: paymobCheckoutUrl(config.publicKey, clientSecret),
    };
  }

  /**
   * A Bearer call that changes something (create a plan, cancel), its 2xx
   * body returned. Sent once: never retried on TEMPORARY (R4).
   */
  async function sendOnce(
    method: Method,
    path: string,
    body?: Json,
  ): Promise<unknown> {
    const { status, json } = await withToken(method, path, () => body ?? {});
    ok(status);
    return json;
  }

  // ---- Ownership (R7) ----

  /** This mode's MOTO integration, or donations-by-month are unavailable. */
  function motoIntegrationId(): number {
    if (config.motoIntegrationId === undefined) {
      throw new PaymobUnavailableError("PAYMOB_MOTO_INTEGRATION_ID is not set");
    }
    return config.motoIntegrationId;
  }

  /** Our saved plans for this mode and MOTO integration, newest first. */
  async function savedPlans(): Promise<PaymobPlan[]> {
    return await ctx.runQuery(internal.paymob.plans.ourPlans, {
      mode: config.mode,
      integrationId: motoIntegrationId(),
    });
  }

  /**
   * The subscription if it is ours: on one of our saved plans and carrying
   * this mode's MOTO or card integration ID. Otherwise undefined.
   */
  function owned(
    raw: RawSubscription,
    planIds: ReadonlySet<string>,
  ): PaymobSubscription | undefined {
    const { paymobPlanId, integrationId } = raw;
    if (paymobPlanId === undefined || !planIds.has(paymobPlanId)) {
      return undefined;
    }
    if (
      integrationId === undefined ||
      (integrationId !== motoIntegrationId() &&
        integrationId !== config.cardIntegrationId)
    ) {
      return undefined;
    }
    return { ...raw, paymobPlanId, integrationId };
  }

  async function ourPlanIds(): Promise<Set<string>> {
    return new Set((await savedPlans()).map((plan) => plan.paymobPlanId));
  }

  /** One subscription, read (retried) and ownership checked. */
  async function getOwnedSubscription(id: string): Promise<PaymobSubscription> {
    const raw = toRawSubscription(
      await read("GET", `api/acceptance/subscriptions/${numericId(id)}`),
    );
    const subscription = owned(raw, await ourPlanIds());
    if (!subscription) throw new PaymobError("NOT_OURS");
    return subscription;
  }

  /** Every integration ID of this mode: a transaction with another isn't ours. */
  function modeIntegrationIds(): Set<number> {
    const ids = new Set([config.cardIntegrationId]);
    if (config.walletIntegrationId !== undefined) {
      ids.add(config.walletIntegrationId);
    }
    if (config.motoIntegrationId !== undefined) {
      ids.add(config.motoIntegrationId);
    }
    return ids;
  }

  // ---- The shared plan ----

  const PLANS_PATH = "api/acceptance/subscription-plans";

  /** Our plan on Paymob (name, MOTO, 30 days, transaction amount), or undefined. */
  async function findPlanOnPaymob(
    name: string,
    moto: number,
  ): Promise<string | undefined> {
    for (let n = 1; n <= PAYMOB_LIST_MAX_PAGES; n += 1) {
      const { results, hasNext } = page(
        await read("GET", `${PLANS_PATH}?page=${n}`),
      );
      for (const each of results) {
        if (
          isObject(each) &&
          each.name === name &&
          planIntegrations(each.integration).includes(moto) &&
          integer(each.frequency) === PAYMOB_PLAN_INTERVAL_DAYS &&
          each.use_transaction_amount === true &&
          each.is_active !== false
        ) {
          const id = idText(each.id);
          if (id) return id;
        }
      }
      if (!hasNext) return undefined;
    }
    return undefined;
  }

  async function ensurePlan(): Promise<PaymobPlan> {
    const moto = motoIntegrationId();
    const name = paymobPlanName(config.mode);
    const saved = (await savedPlans()).find(
      (plan) =>
        plan.name === name &&
        plan.intervalDays === PAYMOB_PLAN_INTERVAL_DAYS &&
        plan.useTransactionAmount,
    );
    if (saved) return saved;

    let paymobPlanId = await findPlanOnPaymob(name, moto);
    if (!paymobPlanId) {
      try {
        const created = await sendOnce("POST", PLANS_PATH, {
          name,
          frequency: PAYMOB_PLAN_INTERVAL_DAYS,
          plan_type: "rent",
          number_of_deductions: null,
          // Required by the collection; with use_transaction_amount the
          // first payment's amount is what renewals charge (U2, unchecked).
          amount_cents: toPaymobAmountCents(MIN_DONATION_PIASTRES),
          use_transaction_amount: true,
          retrial_days: PAYMOB_PLAN_RETRIAL_DAYS,
          is_active: true,
          integration: moto,
          webhook_url: `${urls.convexSiteUrl}${PAYMOB_SUBSCRIPTION_CALLBACK_PATH}`,
        });
        paymobPlanId = isObject(created) ? idText(created.id) : undefined;
        if (!paymobPlanId) throw new PaymobError("BAD_RESPONSE");
      } catch (error) {
        // The plan may have been made: look, never send it again (R4).
        const unknown =
          error instanceof PaymobError &&
          (error.code === "TEMPORARY" || error.code === "BAD_RESPONSE");
        if (!unknown) throw error;
        paymobPlanId = await findPlanOnPaymob(name, moto);
        if (!paymobPlanId) throw error;
      }
    }
    const plan: PaymobPlan = {
      paymobPlanId,
      name,
      integrationId: moto,
      intervalDays: PAYMOB_PLAN_INTERVAL_DAYS,
      useTransactionAmount: true,
    };
    // Two starts at the same moment may both get here: savePlan keeps the
    // first plan saved and hands it to both, so our table holds one plan
    // per mode. A second plan made on Paymob by the loser stays unused.
    return await ctx.runMutation(internal.paymob.plans.savePlan, {
      mode: config.mode,
      plan,
    });
  }

  /** `?page=n` lists of subscriptions, each parsed; stops at the last page. */
  async function readSubscriptionPages(
    query: string,
    each: (raw: RawSubscription) => boolean,
  ): Promise<boolean> {
    for (let n = 1; n <= PAYMOB_LIST_MAX_PAGES; n += 1) {
      const { results, hasNext } = page(
        await read("GET", `api/acceptance/subscriptions?${query}&page=${n}`),
      );
      for (const result of results) {
        if (!each(toRawSubscription(result))) return true;
      }
      if (!hasNext) return true;
    }
    return false;
  }

  /** What a refund that timed out reads back: the refunded amount, or null. */
  async function refundedNow(transactionId: string): Promise<Piastres | null> {
    try {
      return toPaymobTransaction(
        await read("GET", `api/acceptance/transactions/${transactionId}`),
      ).refundedAmount;
    } catch {
      return null;
    }
  }

  return {
    async startPayment(input) {
      return await createIntention(input, integrationIds(input.methods));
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

    ensurePlan,

    async startSubscription(input) {
      const plan = await ensurePlan();
      // Card only: wallets can't renew (plan item 15). Sent once (R4).
      const result = await createIntention(input, [config.cardIntegrationId], {
        subscription_plan_id: Number(numericId(plan.paymobPlanId)),
      });
      return { ...result, paymobPlanId: plan.paymobPlanId };
    },

    async getSubscription(id) {
      return await getOwnedSubscription(id);
    },

    async findSubscriptionByTransaction(transactionId) {
      const id = numericId(transactionId);
      const planIds = await ourPlanIds();
      let match: RawSubscription | undefined;
      // `transaction` is the filter the collection names (unchecked, U3);
      // the match is checked here too, in case Paymob ignores it.
      await readSubscriptionPages(`transaction=${id}`, (raw) => {
        if (raw.initialTransactionId !== id) return true;
        match = raw;
        return false;
      });
      if (!match) return null;
      const subscription = owned(match, planIds);
      if (!subscription) throw new PaymobError("NOT_OURS");
      return subscription;
    },

    async listPlanSubscriptions(paymobPlanId) {
      const id = numericId(paymobPlanId);
      const planIds = await ourPlanIds();
      if (!planIds.has(id)) throw new PaymobError("NOT_OURS");
      const subscriptions: PaymobSubscription[] = [];
      // `plan_id` is the filter the collection names (unchecked); anything
      // on another plan or of another mode is left out here as well.
      const complete = await readSubscriptionPages(`plan_id=${id}`, (raw) => {
        const subscription = owned(raw, planIds);
        if (subscription && subscription.paymobPlanId === id) {
          subscriptions.push(subscription);
        }
        return true;
      });
      return { subscriptions, complete };
    },

    async listSubscriptionTransactions(id) {
      const { id: subscriptionId } = await getOwnedSubscription(id);
      const all: PaymobTransaction[] = [];
      for (let n = 1; n <= PAYMOB_LIST_MAX_PAGES; n += 1) {
        const { results, hasNext } = page(
          await read(
            "GET",
            `api/acceptance/subscriptions/${subscriptionId}/transactions?page=${n}`,
          ),
        );
        all.push(...results.map(toPaymobTransaction));
        if (!hasNext) break;
      }
      return all.sort((a, b) => b.createdAt - a.createdAt);
    },

    async cancel(id) {
      const subscription = await getOwnedSubscription(id);
      // Looked up first: a cancelled subscription is never sent again.
      if (subscription.state === "canceled") return { outcome: "canceled" };
      try {
        await sendOnce(
          "POST",
          `api/acceptance/subscriptions/${subscription.id}/cancel`,
        );
      } catch (error) {
        if (!(error instanceof PaymobError) || error.code !== "TEMPORARY") {
          throw error;
        }
        // Not sent again (R4): read what happened instead.
        try {
          const after = await getOwnedSubscription(subscription.id);
          if (after.state === "canceled") return { outcome: "canceled" };
        } catch {
          // Still unknown.
        }
        return { outcome: "uncertain" };
      }
      return { outcome: "canceled" };
    },

    async refund({ transactionId, amount }) {
      const id = numericId(transactionId);
      if (amount <= 0n) throw new PaymobError("REJECTED");
      // Checked before anything is sent: ours, paid, and enough left.
      const paid = toPaymobTransaction(
        await read("GET", `api/acceptance/transactions/${id}`),
      );
      if (
        paid.integrationId === undefined ||
        !modeIntegrationIds().has(paid.integrationId)
      ) {
        throw new PaymobError("NOT_OURS");
      }
      if (
        !paid.success ||
        paid.pending ||
        paid.isVoided ||
        paid.isChild ||
        amount > paid.amount - paid.refundedAmount
      ) {
        // Refused here, so nothing goes to Paymob.
        throw new PaymobError("REJECTED");
      }
      // The answer was lost: never resent, the refunded amount read instead.
      const uncertain = async (): Promise<RefundResult> => ({
        outcome: "uncertain",
        refundedBefore: paid.refundedAmount,
        refundedNow: await refundedNow(id),
      });
      let status: number;
      let json: unknown;
      try {
        // Sent once, never again (R4): Hakimy's retry after a timeout is
        // what this must not do.
        ({ status, json } = await send(
          "POST",
          "api/acceptance/void_refund/refund",
          `Token ${config.secretKey}`,
          {
            transaction_id: Number(id),
            amount_cents: toPaymobAmountCents(amount),
          },
        ));
      } catch (error) {
        if (error instanceof PaymobError && error.code === "TEMPORARY") {
          return await uncertain();
        }
        throw error;
      }
      // A 429 or 5xx: Paymob may have acted before failing.
      if (status === 429 || status >= 500) return await uncertain();
      ok(status);
      // A 2xx we can't read: money may have moved.
      if (!isObject(json) || typeof json.success !== "boolean") {
        return await uncertain();
      }
      const refundTransactionId = idText(json.id);
      const pending = json.pending === true;
      if (!json.success && !pending) {
        return { outcome: "declined", refundTransactionId };
      }
      if (!refundTransactionId) return await uncertain();
      return { outcome: "refunded", refundTransactionId, pending };
    },
  };
}
