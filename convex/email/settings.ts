/**
 * Email settings (YKPAY plan item 16), read from the Convex deployment's
 * environment variables. Plain values only, no Convex imports, so it can be
 * unit-tested and imported anywhere in convex/.
 *
 * | Variable              | Meaning                                              |
 * | --------------------- | ---------------------------------------------------- |
 * | `EMAIL_MODE`          | `fake`: mail is kept in the emailOutbox table, never |
 * |                       | sent. `test`: sent only to `EMAIL_ALLOWED_TO`.       |
 * |                       | `live`: sent. Missing or unknown: nothing is sent    |
 * |                       | and outbox rows wait (never `fake`).                 |
 * | `RESEND_API_KEY`      | Resend key (`test` and `live`). Never set it from an |
 * |                       | agent session.                                       |
 * | `EMAIL_FROM`          | Sender, e.g. `Yalla Kafala <donate@yallakafala.org>` |
 * | `EMAIL_ALLOWED_TO`    | `test` only: comma-separated addresses that may get  |
 * |                       | mail. Everything else is skipped.                    |
 * | `EMAIL_STAFF_ADDRESS` | Where staff alerts go. Missing: alert mail waits.    |
 *
 * The live deployment refuses `fake` (receipts would vanish silently): there,
 * it counts as missing and rows wait.
 */

import { type DonationEnv, isLiveDeployment } from "../donations/settings";

export const EMAIL_MODES = ["fake", "test", "live"] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];

export type EmailEnv = {
  EMAIL_MODE?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_ALLOWED_TO?: string;
  EMAIL_STAFF_ADDRESS?: string;
} & Pick<DonationEnv, "DONATIONS_LIVE_DEPLOYMENT" | "CONVEX_CLOUD_URL">;

export type EmailSettings =
  | {
      available: false;
      /** Why, for logs and the admin: names variables, never values. */
      reason: string;
    }
  | {
      available: true;
      mode: "fake";
      staffAddress: string | undefined;
    }
  | {
      available: true;
      mode: "test" | "live";
      apiKey: string;
      from: string;
      /** `test` only; empty in `live`. Lowercased. */
      allowedTo: ReadonlySet<string>;
      staffAddress: string | undefined;
    };

const ADDRESS = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;

/** A plain address, lowercased and trimmed, or undefined. */
export function cleanAddress(raw: string | undefined): string | undefined {
  const value = raw?.trim().toLowerCase() ?? "";
  return ADDRESS.test(value) ? value : undefined;
}

export function parseEmailMode(raw: string | undefined): EmailMode | undefined {
  const value = raw?.trim();
  return (EMAIL_MODES as readonly string[]).includes(value ?? "")
    ? (value as EmailMode)
    : undefined;
}

/** The email settings for an environment. Pure: pass `process.env`. */
export function readEmailSettings(env: EmailEnv): EmailSettings {
  const mode = parseEmailMode(env.EMAIL_MODE);
  if (mode === undefined) {
    return {
      available: false,
      reason: env.EMAIL_MODE?.trim()
        ? "EMAIL_MODE is not fake, test or live"
        : "EMAIL_MODE is not set",
    };
  }
  if (mode === "fake" && isLiveDeployment(env)) {
    return {
      available: false,
      reason: "the live deployment refuses EMAIL_MODE=fake",
    };
  }
  const staffAddress = cleanAddress(env.EMAIL_STAFF_ADDRESS);
  if (mode === "fake") return { available: true, mode, staffAddress };

  const missing: string[] = [];
  const apiKey = env.RESEND_API_KEY?.trim() ?? "";
  if (!apiKey) missing.push("RESEND_API_KEY");
  const from = env.EMAIL_FROM?.trim() ?? "";
  if (!from) missing.push("EMAIL_FROM");
  const allowedTo = new Set<string>();
  if (mode === "test") {
    for (const part of (env.EMAIL_ALLOWED_TO ?? "").split(",")) {
      const address = cleanAddress(part);
      if (address) allowedTo.add(address);
    }
    if (allowedTo.size === 0) missing.push("EMAIL_ALLOWED_TO");
  }
  if (missing.length > 0) {
    return {
      available: false,
      reason: `missing or invalid: ${missing.join(", ")}`,
    };
  }
  return { available: true, mode, apiKey, from, allowedTo, staffAddress };
}

/** The email settings of the deployment this function runs on. */
export function emailSettings(): EmailSettings {
  return readEmailSettings(process.env as EmailEnv);
}

/** Whether a mail to this address may be sent under these settings. */
export function addressAllowed(
  settings: EmailSettings,
  address: string,
): boolean {
  if (!settings.available) return false;
  if (settings.mode !== "test") return true;
  return settings.allowedTo.has(address.trim().toLowerCase());
}
