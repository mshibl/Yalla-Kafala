import { internalMutation } from "../_generated/server";
import { v } from "convex/values";

/**
 * Applies one Facebook sync (see ./sync.ts). Internal: only the sync action
 * can call it, so it needs no secret.
 */
export const applySync = internalMutation({
  args: {
    postsToInsert: v.array(
      v.object({
        id: v.string(),
        image: v.string(),
        contentEn: v.string(),
        contentAr: v.string(),
        date: v.string(),
        likes: v.float64(),
        comments: v.float64(),
        shares: v.float64(),
        permalink: v.string(),
      }),
    ),
    idsToRemove: v.array(v.string()),
    imagesToUpdate: v.array(
      v.object({
        id: v.string(),
        image: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    // 1. Remove outdated posts
    for (const fbId of args.idsToRemove) {
      const existing = await ctx.db
        .query("facebookPosts")
        .withIndex("by_fbId", (q) => q.eq("id", fbId))
        .first();
      if (existing) {
        await ctx.db.delete(existing._id);
      }
    }

    // 2. Update changed images
    for (const item of args.imagesToUpdate) {
      const existing = await ctx.db
        .query("facebookPosts")
        .withIndex("by_fbId", (q) => q.eq("id", item.id))
        .first();
      if (existing && existing.image !== item.image) {
        await ctx.db.patch(existing._id, { image: item.image });
      }
    }

    // 3. Insert new posts (skip any already stored, in case two syncs overlap)
    for (const post of args.postsToInsert) {
      const existing = await ctx.db
        .query("facebookPosts")
        .withIndex("by_fbId", (q) => q.eq("id", post.id))
        .first();
      if (!existing) {
        await ctx.db.insert("facebookPosts", post);
      }
    }
  },
});
