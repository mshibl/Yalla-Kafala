import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction, internalQuery } from "../_generated/server";
import { MIN_DONATION_PIASTRES } from "../lib/money";
import { newDonationReference, randomHex } from "../lib/reference";
import { getPaymobClient } from "./client";
import { PAYMOB_TIMEOUT_MS, PAYMOB_TRANSACTION_CALLBACK_PATH } from "./config";
import {
  type FakeTransactionFields,
  signedTransactionCallback,
} from "./fakeCallbacks";
import { assertFakeMode } from "./fakeState";
import {
  fakeMethodValidator,
  fakeTransactionFieldsValidator,
} from "./fakeValidators";

// What `pnpm paymob:simulate` runs (scripts/paymob-simulate.ts, YKPAY-8):
// the things Paymob does that our site doesn't ask for. Every function
// starts with assertFakeMode, so none does anything unless PAYMOB_MODE is
// `fake` (and live refuses `fake`). Delivery (lose, delay, hold, release,
// repeat) and failing the next client call live in fakeDelivery.ts and
// fake.ts; the script calls those directly. See convex/paymob/README.md.
//
// Amounts come in as whole piastres in a JS number (the script can't pass
// a bigint through `convex run`) and are turned into bigints here.

/** A placeholder donor: the fake drops it, and it names no one. */
const PLACEHOLDER_DONOR = {
  firstName: "Fake",
  lastName: "Donor",
  email: "donor@example.invalid",
  phoneNumber: "01000000000",
};

function piastres(amount: number): bigint {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error("PAYMOB_FAKE_BAD_AMOUNT");
  }
  return BigInt(amount);
}

type Resolved = {
  intentionId?: string;
  clientSecret?: string;
  transactionId?: string;
  subscriptionId?: string;
};

const targetArgs = {
  reference: v.optional(v.string()),
  subscriptionId: v.optional(v.string()),
  transactionId: v.optional(v.string()),
};

/**
 * What a donation reference, subscription or transaction ID points at in
 * the fake: the intention, its last paid payment, and its subscription.
 */
export const resolve = internalQuery({
  args: targetArgs,
  returns: v.object({
    intentionId: v.optional(v.string()),
    clientSecret: v.optional(v.string()),
    transactionId: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
  }),
  handler: async (ctx, { reference, subscriptionId, transactionId }) => {
    assertFakeMode();
    let intentionId: string | undefined;
    let clientSecret: string | undefined;
    let txId = transactionId;
    let subId = subscriptionId;
    if (reference) {
      const intention = await ctx.db
        .query("paymobFakeIntentions")
        .withIndex("by_reference", (q) => q.eq("reference", reference))
        .order("desc")
        .first();
      intentionId = intention?.intentionId;
      clientSecret = intention?.clientSecret;
      if (!txId) {
        const rows = await ctx.db
          .query("paymobFakeTransactions")
          .withIndex("by_reference_created", (q) =>
            q.eq("reference", reference),
          )
          .order("desc")
          .take(50);
        txId = rows.find((row) => row.success && !row.isRefund)?.transactionId;
      }
    }
    if (txId && !subId) {
      const tx = await ctx.db
        .query("paymobFakeTransactions")
        .withIndex("by_transaction", (q) => q.eq("transactionId", txId))
        .first();
      subId = tx?.subscriptionId;
      if (!subId) {
        const sub = await ctx.db
          .query("paymobFakeSubscriptions")
          .withIndex("by_initial_transaction", (q) =>
            q.eq("initialTransactionId", txId),
          )
          .first();
        subId = sub?.subscriptionId;
      }
    }
    return {
      intentionId,
      clientSecret,
      transactionId: txId,
      subscriptionId: subId,
    };
  },
});

/**
 * Starts a fake checkout through the client (as the donate page will):
 * one-time by card and wallet, or a monthly gift by card. Returns the new
 * reference and the fake checkout page to open.
 */
export const checkout = internalAction({
  args: {
    amountPiastres: v.number(),
    monthly: v.optional(v.boolean()),
    redirectionUrl: v.optional(v.string()),
  },
  returns: v.object({
    reference: v.string(),
    intentionId: v.string(),
    checkoutUrl: v.string(),
  }),
  handler: async (ctx, { amountPiastres, monthly, redirectionUrl }) => {
    assertFakeMode();
    const amount = piastres(amountPiastres);
    if (amount < MIN_DONATION_PIASTRES) {
      throw new Error("PAYMOB_FAKE_BELOW_MINIMUM");
    }
    const reference = newDonationReference();
    const input = {
      reference,
      amount,
      itemName: "Yalla Kafala donation",
      donor: PLACEHOLDER_DONOR,
      redirectionUrl: redirectionUrl ?? "http://localhost:3000/en/donate",
    };
    const paymob = getPaymobClient(ctx);
    const started =
      monthly === true
        ? await paymob.startSubscription(input)
        : await paymob.startPayment({ ...input, methods: ["card", "wallet"] });
    return {
      reference,
      intentionId: started.intentionId,
      checkoutUrl: started.checkoutUrl,
    };
  },
});

/** Pays, declines or leaves a reference's checkout without the page. */
export const pay = internalAction({
  args: {
    reference: v.string(),
    outcome: v.union(
      v.literal("paid"),
      v.literal("declined"),
      v.literal("left"),
    ),
    method: v.optional(fakeMethodValidator),
  },
  returns: v.union(v.null(), fakeTransactionFieldsValidator),
  handler: async (
    ctx,
    { reference, outcome, method },
  ): Promise<FakeTransactionFields | null> => {
    assertFakeMode();
    const target: Resolved = await ctx.runQuery(
      internal.paymob.simulate.resolve,
      { reference },
    );
    if (!target.intentionId || !target.clientSecret) {
      throw new Error("PAYMOB_FAKE_NO_CHECKOUT");
    }
    const played: {
      redirectionUrl: string;
      transaction: FakeTransactionFields | null;
    } | null = await ctx.runMutation(internal.paymob.fake.playCheckout, {
      intentionId: target.intentionId,
      clientSecret: target.clientSecret,
      outcome,
      method: method ?? "card",
    });
    if (!played) throw new Error("PAYMOB_FAKE_CHECKOUT_CLOSED");
    return played.transaction;
  },
});

/** A monthly renewal, paid or (with `decline`) failed. */
export const renew = internalAction({
  args: {
    reference: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
    decline: v.optional(v.boolean()),
    subscriptionOnly: v.optional(v.boolean()),
  },
  returns: v.object({
    transactionId: v.string(),
    success: v.boolean(),
    amountPiastres: v.int64(),
  }),
  handler: async (
    ctx,
    { reference, subscriptionId, decline, subscriptionOnly },
  ): Promise<{
    transactionId: string;
    success: boolean;
    amountPiastres: bigint;
  }> => {
    assertFakeMode();
    const resolved = await ctx.runQuery(internal.paymob.simulate.resolve, {
      reference,
      subscriptionId,
    });
    if (!resolved.subscriptionId) {
      throw new Error("PAYMOB_FAKE_NO_SUBSCRIPTION");
    }
    return await ctx.runMutation(internal.paymob.fake.renew, {
      subscriptionId: resolved.subscriptionId,
      decline: decline === true,
      subscriptionOnly,
    });
  },
});

/**
 * A refund made by hand in Paymob's dashboard, not by our site: the whole
 * amount left, or `amountPiastres` of it. Its callback is the only way our
 * site hears of it.
 */
export const refund = internalAction({
  args: {
    reference: v.optional(v.string()),
    transactionId: v.optional(v.string()),
    amountPiastres: v.optional(v.number()),
  },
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
  handler: async (
    ctx,
    { reference, transactionId, amountPiastres },
  ): Promise<
    | {
        ok: true;
        refundTransactionId: string;
        amountPiastres: bigint;
        refundedPiastres: bigint;
        paidPiastres: bigint;
      }
    | { ok: false }
  > => {
    assertFakeMode();
    const resolved = await ctx.runQuery(internal.paymob.simulate.resolve, {
      reference,
      transactionId,
    });
    if (!resolved.transactionId) throw new Error("PAYMOB_FAKE_NO_TRANSACTION");
    return await ctx.runMutation(internal.paymob.fake.refundTransaction, {
      transactionId: resolved.transactionId,
      amountPiastres:
        amountPiastres === undefined ? undefined : piastres(amountPiastres),
    });
  },
});

/** A monthly gift cancelled in Paymob's dashboard (queues "canceled"). */
export const cancel = internalAction({
  args: {
    reference: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
  },
  returns: v.boolean(),
  handler: async (ctx, { reference, subscriptionId }): Promise<boolean> => {
    assertFakeMode();
    const resolved = await ctx.runQuery(internal.paymob.simulate.resolve, {
      reference,
      subscriptionId,
    });
    if (!resolved.subscriptionId) {
      throw new Error("PAYMOB_FAKE_NO_SUBSCRIPTION");
    }
    return await ctx.runMutation(internal.paymob.fake.cancelSubscription, {
      subscriptionId: resolved.subscriptionId,
    });
  },
});

/**
 * A monthly gift suspended (or, with `resume`, resumed) in Paymob's
 * dashboard (queues "suspended" or "resumed"). With `lose` first, only the
 * daily check sees it (plan item 14).
 */
export const suspend = internalAction({
  args: {
    reference: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
    resume: v.optional(v.boolean()),
  },
  returns: v.boolean(),
  handler: async (
    ctx,
    { reference, subscriptionId, resume },
  ): Promise<boolean> => {
    assertFakeMode();
    const resolved = await ctx.runQuery(internal.paymob.simulate.resolve, {
      reference,
      subscriptionId,
    });
    if (!resolved.subscriptionId) {
      throw new Error("PAYMOB_FAKE_NO_SUBSCRIPTION");
    }
    return await ctx.runMutation(
      internal.paymob.fake.setSubscriptionSuspended,
      {
        subscriptionId: resolved.subscriptionId,
        resume: resume === true,
      },
    );
  },
});

/**
 * A subscription on our plan that no gift knows, with no callback: the
 * daily check must find and alert it (plan item 14).
 */
export const stranger = internalAction({
  args: { amountPiastres: v.optional(v.number()) },
  returns: v.object({ subscriptionId: v.string(), transactionId: v.string() }),
  handler: async (
    ctx,
    { amountPiastres },
  ): Promise<{ subscriptionId: string; transactionId: string }> => {
    assertFakeMode();
    return await ctx.runMutation(internal.paymob.fake.strangerSubscription, {
      amountPiastres:
        amountPiastres === undefined
          ? MIN_DONATION_PIASTRES
          : piastres(amountPiastres),
    });
  },
});

/**
 * Posts a transaction callback signed with a wrong secret to our route
 * and returns the status (the route must refuse it, R1). Uses the
 * reference's last payment, or the given transaction.
 */
export const badSignature = internalAction({
  args: {
    reference: v.optional(v.string()),
    transactionId: v.optional(v.string()),
  },
  returns: v.number(),
  handler: async (ctx, { reference, transactionId }): Promise<number> => {
    assertFakeMode();
    const resolved = await ctx.runQuery(internal.paymob.simulate.resolve, {
      reference,
      transactionId,
    });
    if (!resolved.transactionId) throw new Error("PAYMOB_FAKE_NO_TRANSACTION");
    const row = await ctx.runQuery(internal.paymob.fake.readTransaction, {
      transactionId: resolved.transactionId,
    });
    if (!row) throw new Error("PAYMOB_FAKE_NO_TRANSACTION");
    const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
    if (!site) throw new Error("CONVEX_SITE_URL is not set");
    const signed = await signedTransactionCallback(row, randomHex(32));
    const url = new URL(site + PAYMOB_TRANSACTION_CALLBACK_PATH);
    url.searchParams.set("hmac", signed.hmac);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(signed.body),
        signal: AbortSignal.timeout(PAYMOB_TIMEOUT_MS),
      });
      return response.status;
    } catch {
      return 0;
    }
  },
});

/** The fake's recent rows: IDs, states and amounts only, no secrets. */
export const overview = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    assertFakeMode();
    const take = Math.min(Math.max(Math.trunc(limit ?? 10), 1), 100);
    const intentions = await ctx.db
      .query("paymobFakeIntentions")
      .order("desc")
      .take(take);
    const transactions = await ctx.db
      .query("paymobFakeTransactions")
      .order("desc")
      .take(take);
    const subscriptions = await ctx.db
      .query("paymobFakeSubscriptions")
      .order("desc")
      .take(take);
    return {
      intentions: intentions.map((row) => ({
        intentionId: row.intentionId,
        kind: row.kind,
        reference: row.reference,
        amountPiastres: row.amountPiastres,
        state: row.state,
        transactionId: row.transactionId,
      })),
      transactions: transactions.map((row) => ({
        transactionId: row.transactionId,
        reference: row.reference,
        amountPiastres: row.amountPiastres,
        success: row.success,
        sourceType: row.sourceType,
        refundedPiastres: row.refundedPiastres,
        isRefund: row.isRefund,
        parentTransactionId: row.parentTransactionId,
        subscriptionId: row.subscriptionId,
      })),
      subscriptions: subscriptions.map((row) => ({
        subscriptionId: row.subscriptionId,
        state: row.state,
        amountPiastres: row.amountPiastres,
        initialTransactionId: row.initialTransactionId,
        nextBillingAt: row.nextBillingAt,
      })),
    };
  },
});
