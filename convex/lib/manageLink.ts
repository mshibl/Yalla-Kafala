/**
 * The donor page's private links (YKPAY plan item 13, YKPAY-17, R6).
 *
 * Donors have no account: the way back to a monthly gift is a private link
 * in their email, `/api/donate/manage?token=…`. Pure helpers, no Convex
 * imports.
 *
 * - A link's token is made when its mail is built (convex/email/outbox.ts),
 *   as an HMAC of the outbox row's ID under the shared secret, so every try
 *   of one mail carries the same link (Resend's idempotency key needs the
 *   same mail). Only the SHA-256 of a token is stored (`donorManageTokens`),
 *   never the token; a mail kept by `EMAIL_MODE=fake` has it hidden.
 * - `/api/donate/manage` swaps a link for a session: a random token made by
 *   the Next route, kept only in an HTTP-only cookie, stored hashed. A
 *   session reads exactly one gift.
 * - Tokens are 64 lowercase hex characters (32 bytes).
 */

/**
 * A link in a monthly receipt lasts until just after the next receipt (the
 * plan is 30 days), which brings a new one.
 */
export const RECEIPT_LINK_TTL_MS = 35 * 24 * 60 * 60 * 1000;

/** A link the donor asked for ("Email me a new link"). */
export const REQUESTED_LINK_TTL_MS = 24 * 60 * 60 * 1000;

/** A session (the cookie) after the link is opened. */
export const SESSION_TTL_MS = 2 * 60 * 60 * 1000;

/** "Email me a new link": requests allowed per window. */
export const MANAGE_LINK_LIMITS = {
  windowMs: 60 * 60 * 1000,
  perIp: 10,
  perEmail: 3,
} as const;

/** A gift's link is mailed at most once in each period this long. */
export const MANAGE_LINK_COOLDOWN_MS = 15 * 60 * 1000;

/** At most this many gifts get a link from one request. */
export const MANAGE_LINK_MAX_GIFTS = 5;

/** The page shows this many recent payments. */
export const MANAGE_PAYMENTS_SHOWN = 6;

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** True when `value` has a token's shape. Anything else is refused unread. */
export function isManageToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** The stored form of a token: SHA-256, hex. */
export async function hashManageToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`yk-manage\u0000${token}`),
  );
  return toHex(digest);
}

/**
 * The link token for one outbox row: HMAC-SHA256 of the row's ID under the
 * shared secret. The same row always gives the same token, and nobody
 * without the secret can make one.
 */
export async function linkTokenForOutbox(
  secret: string,
  outboxId: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`manage-link\u0000${outboxId}`),
  );
  return toHex(mac);
}

/** The site the link opens on, without a trailing slash. */
export function manageSiteBase(
  configured: string | undefined,
  fallback: string,
): string {
  const raw = configured?.trim();
  if (raw) {
    try {
      const url = new URL(raw);
      const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
      if (url.protocol === "https:" || (url.protocol === "http:" && local)) {
        return url.origin;
      }
    } catch {
      // Not an address: use the fallback.
    }
  }
  return fallback.replace(/\/+$/, "");
}

/** The private link a mail carries. */
export function manageLinkUrl(base: string, token: string): string {
  return `${base}/api/donate/manage?token=${token}`;
}

/** What a kept (fake) mail shows instead of the token. */
export const HIDDEN_TOKEN = "hidden";

/** The mail with every copy of `token` replaced, for a kept (fake) mail. */
export function hideToken<
  T extends { subject: string; text: string; html?: string },
>(message: T, token: string): T {
  const hide = (value: string) => value.split(token).join(HIDDEN_TOKEN);
  return {
    ...message,
    subject: hide(message.subject),
    text: hide(message.text),
    ...(message.html !== undefined ? { html: hide(message.html) } : {}),
  };
}

/** Whether a token row (link or session) can still be used. Pure. */
export function tokenUsable(
  row: { expiresAt: number } | null,
  now: number,
): boolean {
  return row !== null && now < row.expiresAt;
}
