import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import { isDonationReference, randomHex } from "../lib/reference";
import { DONATION_CURRENCY, type Piastres } from "../lib/money";
import type {
  CallbackUrls,
  PaymobClient,
  PaymobCtx,
  PaymobPlan,
  PaymobSubscription,
  PaymobTransaction,
  StartPaymentResult,
  StartSubscriptionInput,
} from "./client";
import { ITEM_NAME_MAX, PAYMOB_PLAN_INTERVAL_DAYS } from "./config";
import { PaymobError, type PaymobErrorCode } from "./errors";
import {
  FAKE_CARD_INTEGRATION_ID,
  FAKE_CHECKOUT_PATH,
  FAKE_MOTO_INTEGRATION_ID,
  FAKE_PLAN_ID,
  FAKE_PLAN_NAME,
  FAKE_WALLET_INTEGRATION_ID,
  type FakeTransactionFields,
} from "./fakeCallbacks";
import { queueFakeCallback } from "./fakeDelivery";
import { assertFakeMode, nextFakeId } from "./fakeState";
import {
  type FakeClientMethod,
  fakeClientMethodValidator,
  fakeMethodValidator,
  fakeTransactionFieldsValidator,
  paymobErrorCodeValidator,
} from "./fakeValidators";

// The fake Paymob client (YKPAY plan item 6, YKPAY-8): chosen by
// getPaymobClient only when PAYMOB_MODE is `fake`, behind the same
// PaymobClient interface as real.ts. It makes no network call at all: every
// answer comes from the fake's tables in Convex (`paymobFake*`), which the
// fake checkout page (fakeCheckout.ts) and `pnpm paymob:simulate`
// (simulate.ts) change. Events it plays queue signed callbacks to our own
// routes (fakeDelivery.ts). It records no donor detail: the donor passed to
// startPayment is dropped.
//
// A failure for the next call can be queued (failNextCall). With
// `afterEffect`, a call that starts a payment, refunds or cancels acts first
// and then loses its answer, like a timeout after Paymob acted (R4).

const DAY_MS = 24 * 60 * 60 * 1000;
const RENEWAL_MS = PAYMOB_PLAN_INTERVAL_DAYS * DAY_MS;

/** Where the fake sends the donor instead of Paymob's checkout. */
export function fakeCheckoutUrl(
  convexSiteUrl: string,
  intentionId: string,
  clientSecret: string,
): string {
  const url = new URL(convexSiteUrl + FAKE_CHECKOUT_PATH);
  url.searchParams.set("intention", intentionId);
  url.searchParams.set("secret", clientSecret);
  return url.toString();
}

/** The fake's shared plan, as ensurePlan returns it. */
export const FAKE_PLAN: PaymobPlan = {
  paymobPlanId: FAKE_PLAN_ID,
  name: FAKE_PLAN_NAME,
  integrationId: FAKE_MOTO_INTEGRATION_ID,
  intervalDays: PAYMOB_PLAN_INTERVAL_DAYS,
  useTransactionAmount: true,
};

type TransactionRow = Doc<"paymobFakeTransactions">;
type SubscriptionRow = Doc<"paymobFakeSubscriptions">;

/** A fake transaction as the client returns it. */
export function toFakeTransaction(row: TransactionRow): PaymobTransaction {
  return {
    id: row.transactionId,
    success: row.success,
    pending: row.pending,
    amount: row.amountPiastres,
    currency: DONATION_CURRENCY,
    isVoided: row.isVoided,
    isRefunded: row.refundedPiastres > 0n,
    refundedAmount: row.refundedPiastres,
    isChild: row.isRefund,
    createdAt: row.createdAt,
    reference: row.reference,
    paymobOrderId: row.paymobOrderId,
    integrationId: row.integrationId,
    sourceType: row.sourceType,
  };
}

function day(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** A fake subscription as the client returns it. */
export function toFakeSubscription(row: SubscriptionRow): PaymobSubscription {
  return {
    id: row.subscriptionId,
    state: row.state,
    paymobPlanId: row.paymobPlanId,
    integrationId: row.integrationId,
    amount: row.amountPiastres,
    initialTransactionId: row.initialTransactionId,
    startsAt: day(row.startsAt),
    nextBilling:
      row.nextBillingAt === undefined ? undefined : day(row.nextBillingAt),
  };
}

/** The transaction fields of a row, for a callback snapshot. */
function fieldsOf(row: TransactionRow): FakeTransactionFields {
  return {
    transactionId: row.transactionId,
    paymobOrderId: row.paymobOrderId,
    reference: row.reference,
    amountPiastres: row.amountPiastres,
    success: row.success,
    pending: row.pending,
    sourceType: row.sourceType,
    integrationId: row.integrationId,
    refundedPiastres: row.refundedPiastres,
    isVoided: row.isVoided,
    isRefund: row.isRefund,
    parentTransactionId: row.parentTransactionId,
    createdAt: row.createdAt,
  };
}

function numericId(id: string): string {
  if (!/^\d{1,15}$/.test(id)) throw new PaymobError("BAD_ID");
  return id;
}

export function fakePaymobClient(
  ctx: PaymobCtx,
  urls: CallbackUrls,
): PaymobClient {
  /** Records the call; returns a queued failure for it, if any. */
  async function record(
    method: FakeClientMethod,
  ): Promise<{ code: PaymobErrorCode; afterEffect: boolean } | null> {
    return await ctx.runMutation(internal.paymob.fake.recordCall, { method });
  }

  /** Records the call and throws a queued failure at once. */
  async function call(method: FakeClientMethod): Promise<void> {
    const failure = await record(method);
    if (failure) throw new PaymobError(failure.code);
  }

  async function subscriptionRow(id: string): Promise<SubscriptionRow> {
    const row = await ctx.runQuery(internal.paymob.fake.readSubscription, {
      subscriptionId: numericId(id),
    });
    if (!row) throw new PaymobError("NOT_FOUND");
    if (row.paymobPlanId !== FAKE_PLAN_ID) throw new PaymobError("NOT_OURS");
    return row;
  }

  async function open(
    method: "startPayment" | "startSubscription",
    input: StartSubscriptionInput,
    methods: ("card" | "wallet")[],
    paymobPlanId?: string,
  ): Promise<StartPaymentResult> {
    const failure = await record(method);
    if (failure && !failure.afterEffect) throw new PaymobError(failure.code);
    if (!isDonationReference(input.reference)) throw new PaymobError("BAD_ID");
    if (input.amount <= 0n) throw new PaymobError("REJECTED");
    if (methods.length === 0) throw new PaymobError("BAD_ID");
    const opened = await ctx.runMutation(internal.paymob.fake.openIntention, {
      kind: method === "startPayment" ? "payment" : "subscription",
      reference: input.reference,
      amountPiastres: input.amount,
      methods: [...new Set(methods)],
      itemName: input.itemName.slice(0, ITEM_NAME_MAX),
      redirectionUrl: input.redirectionUrl,
      paymobPlanId,
    });
    // The intention exists, but its answer is "lost" (R4).
    if (failure) throw new PaymobError(failure.code);
    return {
      intentionId: opened.intentionId,
      paymobOrderId: opened.paymobOrderId,
      checkoutUrl: fakeCheckoutUrl(
        urls.convexSiteUrl,
        opened.intentionId,
        opened.clientSecret,
      ),
    };
  }

  async function ensurePlan(): Promise<PaymobPlan> {
    await call("ensurePlan");
    await ctx.runMutation(internal.paymob.fake.ensurePlanRow, {});
    return FAKE_PLAN;
  }

  return {
    async startPayment(input) {
      return await open("startPayment", input, [...input.methods]);
    },

    async getTransaction(id) {
      await call("getTransaction");
      const row = await ctx.runQuery(internal.paymob.fake.readTransaction, {
        transactionId: numericId(id),
      });
      if (!row) throw new PaymobError("NOT_FOUND");
      return toFakeTransaction(row);
    },

    async lookUpByReference(reference) {
      await call("lookUpByReference");
      if (!isDonationReference(reference)) throw new PaymobError("BAD_ID");
      const row = await ctx.runQuery(internal.paymob.fake.lastByReference, {
        reference,
      });
      return row ? toFakeTransaction(row) : null;
    },

    async lookUpByOrderId(paymobOrderId) {
      await call("lookUpByOrderId");
      const row = await ctx.runQuery(internal.paymob.fake.lastByOrder, {
        paymobOrderId: numericId(paymobOrderId),
      });
      return row ? toFakeTransaction(row) : null;
    },

    ensurePlan,

    async startSubscription(input) {
      const plan = await ensurePlan();
      // Card only: wallets can't renew (plan item 15).
      const result = await open(
        "startSubscription",
        input,
        ["card"],
        plan.paymobPlanId,
      );
      return { ...result, paymobPlanId: plan.paymobPlanId };
    },

    async getSubscription(id) {
      await call("getSubscription");
      return toFakeSubscription(await subscriptionRow(id));
    },

    async findSubscriptionByTransaction(transactionId) {
      await call("findSubscriptionByTransaction");
      const row = await ctx.runQuery(
        internal.paymob.fake.subscriptionByInitialTransaction,
        { transactionId: numericId(transactionId) },
      );
      if (!row) return null;
      if (row.paymobPlanId !== FAKE_PLAN_ID) throw new PaymobError("NOT_OURS");
      return toFakeSubscription(row);
    },

    async listPlanSubscriptions(paymobPlanId) {
      await call("listPlanSubscriptions");
      if (numericId(paymobPlanId) !== FAKE_PLAN_ID) {
        throw new PaymobError("NOT_OURS");
      }
      const rows = await ctx.runQuery(internal.paymob.fake.planSubscriptions, {
        paymobPlanId,
      });
      return {
        subscriptions: rows.map(toFakeSubscription),
        complete: rows.length < PLAN_SUBSCRIPTIONS_MAX,
      };
    },

    async listSubscriptionTransactions(id) {
      await call("listSubscriptionTransactions");
      const sub = await subscriptionRow(id);
      const rows = await ctx.runQuery(
        internal.paymob.fake.subscriptionTransactions,
        { subscriptionId: sub.subscriptionId },
      );
      return rows.map(toFakeTransaction);
    },

    async cancel(id) {
      const failure = await record("cancel");
      if (failure && !failure.afterEffect) {
        // Sent once and the answer lost before Paymob acted: still unknown.
        if (failure.code === "TEMPORARY") return { outcome: "uncertain" };
        throw new PaymobError(failure.code);
      }
      const sub = await subscriptionRow(id);
      if (sub.state === "canceled") return { outcome: "canceled" };
      await ctx.runMutation(internal.paymob.fake.cancelSubscription, {
        subscriptionId: sub.subscriptionId,
      });
      // Cancelled, but the answer and the read-back were "lost".
      if (failure) return { outcome: "uncertain" };
      return { outcome: "canceled" };
    },

    async refund({ transactionId, amount }) {
      const failure = await record("refund");
      const id = numericId(transactionId);
      if (amount <= 0n) throw new PaymobError("REJECTED");
      const paid = await ctx.runQuery(internal.paymob.fake.readTransaction, {
        transactionId: id,
      });
      if (!paid) throw new PaymobError("NOT_FOUND");
      if (failure && !failure.afterEffect) {
        // The refund POST "timed out" before Paymob acted: never resent.
        if (failure.code === "TEMPORARY") {
          return {
            outcome: "uncertain",
            refundedBefore: paid.refundedPiastres,
            refundedNow: paid.refundedPiastres,
          };
        }
        throw new PaymobError(failure.code);
      }
      const done = await ctx.runMutation(
        internal.paymob.fake.refundTransaction,
        {
          transactionId: id,
          amountPiastres: amount,
        },
      );
      if (!done.ok) throw new PaymobError("REJECTED");
      if (failure) {
        // Refunded, but the answer and the first read-back were "lost".
        return {
          outcome: "uncertain",
          refundedBefore: paid.refundedPiastres,
          refundedNow: null,
        };
      }
      return {
        outcome: "refunded",
        refundTransactionId: done.refundTransactionId,
        pending: false,
      };
    },
  };
}

/** The most subscriptions one listPlanSubscriptions returns. */
const PLAN_SUBSCRIPTIONS_MAX = 1000;

// ---- Calls and queued failures ----

/**
 * Records one fake call and, if a failure is queued for it (the oldest for
 * this method or for any method), uses it up and returns it.
 */
export const recordCall = internalMutation({
  args: { method: fakeClientMethodValidator },
  returns: v.union(
    v.object({ code: paymobErrorCodeValidator, afterEffect: v.boolean() }),
    v.null(),
  ),
  handler: async (ctx, { method }) => {
    assertFakeMode();
    const queued = await ctx.db
      .query("paymobFakeFailures")
      .withIndex("by_created")
      .take(50);
    const failure = queued.find((f) => !f.method || f.method === method);
    if (failure) await ctx.db.delete(failure._id);
    await ctx.db.insert("paymobFakeCalls", {
      method,
      failedWith: failure?.code,
      time: Date.now(),
    });
    return failure
      ? { code: failure.code, afterEffect: failure.afterEffect }
      : null;
  },
});

/**
 * Makes the next fake call (of `method`, or any) fail with `code`. With
 * `afterEffect`, a start, refund or cancel acts first, then loses its answer.
 */
export const failNextCall = internalMutation({
  args: {
    code: paymobErrorCodeValidator,
    method: v.optional(fakeClientMethodValidator),
    afterEffect: v.optional(v.boolean()),
  },
  returns: v.null(),
  handler: async (ctx, { code, method, afterEffect }) => {
    assertFakeMode();
    await ctx.db.insert("paymobFakeFailures", {
      code,
      method,
      afterEffect: afterEffect === true,
      createdAt: Date.now(),
    });
    return null;
  },
});

/** The latest fake calls, newest first (method and failure code only). */
export const recentCalls = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    assertFakeMode();
    const rows = await ctx.db
      .query("paymobFakeCalls")
      .withIndex("by_time")
      .order("desc")
      .take(Math.min(Math.max(1, Math.floor(limit ?? 20)), 200));
    return rows.map((row) => ({
      method: row.method,
      failedWith: row.failedWith ?? null,
      time: new Date(row.time).toISOString(),
    }));
  },
});

// ---- What the fake plays ----

/** The fake's plan as a `paymobPlans` row (mode `fake`), made once. */
export const ensurePlanRow = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    assertFakeMode();
    await savePlanRow(ctx);
    return null;
  },
});

async function savePlanRow(ctx: MutationCtx): Promise<void> {
  const existing = await ctx.db
    .query("paymobPlans")
    .withIndex("by_paymob_plan", (q) => q.eq("paymobPlanId", FAKE_PLAN_ID))
    .first();
  if (existing) return;
  await ctx.db.insert("paymobPlans", {
    mode: "fake",
    paymobPlanId: FAKE_PLAN.paymobPlanId,
    name: FAKE_PLAN.name,
    integrationId: FAKE_PLAN.integrationId,
    intervalDays: FAKE_PLAN.intervalDays,
    useTransactionAmount: FAKE_PLAN.useTransactionAmount,
    createdAt: Date.now(),
  });
}

/** Opens a checkout: an intention and its Paymob-like order ID. */
export const openIntention = internalMutation({
  args: {
    kind: v.union(v.literal("payment"), v.literal("subscription")),
    reference: v.string(),
    amountPiastres: v.int64(),
    methods: v.array(fakeMethodValidator),
    itemName: v.string(),
    redirectionUrl: v.string(),
    paymobPlanId: v.optional(v.string()),
  },
  returns: v.object({
    intentionId: v.string(),
    clientSecret: v.string(),
    paymobOrderId: v.string(),
  }),
  handler: async (ctx, args) => {
    assertFakeMode();
    const intentionId = `pi_fake_${await nextFakeId(ctx)}`;
    const paymobOrderId = await nextFakeId(ctx);
    const clientSecret = `fake_csk_${randomHex(24)}`;
    await ctx.db.insert("paymobFakeIntentions", {
      ...args,
      intentionId,
      clientSecret,
      paymobOrderId,
      state: "open",
      createdAt: Date.now(),
    });
    return { intentionId, clientSecret, paymobOrderId };
  },
});

/** An open intention for the checkout page, checked against its secret. */
export const checkoutIntention = internalQuery({
  args: { intentionId: v.string(), clientSecret: v.string() },
  handler: async (ctx, { intentionId, clientSecret }) => {
    assertFakeMode();
    const row = await ctx.db
      .query("paymobFakeIntentions")
      .withIndex("by_intention", (q) => q.eq("intentionId", intentionId))
      .first();
    if (!row || row.clientSecret !== clientSecret) return null;
    return {
      kind: row.kind,
      amountPiastres: row.amountPiastres,
      methods: row.methods,
      itemName: row.itemName,
      state: row.state,
    };
  },
});

async function insertTransaction(
  ctx: MutationCtx,
  fields: Omit<FakeTransactionFields, "transactionId" | "createdAt"> & {
    subscriptionId?: string;
  },
): Promise<TransactionRow> {
  const transactionId = await nextFakeId(ctx);
  const id = await ctx.db.insert("paymobFakeTransactions", {
    ...fields,
    transactionId,
    createdAt: Date.now(),
  });
  const row = await ctx.db.get(id);
  if (!row) throw new Error("PAYMOB_FAKE_TRANSACTION_MISSING");
  return row;
}

/**
 * The fake checkout's outcome. `paid` or `declined` makes a transaction
 * and queues its callback; a paid subscription checkout also opens the
 * subscription and queues "Subscription Created". `left` changes the
 * intention only: Paymob sends nothing for an abandoned checkout. Returns
 * where to send the donor, or null when the intention isn't open (a second
 * press charges nothing).
 */
export const playCheckout = internalMutation({
  args: {
    intentionId: v.string(),
    clientSecret: v.string(),
    outcome: v.union(
      v.literal("paid"),
      v.literal("declined"),
      v.literal("left"),
    ),
    method: fakeMethodValidator,
  },
  returns: v.union(
    v.null(),
    v.object({
      redirectionUrl: v.string(),
      transaction: v.union(v.null(), fakeTransactionFieldsValidator),
    }),
  ),
  handler: async (ctx, { intentionId, clientSecret, outcome, method }) => {
    assertFakeMode();
    const intention = await ctx.db
      .query("paymobFakeIntentions")
      .withIndex("by_intention", (q) => q.eq("intentionId", intentionId))
      .first();
    if (
      !intention ||
      intention.clientSecret !== clientSecret ||
      intention.state !== "open" ||
      !intention.methods.includes(method)
    ) {
      return null;
    }
    if (outcome === "left") {
      await ctx.db.patch(intention._id, { state: "left" });
      return { redirectionUrl: intention.redirectionUrl, transaction: null };
    }
    const success = outcome === "paid";
    const tx = await insertTransaction(ctx, {
      paymobOrderId: intention.paymobOrderId,
      reference: intention.reference,
      amountPiastres: intention.amountPiastres,
      success,
      pending: false,
      sourceType: method,
      integrationId:
        method === "wallet"
          ? FAKE_WALLET_INTEGRATION_ID
          : FAKE_CARD_INTEGRATION_ID,
      refundedPiastres: 0n,
      isVoided: false,
      isRefund: false,
    });
    await ctx.db.patch(intention._id, {
      state: success ? "paid" : "declined",
      transactionId: tx.transactionId,
    });
    await queueFakeCallback(ctx, {
      kind: "transaction",
      transaction: fieldsOf(tx),
    });
    if (success && intention.kind === "subscription") {
      const subscriptionId = await nextFakeId(ctx);
      const now = Date.now();
      await ctx.db.insert("paymobFakeSubscriptions", {
        subscriptionId,
        paymobPlanId: intention.paymobPlanId ?? FAKE_PLAN_ID,
        integrationId: FAKE_MOTO_INTEGRATION_ID,
        state: "active",
        amountPiastres: intention.amountPiastres,
        initialTransactionId: tx.transactionId,
        startsAt: now,
        nextBillingAt: now + RENEWAL_MS,
        createdAt: now,
      });
      await ctx.db.patch(tx._id, { subscriptionId });
      await queueFakeCallback(ctx, {
        kind: "subscription",
        subscriptionId,
        trigger: "Subscription Created",
        transactionId: tx.transactionId,
      });
    }
    return {
      redirectionUrl: intention.redirectionUrl,
      transaction: fieldsOf(tx),
    };
  },
});

/**
 * A renewal: the fake charges the subscription its amount (declined when
 * `decline`) and queues the subscription callback and, unless
 * `subscriptionOnly`, the transaction callback (U4: whether Paymob sends
 * both is unchecked, so the fake can do either).
 */
export const renew = internalMutation({
  args: {
    subscriptionId: v.string(),
    decline: v.boolean(),
    subscriptionOnly: v.optional(v.boolean()),
  },
  returns: v.object({
    transactionId: v.string(),
    success: v.boolean(),
    amountPiastres: v.int64(),
  }),
  handler: async (ctx, { subscriptionId, decline, subscriptionOnly }) => {
    assertFakeMode();
    const sub = await ctx.db
      .query("paymobFakeSubscriptions")
      .withIndex("by_subscription", (q) =>
        q.eq("subscriptionId", subscriptionId),
      )
      .first();
    if (!sub) throw new Error("PAYMOB_FAKE_NO_SUBSCRIPTION");
    if (sub.state === "canceled") throw new Error("PAYMOB_FAKE_CANCELED");
    const success = !decline;
    const tx = await insertTransaction(ctx, {
      paymobOrderId: await nextFakeId(ctx),
      amountPiastres: sub.amountPiastres,
      success,
      pending: false,
      sourceType: "card",
      integrationId: FAKE_MOTO_INTEGRATION_ID,
      refundedPiastres: 0n,
      isVoided: false,
      isRefund: false,
      subscriptionId,
    });
    if (success) {
      const from = Math.max(Date.now(), sub.nextBillingAt ?? 0);
      await ctx.db.patch(sub._id, {
        state: "active",
        nextBillingAt: from + RENEWAL_MS,
      });
    }
    await queueFakeCallback(ctx, {
      kind: "subscription",
      subscriptionId,
      trigger: success ? "Successful Transaction" : "Failed Transaction",
      transactionId: tx.transactionId,
    });
    if (subscriptionOnly !== true) {
      await queueFakeCallback(ctx, {
        kind: "transaction",
        transaction: fieldsOf(tx),
      });
    }
    return {
      transactionId: tx.transactionId,
      success,
      amountPiastres: tx.amountPiastres,
    };
  },
});

/**
 * Paymob refunding a paid transaction (from our client, or by hand in
 * "the dashboard"): a child refund transaction, the parent's refunded
 * amount raised, and the child's callback queued. Refused (`ok: false`)
 * for a missing, unpaid, voided or child transaction, or more than is left.
 */
export const refundTransaction = internalMutation({
  args: { transactionId: v.string(), amountPiastres: v.optional(v.int64()) },
  returns: v.union(
    v.object({
      ok: v.literal(true),
      refundTransactionId: v.string(),
      amountPiastres: v.int64(),
      refundedPiastres: v.int64(),
      paidPiastres: v.int64(),
    }),
    v.object({ ok: v.literal(false) }),
  ),
  handler: async (ctx, { transactionId, amountPiastres }) => {
    assertFakeMode();
    const paid = await ctx.db
      .query("paymobFakeTransactions")
      .withIndex("by_transaction", (q) => q.eq("transactionId", transactionId))
      .first();
    if (
      !paid ||
      !paid.success ||
      paid.pending ||
      paid.isVoided ||
      paid.isRefund
    ) {
      return { ok: false as const };
    }
    const left = paid.amountPiastres - paid.refundedPiastres;
    const amount: Piastres = amountPiastres ?? left;
    if (amount <= 0n || amount > left) return { ok: false as const };
    const refundedPiastres = paid.refundedPiastres + amount;
    await ctx.db.patch(paid._id, { refundedPiastres });
    const child = await insertTransaction(ctx, {
      paymobOrderId: paid.paymobOrderId,
      reference: paid.reference,
      amountPiastres: amount,
      success: true,
      pending: false,
      sourceType: paid.sourceType,
      integrationId: paid.integrationId,
      refundedPiastres: 0n,
      isVoided: false,
      isRefund: true,
      parentTransactionId: paid.transactionId,
      subscriptionId: paid.subscriptionId,
    });
    await queueFakeCallback(ctx, {
      kind: "transaction",
      transaction: fieldsOf(child),
    });
    return {
      ok: true as const,
      refundTransactionId: child.transactionId,
      amountPiastres: amount,
      refundedPiastres,
      paidPiastres: paid.amountPiastres,
    };
  },
});

/** Cancels a fake subscription for good and queues "canceled". */
export const cancelSubscription = internalMutation({
  args: { subscriptionId: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { subscriptionId }) => {
    assertFakeMode();
    const sub = await ctx.db
      .query("paymobFakeSubscriptions")
      .withIndex("by_subscription", (q) =>
        q.eq("subscriptionId", subscriptionId),
      )
      .first();
    if (!sub || sub.state === "canceled") return false;
    await ctx.db.patch(sub._id, {
      state: "canceled",
      nextBillingAt: undefined,
    });
    await queueFakeCallback(ctx, {
      kind: "subscription",
      subscriptionId,
      trigger: "canceled",
    });
    return true;
  },
});

/**
 * Suspends (or, with `resume`, resumes) a fake subscription, as Paymob's
 * dashboard can, and queues the "suspended" or "resumed" callback. Returns
 * false when it is cancelled or already in that state.
 */
export const setSubscriptionSuspended = internalMutation({
  args: { subscriptionId: v.string(), resume: v.boolean() },
  returns: v.boolean(),
  handler: async (ctx, { subscriptionId, resume }) => {
    assertFakeMode();
    const sub = await ctx.db
      .query("paymobFakeSubscriptions")
      .withIndex("by_subscription", (q) =>
        q.eq("subscriptionId", subscriptionId),
      )
      .first();
    const to = resume ? "active" : "suspended";
    if (!sub || sub.state === "canceled" || sub.state === to) return false;
    await ctx.db.patch(sub._id, { state: to });
    await queueFakeCallback(ctx, {
      kind: "subscription",
      subscriptionId,
      trigger: resume ? "resumed" : "suspended",
    });
    return true;
  },
});

/**
 * A subscription on our plan that no gift of ours knows (plan item 14):
 * a paid first payment with no reference of ours, then an active
 * subscription. No callback is queued, so only the daily check finds it.
 */
export const strangerSubscription = internalMutation({
  args: { amountPiastres: v.int64() },
  returns: v.object({ subscriptionId: v.string(), transactionId: v.string() }),
  handler: async (ctx, { amountPiastres }) => {
    assertFakeMode();
    if (amountPiastres <= 0n) throw new Error("PAYMOB_FAKE_BAD_AMOUNT");
    await savePlanRow(ctx);
    const tx = await insertTransaction(ctx, {
      paymobOrderId: await nextFakeId(ctx),
      amountPiastres,
      success: true,
      pending: false,
      sourceType: "card",
      integrationId: FAKE_CARD_INTEGRATION_ID,
      refundedPiastres: 0n,
      isVoided: false,
      isRefund: false,
    });
    const subscriptionId = await nextFakeId(ctx);
    const now = Date.now();
    await ctx.db.insert("paymobFakeSubscriptions", {
      subscriptionId,
      paymobPlanId: FAKE_PLAN_ID,
      integrationId: FAKE_MOTO_INTEGRATION_ID,
      state: "active",
      amountPiastres,
      initialTransactionId: tx.transactionId,
      startsAt: now,
      nextBillingAt: now + RENEWAL_MS,
      createdAt: now,
    });
    await ctx.db.patch(tx._id, { subscriptionId });
    return { subscriptionId, transactionId: tx.transactionId };
  },
});

// ---- Reads ----

export const readTransaction = internalQuery({
  args: { transactionId: v.string() },
  handler: async (ctx, { transactionId }) => {
    assertFakeMode();
    return await ctx.db
      .query("paymobFakeTransactions")
      .withIndex("by_transaction", (q) => q.eq("transactionId", transactionId))
      .first();
  },
});

/** The last payment (not a refund) for our reference. */
export const lastByReference = internalQuery({
  args: { reference: v.string() },
  handler: async (ctx, { reference }) => {
    assertFakeMode();
    const rows = await ctx.db
      .query("paymobFakeTransactions")
      .withIndex("by_reference_created", (q) => q.eq("reference", reference))
      .order("desc")
      .take(50);
    return rows.find((row) => !row.isRefund) ?? null;
  },
});

/** The last payment (not a refund) for Paymob's order ID. */
export const lastByOrder = internalQuery({
  args: { paymobOrderId: v.string() },
  handler: async (ctx, { paymobOrderId }) => {
    assertFakeMode();
    const rows = await ctx.db
      .query("paymobFakeTransactions")
      .withIndex("by_order_created", (q) =>
        q.eq("paymobOrderId", paymobOrderId),
      )
      .order("desc")
      .take(50);
    return rows.find((row) => !row.isRefund) ?? null;
  },
});

export const readSubscription = internalQuery({
  args: { subscriptionId: v.string() },
  handler: async (ctx, { subscriptionId }) => {
    assertFakeMode();
    return await ctx.db
      .query("paymobFakeSubscriptions")
      .withIndex("by_subscription", (q) =>
        q.eq("subscriptionId", subscriptionId),
      )
      .first();
  },
});

export const subscriptionByInitialTransaction = internalQuery({
  args: { transactionId: v.string() },
  handler: async (ctx, { transactionId }) => {
    assertFakeMode();
    return await ctx.db
      .query("paymobFakeSubscriptions")
      .withIndex("by_initial_transaction", (q) =>
        q.eq("initialTransactionId", transactionId),
      )
      .first();
  },
});

export const planSubscriptions = internalQuery({
  args: { paymobPlanId: v.string() },
  handler: async (ctx, { paymobPlanId }) => {
    assertFakeMode();
    return await ctx.db
      .query("paymobFakeSubscriptions")
      .withIndex("by_plan_created", (q) => q.eq("paymobPlanId", paymobPlanId))
      .take(PLAN_SUBSCRIPTIONS_MAX);
  },
});

/** A subscription's payments (refunds left out), newest first. */
export const subscriptionTransactions = internalQuery({
  args: { subscriptionId: v.string() },
  handler: async (ctx, { subscriptionId }) => {
    assertFakeMode();
    const rows = await ctx.db
      .query("paymobFakeTransactions")
      .withIndex("by_subscription_created", (q) =>
        q.eq("subscriptionId", subscriptionId),
      )
      .order("desc")
      .take(500);
    return rows.filter((row) => !row.isRefund);
  },
});
