/**
 * Donation settings (YKPAY plan item 4, R7 and R8), read from the Convex
 * deployment's environment variables. Plain values only, no Convex imports,
 * so it can be unit-tested and imported anywhere in convex/.
 *
 * | Variable                       | Meaning                                         |
 * | ------------------------------ | ----------------------------------------------- |
 * | `PAYMOB_MODE`                  | `fake`, `test` or `live`. Missing or unknown:   |
 * |                                | donations are unavailable (never `fake`).       |
 * | `PAYMOB_SECRET_KEY`            | Paymob secret key (`test` and `live`)            |
 * | `PAYMOB_PUBLIC_KEY`            | Paymob public key (`test` and `live`)            |
 * | `PAYMOB_API_KEY`               | Paymob API key. Shared by test and live, so      |
 * |                                | always handled as a live secret.                 |
 * | `PAYMOB_HMAC_SECRET`           | Secret Paymob signs callbacks with              |
 * | `PAYMOB_CARD_INTEGRATION_ID`   | Online card (3-D Secure) integration            |
 * | `PAYMOB_WALLET_INTEGRATION_ID` | Mobile wallet integration (optional: without it |
 * |                                | the checkout is by card only)                   |
 * | `PAYMOB_MOTO_INTEGRATION_ID`   | MOTO integration for monthly gifts (optional    |
 * |                                | until monthly gifts ship)                       |
 * | `DONATIONS_OPEN`               | `true` or `1` opens new gifts. Anything else,   |
 * |                                | or missing, keeps them closed.                  |
 * | `DONATIONS_MONTHLY`            | `on` offers new monthly gifts, and only if (in  |
 * |                                | `test` and `live`) the MOTO ID is set. Missing  |
 * |                                | or anything else: off, in every mode including  |
 * |                                | `fake`. Existing gifts (renewals, stops,        |
 * |                                | refunds) never look at it.                      |
 * | `DONATIONS_TEST_DEPLOYMENT`    | `1` on a cloud deployment made for testing: it  |
 * |                                | may then run `fake` and `test`. Not needed on a |
 * |                                | local backend or on acoustic-barracuda-42.      |
 *
 * Every deployment not known to be a test one (`isLiveDeployment`) refuses
 * `fake` and `test`: there, only `live` makes donations available. Closing donations stops new gifts only (R8):
 * callbacks, renewals, stops and refunds look at `available`, not `open`.
 *
 * Set them with `npx convex env set NAME value` on a local or test backend.
 * Never set Paymob keys from an agent session.
 *
 * In `test` and `live`, the secret and public keys must both carry that
 * mode in their prefix (`sk_test_`, `egy_pk_live_`, …) and come from one
 * region, or donations are unavailable (`paymobKeyProblems`,
 * convex/paymob/config.ts).
 */

import type { DonationMethod } from "../lib/donationRules";
import { paymobKeyProblems } from "../paymob/config";

export const PAYMOB_MODES = ["fake", "test", "live"] as const;
export type PaymobMode = (typeof PAYMOB_MODES)[number];

/**
 * The Convex deployments that serve the public site. Note the live site's
 * backend is the deployment Convex calls "dev" (energetic-eagle-328).
 * A deployment can also declare itself live with `DONATIONS_LIVE_DEPLOYMENT=1`.
 */
export const LIVE_CONVEX_DEPLOYMENTS = ["energetic-eagle-328"] as const;

/**
 * The Convex cloud deployments that may run the fake and test modes. Any
 * other needs `DONATIONS_TEST_DEPLOYMENT=1`; a local backend needs nothing.
 */
export const TEST_CONVEX_DEPLOYMENTS = ["acoustic-barracuda-42"] as const;

export type PaymobKeys = {
  secretKey: string;
  publicKey: string;
  apiKey: string;
  hmacSecret: string;
  integrationIds: {
    card: number;
    /** Missing until the wallet integration exists: card only. */
    wallet: number | undefined;
    /** Missing until the MOTO integration exists: monthly gifts stay off. */
    moto: number | undefined;
  };
};

export type DonationSettings =
  | {
      available: false;
      /** Why, for logs and the admin: names variables, never values. */
      reason: string;
      open: false;
    }
  | {
      available: true;
      mode: "fake";
      /** New gifts may start (DONATIONS_OPEN). */
      open: boolean;
      /** New monthly gifts may start (DONATIONS_MONTHLY, the MOTO ID). */
      monthly: boolean;
    }
  | {
      available: true;
      mode: "test" | "live";
      open: boolean;
      monthly: boolean;
      paymob: PaymobKeys;
    };

/** The environment variables the settings read. */
export type DonationEnv = {
  PAYMOB_MODE?: string;
  PAYMOB_SECRET_KEY?: string;
  PAYMOB_PUBLIC_KEY?: string;
  PAYMOB_API_KEY?: string;
  PAYMOB_HMAC_SECRET?: string;
  PAYMOB_CARD_INTEGRATION_ID?: string;
  PAYMOB_WALLET_INTEGRATION_ID?: string;
  PAYMOB_MOTO_INTEGRATION_ID?: string;
  DONATIONS_OPEN?: string;
  DONATIONS_MONTHLY?: string;
  DONATIONS_LIVE_DEPLOYMENT?: string;
  DONATIONS_TEST_DEPLOYMENT?: string;
  /** Set by Convex on every deployment, e.g. https://name-123.convex.cloud */
  CONVEX_CLOUD_URL?: string;
};

/** The mode, or undefined when it is missing or unknown. Never defaults. */
export function parsePaymobMode(
  raw: string | undefined,
): PaymobMode | undefined {
  const value = raw?.trim();
  return (PAYMOB_MODES as readonly string[]).includes(value ?? "")
    ? (value as PaymobMode)
    : undefined;
}

/** Only `true` or `1` opens donations; missing or anything else is closed. */
export function parseDonationsOpen(raw: string | undefined): boolean {
  const value = raw?.trim().toLowerCase();
  return value === "true" || value === "1";
}

/** Only `on` turns the monthly switch on; missing or anything else is off. */
export function parseDonationsMonthly(raw: string | undefined): boolean {
  return raw?.trim().toLowerCase() === "on";
}

/**
 * Whether this deployment must be treated as the public site's. Unknown
 * counts as live: only a local backend, a deployment in
 * TEST_CONVEX_DEPLOYMENTS, or one that says so with
 * `DONATIONS_TEST_DEPLOYMENT=1` is a test one. So a new or renamed
 * production deployment refuses the fake and test modes without anyone
 * having to list it here. The live names win over every flag.
 */
export function isLiveDeployment(env: DonationEnv): boolean {
  if (env.DONATIONS_LIVE_DEPLOYMENT?.trim() === "1") return true;
  let host = "";
  try {
    host = new URL(env.CONVEX_CLOUD_URL ?? "").hostname;
  } catch {
    // No address: only the flag below can say it is a test deployment.
  }
  const name = host.split(".")[0] ?? "";
  if ((LIVE_CONVEX_DEPLOYMENTS as readonly string[]).includes(name)) {
    return true;
  }
  if (env.DONATIONS_TEST_DEPLOYMENT?.trim() === "1") return false;
  if (["localhost", "127.0.0.1", "[::1]"].includes(host)) return false;
  return !(TEST_CONVEX_DEPLOYMENTS as readonly string[]).includes(name);
}

function parseIntegrationId(raw: string | undefined): number | undefined {
  const value = raw?.trim() ?? "";
  if (!/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

const unavailable = (reason: string): DonationSettings => ({
  available: false,
  reason,
  open: false,
});

/** The donation settings for an environment. Pure: pass `process.env`. */
export function readDonationSettings(env: DonationEnv): DonationSettings {
  const mode = parsePaymobMode(env.PAYMOB_MODE);
  if (mode === undefined) {
    return unavailable(
      env.PAYMOB_MODE?.trim()
        ? "PAYMOB_MODE is not fake, test or live"
        : "PAYMOB_MODE is not set",
    );
  }
  if (mode !== "live" && isLiveDeployment(env)) {
    return unavailable(
      `PAYMOB_MODE=${mode} is refused: this is the live deployment, or one not marked as a test one (DONATIONS_TEST_DEPLOYMENT=1)`,
    );
  }
  const open = parseDonationsOpen(env.DONATIONS_OPEN);
  const monthlySwitch = parseDonationsMonthly(env.DONATIONS_MONTHLY);
  if (mode === "fake") {
    return { available: true, mode, open, monthly: monthlySwitch };
  }

  const missing: string[] = [];
  const need = (name: keyof DonationEnv): string => {
    const value = env[name]?.trim() ?? "";
    if (!value) missing.push(name);
    return value;
  };
  const secretKey = need("PAYMOB_SECRET_KEY");
  const publicKey = need("PAYMOB_PUBLIC_KEY");
  const apiKey = need("PAYMOB_API_KEY");
  const hmacSecret = need("PAYMOB_HMAC_SECRET");
  const card = parseIntegrationId(env.PAYMOB_CARD_INTEGRATION_ID);
  if (card === undefined) missing.push("PAYMOB_CARD_INTEGRATION_ID");
  // Optional, but a value that isn't an ID is a mistake, not "no wallet".
  const walletRaw = env.PAYMOB_WALLET_INTEGRATION_ID?.trim();
  const wallet = walletRaw ? parseIntegrationId(walletRaw) : undefined;
  if (walletRaw && wallet === undefined) {
    missing.push("PAYMOB_WALLET_INTEGRATION_ID");
  }
  const motoRaw = env.PAYMOB_MOTO_INTEGRATION_ID?.trim();
  const moto = motoRaw ? parseIntegrationId(motoRaw) : undefined;
  if (motoRaw && moto === undefined) missing.push("PAYMOB_MOTO_INTEGRATION_ID");

  if (missing.length > 0 || card === undefined) {
    return unavailable(`missing or invalid: ${missing.join(", ")}`);
  }
  // Checked together (R7): both keys must be of this mode and one region.
  const keyProblems = paymobKeyProblems(mode, secretKey, publicKey);
  if (keyProblems.length > 0) {
    return unavailable(`mixed or unknown keys: ${keyProblems.join("; ")}`);
  }
  return {
    available: true,
    mode,
    open,
    monthly: monthlySwitch && moto !== undefined,
    paymob: {
      secretKey,
      publicKey,
      apiKey,
      hmacSecret,
      integrationIds: { card, wallet, moto },
    },
  };
}

/** Whether a one-time gift can be paid by mobile wallet. */
export function walletOffered(settings: DonationSettings): boolean {
  if (!settings.available) return false;
  if (settings.mode === "fake") return true;
  return settings.paymob.integrationIds.wallet !== undefined;
}

/** The methods a one-time checkout offers (U8). */
export function oneTimeMethods(settings: DonationSettings): DonationMethod[] {
  return walletOffered(settings) ? ["card", "wallet"] : ["card"];
}

/** The donation settings of the deployment this function runs on. */
export function donationSettings(): DonationSettings {
  return readDonationSettings(process.env as DonationEnv);
}
