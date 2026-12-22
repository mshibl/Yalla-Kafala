import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { donationSettings } from "../donations/settings";
import { paymobCallbackSecret } from "./callbackSecret";
import { isPaymobId } from "./process";
import { verifySubscriptionHmac, verifyTransactionHmac } from "./signature";

// Paymob's callback routes (YKPAY plan item 8, R1, R6), routed in
// convex/http.ts at PAYMOB_TRANSACTION_CALLBACK_PATH and
// PAYMOB_SUBSCRIPTION_CALLBACK_PATH. Ported in shape from Vergelo's
// convex/paymob/webhook.ts.
//
// - A body over 64 KB: 413, nothing read further, nothing written.
// - A missing or wrong HMAC, or donations unavailable: 403, nothing written.
// - Otherwise 200: only the IDs the HMAC covers are stored
//   (convex/paymob/process.ts), and the transaction or subscription is read
//   back from Paymob. The body's amount, success flag and every other value
//   are never used to change a donation.
//
// The body is never logged or stored; logs carry a short code only.

/** The largest callback body accepted. */
export const MAX_CALLBACK_BYTES = 64 * 1024;

/** The body as text, or null when it is over MAX_CALLBACK_BYTES. */
async function readLimited(request: Request): Promise<string | null> {
  const length = request.headers.get("content-length");
  if (length !== null && Number(length) > MAX_CALLBACK_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_CALLBACK_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Paymob's IDs come as numbers or text; as text, or undefined. */
function idText(value: unknown): string | undefined {
  const text =
    typeof value === "number" && Number.isSafeInteger(value)
      ? String(value)
      : typeof value === "string"
        ? value
        : undefined;
  return isPaymobId(text) ? text : undefined;
}

function answer(status: number, reason?: string): Response {
  if (reason) console.warn("PAYMOB_CALLBACK", { status, reason });
  return new Response(null, { status });
}

/** POST PAYMOB_TRANSACTION_CALLBACK_PATH: Paymob's transaction processed callback. */
export const transactionCallback = httpAction(async (ctx, request) => {
  const text = await readLimited(request);
  if (text === null) return answer(413, "too_large");
  const secret = await paymobCallbackSecret(ctx);
  if (!secret) return answer(403, "unavailable");
  const settings = donationSettings();
  if (!settings.available) return answer(403, "unavailable");

  const body = parseJson(text);
  const obj = isObject(body) && isObject(body.obj) ? body.obj : null;
  // Paymob puts the HMAC in the query string; a body `hmac` is also read.
  const hmac =
    new URL(request.url).searchParams.get("hmac") ??
    (isObject(body) && typeof body.hmac === "string" ? body.hmac : null);
  if (!obj || !(await verifyTransactionHmac(obj, hmac, secret))) {
    return answer(403, "bad_hmac");
  }

  // Only IDs the HMAC covers: the transaction's and the order's.
  const transactionId = idText(obj.id);
  if (!transactionId) return answer(200, "no_transaction_id");
  const order = obj.order;
  const orderId = idText(isObject(order) ? order.id : order);
  await ctx.runMutation(internal.paymob.process.recordCallback, {
    kind: "transaction",
    mode: settings.mode,
    transactionId,
    ...(orderId === undefined ? {} : { orderId }),
  });
  return answer(200);
});

/** POST PAYMOB_SUBSCRIPTION_CALLBACK_PATH: Paymob's subscription callback. */
export const subscriptionCallback = httpAction(async (ctx, request) => {
  const text = await readLimited(request);
  if (text === null) return answer(413, "too_large");
  const secret = await paymobCallbackSecret(ctx);
  if (!secret) return answer(403, "unavailable");
  const settings = donationSettings();
  if (!settings.available) return answer(403, "unavailable");

  const body = parseJson(text);
  const data =
    isObject(body) && isObject(body.subscription_data)
      ? body.subscription_data
      : null;
  const trigger =
    isObject(body) && typeof body.trigger_type === "string"
      ? body.trigger_type
      : null;
  const subscriptionId = data ? idText(data.id) : undefined;
  const hmac =
    isObject(body) && typeof body.hmac === "string" ? body.hmac : null;
  if (
    !trigger ||
    !subscriptionId ||
    !(await verifySubscriptionHmac(trigger, subscriptionId, hmac, secret))
  ) {
    return answer(403, "bad_hmac");
  }

  // The HMAC covers the trigger and the subscription ID only (R1): nothing
  // else of the body is kept, the subscription is read back instead.
  await ctx.runMutation(internal.paymob.process.recordCallback, {
    kind: "subscription",
    mode: settings.mode,
    subscriptionId,
    trigger: trigger.slice(0, 64),
  });
  return answer(200);
});
