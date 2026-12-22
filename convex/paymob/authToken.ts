import { v } from "convex/values";
import { internal } from "../_generated/api";
import {
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "../_generated/server";
import type { PaymobCtx } from "./client";
import { PAYMOB_AUTH_TOKEN_TTL_MS } from "./config";

// Paymob's auth token (YKPAY plan item 6): `POST api/auth/tokens` with the
// API key returns `{ token }` (Paymob's "Generate Auth Token" page, read 22
// Dec 2026), used as a Bearer to read transactions. One `paymobAuthTokens`
// row keeps it for 50 minutes; a 401 on a cached token renews it once
// (real.ts). The token is a secret: read only by real.ts, never returned to
// a client and never logged. Ported from Vergelo's convex/paymob/authToken.ts.

/** Whether a token stored with `expiresAt` is still good at `time`. */
export function authTokenFresh(expiresAt: number, time: number): boolean {
  return expiresAt > time;
}

/** SHA-256 hex of the API key: tells tokens of different keys apart. */
export async function apiKeyHash(apiKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(apiKey),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * The cached token for this API key if it is still fresh, else `fetchToken`'s
 * answer, stored for 50 minutes. `cached` says which, so a 401 on a cached
 * token can renew it once. `now` is the real clock: Paymob checks the
 * token's age against its own.
 */
export async function paymobAuthToken(
  ctx: PaymobCtx,
  apiKey: string,
  fetchToken: () => Promise<string>,
  now: () => number = Date.now,
): Promise<{ token: string; cached: boolean }> {
  const keyHash = await apiKeyHash(apiKey);
  const row = await ctx.runQuery(internal.paymob.authToken.readToken, {
    keyHash,
  });
  if (row && authTokenFresh(row.expiresAt, now())) {
    return { token: row.token, cached: true };
  }
  const token = await fetchToken();
  await ctx.runMutation(internal.paymob.authToken.storeToken, {
    keyHash,
    token,
    expiresAt: now() + PAYMOB_AUTH_TOKEN_TTL_MS,
  });
  return { token, cached: false };
}

/** Forgets the cached token (after Paymob refused it). */
export async function clearPaymobAuthToken(ctx: PaymobCtx): Promise<void> {
  await ctx.runMutation(internal.paymob.authToken.clearToken, {});
}

export const readToken = internalQuery({
  args: { keyHash: v.string() },
  returns: v.union(
    v.object({ token: v.string(), expiresAt: v.number() }),
    v.null(),
  ),
  handler: async (ctx, { keyHash }) => {
    const row = await ctx.db
      .query("paymobAuthTokens")
      .withIndex("by_key_hash", (q) => q.eq("keyHash", keyHash))
      .first();
    return row ? { token: row.token, expiresAt: row.expiresAt } : null;
  },
});

/** Keeps one row: the newest token replaces every older one. */
export const storeToken = internalMutation({
  args: { keyHash: v.string(), token: v.string(), expiresAt: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    await deleteTokens(ctx);
    await ctx.db.insert("paymobAuthTokens", args);
    return null;
  },
});

export const clearToken = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    await deleteTokens(ctx);
    return null;
  },
});

async function deleteTokens(ctx: MutationCtx): Promise<void> {
  const rows = await ctx.db.query("paymobAuthTokens").take(10);
  for (const row of rows) await ctx.db.delete(row._id);
}
