import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import {
  PAYMOB_SUBSCRIPTION_CALLBACK_PATH,
  PAYMOB_TIMEOUT_MS,
  PAYMOB_TRANSACTION_CALLBACK_PATH,
} from "./config";
import {
  type FakeTransactionFields,
  type SubscriptionTrigger,
  signedSubscriptionCallback,
  signedTransactionCallback,
} from "./fakeCallbacks";
import { assertFakeMode, fakeState } from "./fakeState";
import { fakeDeliveryModeValidator } from "./fakeValidators";

// The fake's callbacks (YKPAY-8): every event the fake plays (a checkout
// paid or declined, a renewal, a refund, a cancel) queues one or more
// callbacks here. Delivery posts them, correctly signed, to this
// deployment's own callback routes (PAYMOB_TRANSACTION_CALLBACK_PATH and
// PAYMOB_SUBSCRIPTION_CALLBACK_PATH, added by YKPAY-10): never to Paymob.
// A delivery records the route's status (webhook.ts).
//
// `pnpm paymob:simulate` sets how the next callbacks go: lost, delayed or
// held (then released in order or in reverse), and repeats a sent one.

/** What one queued callback describes. */
export type FakeCallbackInput =
  | { kind: "transaction"; transaction: FakeTransactionFields }
  | {
      kind: "subscription";
      subscriptionId: string;
      trigger: SubscriptionTrigger;
      transactionId?: string;
    };

/** The gap between released callbacks, so they arrive in the given order. */
const RELEASE_GAP_MS = 1_000;

/**
 * Queues one callback as the current delivery says: sent now, lost, sent
 * after a delay, or held. Uses up one of the delivery's count.
 */
export async function queueFakeCallback(
  ctx: MutationCtx,
  input: FakeCallbackInput,
): Promise<Id<"paymobFakeCallbacks">> {
  const state = await fakeState(ctx);
  const delivery = state.deliveryRemaining > 0 ? state.delivery : "send";
  if (state.deliveryRemaining > 0) {
    const remaining = state.deliveryRemaining - 1;
    await ctx.db.patch(state._id, {
      deliveryRemaining: remaining,
      ...(remaining === 0
        ? { delivery: "send" as const, deliveryDelaySeconds: undefined }
        : {}),
    });
  }
  const now = Date.now();
  const delayMs =
    delivery === "delay" ? (state.deliveryDelaySeconds ?? 0) * 1000 : 0;
  const id = await ctx.db.insert("paymobFakeCallbacks", {
    kind: input.kind,
    ...(input.kind === "transaction"
      ? { transaction: input.transaction }
      : {
          subscriptionId: input.subscriptionId,
          trigger: input.trigger,
          transactionId: input.transactionId,
        }),
    state:
      delivery === "lose" ? "lost" : delivery === "hold" ? "held" : "queued",
    sendAt: delivery === "delay" ? now + delayMs : undefined,
    sentCount: 0,
    createdAt: now,
  });
  if (delivery === "send" || delivery === "delay") {
    await ctx.scheduler.runAfter(
      delayMs,
      internal.paymob.fakeDelivery.deliver,
      { callbackId: id },
    );
  }
  return id;
}

/** What `deliver` needs: the callback and, for a subscription, its row. */
export const deliveryInfo = internalMutation({
  args: { callbackId: v.id("paymobFakeCallbacks"), repeat: v.boolean() },
  handler: async (ctx, { callbackId, repeat }) => {
    assertFakeMode();
    const callback = await ctx.db.get(callbackId);
    if (!callback) return null;
    // A first delivery only from the queue; a repeat only after a send.
    const ready = repeat
      ? callback.state === "sent" || callback.state === "failed"
      : callback.state === "queued";
    if (!ready) return null;
    const subscription = callback.subscriptionId
      ? await ctx.db
          .query("paymobFakeSubscriptions")
          .withIndex("by_subscription", (q) =>
            q.eq("subscriptionId", callback.subscriptionId!),
          )
          .first()
      : null;
    const secret = (await fakeState(ctx)).hmacSecret;
    return { callback, subscription, secret };
  },
});

export const recordDelivery = internalMutation({
  args: { callbackId: v.id("paymobFakeCallbacks"), status: v.number() },
  returns: v.null(),
  handler: async (ctx, { callbackId, status }) => {
    const callback = await ctx.db.get(callbackId);
    if (!callback) return null;
    await ctx.db.patch(callbackId, {
      state: status === 200 ? "sent" : "failed",
      sentCount: callback.sentCount + 1,
      lastStatus: status,
      sentAt: Date.now(),
    });
    return null;
  },
});

/**
 * Signs one callback with the fake's secret and posts it to this
 * deployment's own route. Returns the HTTP status (0 when unreachable).
 * Logs the status only: never the body, the HMAC or the secret.
 */
export const deliver = internalAction({
  args: {
    callbackId: v.id("paymobFakeCallbacks"),
    repeat: v.optional(v.boolean()),
  },
  returns: v.number(),
  handler: async (ctx, { callbackId, repeat }): Promise<number> => {
    assertFakeMode();
    const info: {
      callback: Doc<"paymobFakeCallbacks">;
      subscription: Doc<"paymobFakeSubscriptions"> | null;
      secret: string;
    } | null = await ctx.runMutation(
      internal.paymob.fakeDelivery.deliveryInfo,
      {
        callbackId,
        repeat: repeat === true,
      },
    );
    if (!info) return 0;
    const { callback, subscription, secret } = info;
    const site = process.env.CONVEX_SITE_URL?.trim().replace(/\/+$/, "");
    let status = 0;
    if (site) {
      let url: URL;
      let body: Record<string, unknown>;
      if (callback.kind === "transaction" && callback.transaction) {
        const signed = await signedTransactionCallback(
          callback.transaction,
          secret,
        );
        url = new URL(site + PAYMOB_TRANSACTION_CALLBACK_PATH);
        url.searchParams.set("hmac", signed.hmac);
        body = signed.body;
      } else if (subscription && callback.trigger) {
        url = new URL(site + PAYMOB_SUBSCRIPTION_CALLBACK_PATH);
        body = await signedSubscriptionCallback({
          trigger: callback.trigger,
          subscription,
          transactionId: callback.transactionId,
          secret,
        });
      } else {
        await ctx.runMutation(internal.paymob.fakeDelivery.recordDelivery, {
          callbackId,
          status: 0,
        });
        return 0;
      }
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(PAYMOB_TIMEOUT_MS),
        });
        status = response.status;
      } catch {
        status = 0;
      }
    }
    await ctx.runMutation(internal.paymob.fakeDelivery.recordDelivery, {
      callbackId,
      status,
    });
    if (status !== 200) {
      console.warn("PAYMOB_FAKE_CALLBACK_NOT_ACCEPTED", { status });
    }
    return status;
  },
});

/**
 * How the next `count` callbacks are delivered (`send` resets). `delay`
 * needs `delaySeconds`.
 */
export const setDelivery = internalMutation({
  args: {
    mode: fakeDeliveryModeValidator,
    count: v.optional(v.number()),
    delaySeconds: v.optional(v.number()),
  },
  returns: v.object({
    mode: fakeDeliveryModeValidator,
    count: v.number(),
  }),
  handler: async (ctx, { mode, count, delaySeconds }) => {
    assertFakeMode();
    const state = await fakeState(ctx);
    const n = mode === "send" ? 0 : Math.max(1, Math.floor(count ?? 1));
    if (mode === "delay") {
      if (
        delaySeconds === undefined ||
        !Number.isFinite(delaySeconds) ||
        delaySeconds <= 0 ||
        delaySeconds > 24 * 60 * 60
      ) {
        throw new Error("PAYMOB_FAKE_DELAY_SECONDS");
      }
    }
    await ctx.db.patch(state._id, {
      delivery: mode,
      deliveryRemaining: n,
      deliveryDelaySeconds: mode === "delay" ? delaySeconds : undefined,
    });
    return { mode, count: n };
  },
});

/**
 * Sends every held callback, oldest first or, with `reverse`, newest first
 * (a reorder), a second apart. Returns how many.
 */
export const release = internalMutation({
  args: { reverse: v.optional(v.boolean()) },
  returns: v.number(),
  handler: async (ctx, { reverse }) => {
    assertFakeMode();
    const held = await ctx.db
      .query("paymobFakeCallbacks")
      .withIndex("by_state_created", (q) => q.eq("state", "held"))
      .order(reverse ? "desc" : "asc")
      .take(100);
    let i = 0;
    for (const callback of held) {
      await ctx.db.patch(callback._id, { state: "queued" });
      await ctx.scheduler.runAfter(
        i * RELEASE_GAP_MS,
        internal.paymob.fakeDelivery.deliver,
        { callbackId: callback._id },
      );
      i += 1;
    }
    return held.length;
  },
});

/**
 * Sends a sent (or refused) callback again, `times` times a second apart,
 * signed again with a fresh `paymob_request_id`. A lost one is sent for the
 * first time instead (Paymob retrying late).
 */
export const repeat = internalMutation({
  args: {
    callbackId: v.id("paymobFakeCallbacks"),
    times: v.optional(v.number()),
  },
  returns: v.number(),
  handler: async (ctx, { callbackId, times }) => {
    assertFakeMode();
    const callback = await ctx.db.get(callbackId);
    if (!callback) throw new Error("PAYMOB_FAKE_NO_CALLBACK");
    const n = Math.min(10, Math.max(1, Math.floor(times ?? 1)));
    if (callback.state === "lost" || callback.state === "held") {
      await ctx.db.patch(callbackId, { state: "queued" });
      await ctx.scheduler.runAfter(0, internal.paymob.fakeDelivery.deliver, {
        callbackId,
      });
      return 1;
    }
    if (callback.state === "queued") {
      throw new Error("PAYMOB_FAKE_CALLBACK_NOT_SENT_YET");
    }
    for (let i = 0; i < n; i += 1) {
      await ctx.scheduler.runAfter(
        i * RELEASE_GAP_MS,
        internal.paymob.fakeDelivery.deliver,
        { callbackId, repeat: true },
      );
    }
    return n;
  },
});

/** The latest callbacks, newest first: IDs, kind, state and status only. */
export const recentCallbacks = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    assertFakeMode();
    const rows = await ctx.db
      .query("paymobFakeCallbacks")
      .withIndex("by_created")
      .order("desc")
      .take(Math.min(Math.max(1, Math.floor(limit ?? 20)), 200));
    return rows.map((row) => ({
      callbackId: row._id,
      kind: row.kind,
      describes:
        row.kind === "transaction" && row.transaction
          ? `transaction ${row.transaction.transactionId} (${
              row.transaction.isRefund
                ? "refund"
                : row.transaction.success
                  ? "success"
                  : "declined"
            })`
          : `subscription ${row.subscriptionId} (${row.trigger})`,
      state: row.state,
      sentCount: row.sentCount,
      lastStatus: row.lastStatus ?? null,
      createdAt: new Date(row.createdAt).toISOString(),
    }));
  },
});
