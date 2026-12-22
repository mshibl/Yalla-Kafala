/**
 * Grant or remove the finance role (convex/lib/finance.ts). Internal only:
 * no browser or public function can reach these; they run from the command
 * line with the deployment's admin key. See docs/finance-role.md.
 *
 *   npx convex run finance/roles:grantFinance '{"userId":"user_..."}'
 *   npx convex run finance/roles:revokeFinance '{"userId":"user_..."}'
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";
import { FINANCE_ROLE } from "../lib/finance";

export const grantFinance = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const id = userId.trim();
    if (!id) throw new Error("userId is empty");
    const profile = await ctx.db
      .query("userProfiles")
      .withIndex("by_userId", (q) => q.eq("userId", id))
      .unique();
    if (profile === null) {
      await ctx.db.insert("userProfiles", {
        userId: id,
        profileApproved: false,
        roles: [FINANCE_ROLE],
      });
      return { userId: id, finance: true, changed: true };
    }
    if (profile.roles?.includes(FINANCE_ROLE)) {
      return { userId: id, finance: true, changed: false };
    }
    await ctx.db.patch(profile._id, {
      roles: [...(profile.roles ?? []), FINANCE_ROLE],
    });
    return { userId: id, finance: true, changed: true };
  },
});

export const revokeFinance = internalMutation({
  args: { userId: v.string() },
  handler: async (ctx, { userId }) => {
    const id = userId.trim();
    const profile = await ctx.db
      .query("userProfiles")
      .withIndex("by_userId", (q) => q.eq("userId", id))
      .unique();
    if (!profile?.roles?.includes(FINANCE_ROLE)) {
      return { userId: id, finance: false, changed: false };
    }
    await ctx.db.patch(profile._id, {
      roles: profile.roles.filter((r) => r !== FINANCE_ROLE),
    });
    return { userId: id, finance: false, changed: true };
  },
});

/** Who holds the role: `npx convex run finance/roles:listFinance`. */
export const listFinance = internalQuery({
  args: {},
  handler: async (ctx) => {
    const profiles = await ctx.db.query("userProfiles").collect();
    return profiles
      .filter((p) => p.roles?.includes(FINANCE_ROLE))
      .map((p) => p.userId);
  },
});
