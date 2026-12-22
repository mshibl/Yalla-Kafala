/**
 * Random hex references (YKPAY plan item 5): a donation's public reference,
 * sent to Paymob as `special_reference` / `merchant_order_id` and shown on
 * receipts. Hex only, because the site's middleware turns `_` into `-` in
 * paths (plan item 11). A new reference for every payment attempt (U7).
 *
 * Uses Web Crypto, which the Convex runtime, Node and browsers all have.
 */

/** Random bytes in a reference: 16 bytes, 32 hex characters. */
export const REFERENCE_BYTES = 16;

const REFERENCE_PATTERN = new RegExp(`^[0-9a-f]{${REFERENCE_BYTES * 2}}$`);

/** Lowercase hex of `bytes` random bytes from a secure source. */
export function randomHex(bytes: number): string {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) {
    throw new Error("randomHex needs a positive whole number of bytes");
  }
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  let out = "";
  for (const byte of buffer) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** A new donation reference. */
export function newDonationReference(): string {
  return randomHex(REFERENCE_BYTES);
}

/** True when `value` has the shape of a donation reference. */
export function isDonationReference(value: unknown): value is string {
  return typeof value === "string" && REFERENCE_PATTERN.test(value);
}
