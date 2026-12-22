// Constants and key checks for the Paymob module (YKPAY plan item 6, R7, R9).
// Plain values only (no Convex imports), so convex/donations/settings.ts and
// scripts can import it. Only convex/paymob/ may name Paymob's hosts (the
// `paymob/only-in-paymob-folder` lint rule in eslint.config.js).
//
// Ported from Vergelo's convex/paymob/config.ts without plans and prices.
// Neither Vergelo's code nor this has run against Paymob yet (plan item 21).

/** Paymob's API (Egypt). Test and live share it; the keys pick the mode. */
export const PAYMOB_API_BASE_URL = "https://accept.paymob.com/";

/**
 * Unified Checkout for Egypt. Paymob's "Unified Checkout Redirection" page
 * (read 22 Dec 2026): `https://eg.checkout.paymob.com/?publicKey=…&clientSecret=…`.
 */
export const PAYMOB_CHECKOUT_BASE_URL = "https://eg.checkout.paymob.com/";

/** Every call to Paymob gives up after this long and throws TEMPORARY (R9). */
export const PAYMOB_TIMEOUT_MS = 10_000;

/** A read is tried this many more times on TEMPORARY (R4). POSTs that start a payment: never. */
export const PAYMOB_READ_RETRIES = 2;

/** The wait before each retry of a read. */
export const PAYMOB_RETRY_BACKOFF_MS = [500, 1_500] as const;

/**
 * Paymob's auth token (`POST api/auth/tokens`) is documented by Vergelo's
 * source as lasting 60 minutes; Paymob's current auth page (read 22 Dec
 * 2026) gives no lifetime. We renew it after 50, and once on a 401.
 */
export const PAYMOB_AUTH_TOKEN_TTL_MS = 50 * 60 * 1000;

/** Paymob's item names hold 50 characters (Vergelo's note, unchecked). */
export const ITEM_NAME_MAX = 50;

/**
 * The most pages one list call reads (plans, subscriptions, a
 * subscription's transactions). We ask for pages by number ourselves and
 * never follow Paymob's `next` link, so the token only goes to
 * PAYMOB_API_BASE_URL.
 */
export const PAYMOB_LIST_MAX_PAGES = 100;

// ---- The shared monthly plan (plan item 12, R7) ----
//
// One plan per mode: 30 days, `use_transaction_amount: true`, so the first
// payment is month one and renewals repeat its amount (U2, unchecked), on
// the MOTO integration. Shapes are from Paymob's Subscription Module API
// collection (github.com/PaymobAccept/API-Postman-Collections, read 22 Dec
// 2026); never yet run against Paymob.

/** Days between renewals. */
export const PAYMOB_PLAN_INTERVAL_DAYS = 30;

/** Days Paymob retries a failed renewal (U6: how it behaves is unchecked). */
export const PAYMOB_PLAN_RETRIAL_DAYS = 3;

/**
 * Our plan's name. The mode is part of it (R7): with the API key shared by
 * test and live, the name and the MOTO integration ID together tell our
 * plan for this mode from every other plan on the account.
 */
export function paymobPlanName(mode: "test" | "live"): string {
  return `Yalla Kafala monthly gift (${mode})`;
}

/** The Convex site paths of the callback routes (plan item 8, YKPAY-10). */
export const PAYMOB_TRANSACTION_CALLBACK_PATH = "/paymob/transaction";
export const PAYMOB_SUBSCRIPTION_CALLBACK_PATH = "/paymob/subscription";

/** The Unified Checkout address for an intention's client secret. */
export function paymobCheckoutUrl(
  publicKey: string,
  clientSecret: string,
): string {
  const url = new URL(PAYMOB_CHECKOUT_BASE_URL);
  url.searchParams.set("publicKey", publicKey);
  url.searchParams.set("clientSecret", clientSecret);
  return url.toString();
}

// ---- Test and live keys never mix (R7) ----
//
// Paymob's credentials page (read 22 Dec 2026) shows live keys starting
// "sk live" / "pk live" without the exact text. Egypt accounts are reported
// with a region prefix (`egy_sk_test_…`, `egy_pk_live_…`); other regions
// drop it (`sk_test_…`). Both are accepted; a key in neither shape can't
// prove its mode, so real mode refuses it. The API key is shared by test and
// live and the HMAC secret has no prefix: neither can be checked here.

export type PaymobKeyKind = "secret" | "public";
export type PaymobKeyMode = "test" | "live";

const KEY_PATTERN = /^(?:([a-z]{2,4})_)?(sk|pk)_(test|live)_[A-Za-z0-9_-]+$/;

/** What a key's prefix says: kind, mode and region, or undefined. */
export function parsePaymobKey(
  key: string,
):
  | { kind: PaymobKeyKind; mode: PaymobKeyMode; region: string | undefined }
  | undefined {
  const match = KEY_PATTERN.exec(key.trim());
  if (!match) return undefined;
  return {
    region: match[1],
    kind: match[2] === "sk" ? "secret" : "public",
    mode: match[3] as PaymobKeyMode,
  };
}

/**
 * Problems with the secret and public keys for `mode`, naming variables,
 * never values. Empty when both keys are of the right kind, both of `mode`,
 * and from the same region.
 */
export function paymobKeyProblems(
  mode: PaymobKeyMode,
  secretKey: string,
  publicKey: string,
): string[] {
  const problems: string[] = [];
  const secret = parsePaymobKey(secretKey);
  const pub = parsePaymobKey(publicKey);
  if (!secret || secret.kind !== "secret") {
    problems.push("PAYMOB_SECRET_KEY is not a Paymob secret key");
  } else if (secret.mode !== mode) {
    problems.push(`PAYMOB_SECRET_KEY is a ${secret.mode} key`);
  }
  if (!pub || pub.kind !== "public") {
    problems.push("PAYMOB_PUBLIC_KEY is not a Paymob public key");
  } else if (pub.mode !== mode) {
    problems.push(`PAYMOB_PUBLIC_KEY is a ${pub.mode} key`);
  }
  if (secret && pub && secret.region !== pub.region) {
    problems.push(
      "PAYMOB_SECRET_KEY and PAYMOB_PUBLIC_KEY are from different regions",
    );
  }
  return problems;
}
