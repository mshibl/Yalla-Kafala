// Paymob callback signatures (YKPAY plan item 6, R1, U7). Not a signature
// over the raw body: HMAC-SHA512 (lower-case hex) keyed with
// PAYMOB_HMAC_SECRET over values Paymob picks. Web Crypto only, so this runs
// in the Convex runtime, in Node and in tests alike. Nothing here logs the
// secret or the callback. Ported from Vergelo's convex/paymob/signature.ts.
//
// - Subscription callback: `trigger_type + "for" + subscription_data.id`,
//   the HMAC in the body's `hmac`. Paymob's "HMAC Calculation for
//   Subscription Callback" page (read 22 Dec 2026), e.g. `suspendedfor1264`.
//   It covers no amount and no per-charge ID, so a verified subscription
//   callback is only a hint (R1).
// - Transaction processed callback: 20 values of `obj` concatenated in the
//   order below. Paymob's "HMAC Transaction Callback" page (read 22 Dec
//   2026) lists the same order, and says to compare against `hmac` in the
//   query string. Booleans are lower-case `true`/`false`. How Paymob writes
//   a null or missing value is not documented (U7): the string is built
//   with "" and, when the object has such a value, the "null" form is tried
//   too. Both need the secret, so no forged callback gets in either way.

const encoder = new TextEncoder();

/** Lower-case hex HMAC-SHA512 of `message` keyed with `secret`. */
export async function hmacSha512Hex(
  message: string,
  secret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(mac), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** The string a subscription callback's HMAC covers. */
export function subscriptionHmacString(
  trigger: string,
  subscriptionId: string,
): string {
  return `${trigger}for${subscriptionId}`;
}

/** The HMAC Paymob sends with a subscription callback. */
export async function subscriptionHmac(
  trigger: string,
  subscriptionId: string,
  secret: string,
): Promise<string> {
  return await hmacSha512Hex(
    subscriptionHmacString(trigger, subscriptionId),
    secret,
  );
}

/** Paymob's order for the transaction HMAC: paths into the callback's `obj`. */
export const TRANSACTION_HMAC_FIELDS = [
  "amount_cents",
  "created_at",
  "currency",
  "error_occured",
  "has_parent_transaction",
  "id",
  "integration_id",
  "is_3d_secure",
  "is_auth",
  "is_capture",
  "is_refunded",
  "is_standalone_payment",
  "is_voided",
  "order.id",
  "owner",
  "pending",
  "source_data.pan",
  "source_data.sub_type",
  "source_data.type",
  "success",
] as const;

function valueAt(obj: object, path: string): unknown {
  let value: unknown = obj;
  for (const part of path.split(".")) {
    value =
      value !== null && typeof value === "object"
        ? (value as Record<string, unknown>)[part]
        : undefined;
  }
  return value;
}

/** How a null or missing value is written: "" (first try) or "null". */
export type NullForm = "empty" | "null";

function asText(value: unknown, nullForm: NullForm): string {
  if (value === null || value === undefined) {
    return nullForm === "null" ? "null" : "";
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  // An object or array where a value belongs.
  return "";
}

/** The string a transaction callback's HMAC covers: the 20 values, in order. */
export function transactionHmacString(
  obj: object,
  nullForm: NullForm = "empty",
): string {
  return TRANSACTION_HMAC_FIELDS.map((path) =>
    asText(valueAt(obj, path), nullForm),
  ).join("");
}

/** The HMAC Paymob sends with a transaction callback for `obj`. */
export async function transactionHmac(
  obj: object,
  secret: string,
  nullForm: NullForm = "empty",
): Promise<string> {
  return await hmacSha512Hex(transactionHmacString(obj, nullForm), secret);
}

/** Compares in time that depends only on the length, not on where they differ. */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

const HEX_SHA512 = /^[0-9a-f]{128}$/i;

/**
 * True only when `hmac` is the subscription callback's HMAC for `trigger`
 * and `subscriptionId` under `secret`. A missing or malformed HMAC, or an
 * empty secret, is false.
 */
export async function verifySubscriptionHmac(
  trigger: string,
  subscriptionId: string,
  hmac: string | null | undefined,
  secret: string,
): Promise<boolean> {
  if (!secret || !hmac || !HEX_SHA512.test(hmac)) return false;
  const expected = await subscriptionHmac(trigger, subscriptionId, secret);
  return constantTimeEqual(expected, hmac.toLowerCase());
}

/**
 * True only when `hmac` is the transaction callback's HMAC for `obj` under
 * `secret`, with null and missing values as "" or, when there are any, as
 * "null" (U7, the note at the top). A missing or malformed HMAC, or an
 * empty secret, is false.
 */
export async function verifyTransactionHmac(
  obj: object,
  hmac: string | null | undefined,
  secret: string,
): Promise<boolean> {
  if (!secret || !hmac || !HEX_SHA512.test(hmac)) return false;
  const given = hmac.toLowerCase();
  if (constantTimeEqual(await transactionHmac(obj, secret), given)) return true;
  const hasNull = TRANSACTION_HMAC_FIELDS.some((path) => {
    const value = valueAt(obj, path);
    return value === null || value === undefined;
  });
  if (!hasNull) return false;
  return constantTimeEqual(await transactionHmac(obj, secret, "null"), given);
}
