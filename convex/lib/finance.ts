/**
 * The finance role (YKPAY plan item 4): who may see donor data and refund.
 * Being signed in is not enough; the caller's `userProfiles` row must carry
 * the "finance" role, which only the internal mutations in
 * convex/finance/roles.ts grant or remove (run from the command line, see
 * docs/agents/finance-role.md).
 *
 * Every donation admin function starts with `await requireFinance(ctx)`.
 */
import type { QueryCtx } from "../_generated/server";

export const FINANCE_ROLE = "finance" as const;

/** The signed-in user's Clerk ID when they hold the finance role, else null. */
export async function financeUserId(ctx: QueryCtx): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return null;
  const profile = await ctx.db
    .query("userProfiles")
    .withIndex("by_userId", (q) => q.eq("userId", identity.subject))
    .unique();
  return profile?.roles?.includes(FINANCE_ROLE) ? identity.subject : null;
}

/**
 * Throws unless the caller is signed in and holds the finance role. Returns
 * their Clerk user ID, for audit rows. Works in queries and mutations (a
 * MutationCtx is a QueryCtx); an action calls an internal query that uses it.
 */
export async function requireFinance(ctx: QueryCtx): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) throw new Error("Not authenticated");
  const userId = await financeUserId(ctx);
  if (userId === null) throw new Error("Not authorized: finance role required");
  return userId;
}
