import { query } from "../_generated/server";
import { v } from "convex/values";
import { storyCategory } from "../schema";
import type { Id } from "../_generated/dataModel";

export const getStories = query({
  args: {
    featuredOnly: v.optional(v.boolean()),
    publishedOnly: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    category: v.optional(storyCategory),
  },
  handler: async (ctx, args) => {
    let stories = await ctx.db.query("stories").order("desc").collect();

    // Drafts are for signed-in admins only; everyone else sees published stories.
    const identity = await ctx.auth.getUserIdentity();
    let filtered = stories;
    if (args.publishedOnly || identity === null) {
      filtered = filtered.filter((s) => s.publish);
    }
    if (args.category) {
      filtered = filtered.filter(
        (s) => (s.category ?? "blog") === args.category,
      );
    }
    if (args.featuredOnly) {
      filtered = filtered.filter((s) => s.featured);
    }

    if (args.limit) {
      filtered = filtered.slice(0, args.limit);
    }

    return filtered.map((story) => ({
      id: story._id.toString(),
      titleEn: story.titleEn,
      titleAr: story.titleAr,
      contentEn: story.contentEn,
      contentAr: story.contentAr,
      descriptionEn: story.descriptionEn,
      descriptionAr: story.descriptionAr,
      imageUrl: story.imageUrl,
      imageKey: story.imageKey,
      publish: story.publish,
      featured: story.featured,
      category: story.category ?? "blog",
      createdAt: new Date(story._creationTime).toISOString(),
      updatedAt: new Date(story._creationTime).toISOString(),
    }));
  },
});

export const getStoryById = query({
  args: {
    id: v.string(),
  },
  handler: async (ctx, args) => {
    try {
      const story = await ctx.db.get(args.id as Id<"stories">);
      if (!story) return null;
      if (!story.publish && (await ctx.auth.getUserIdentity()) === null) {
        return null;
      }

      return {
        id: story._id.toString(),
        titleEn: story.titleEn,
        titleAr: story.titleAr,
        contentEn: story.contentEn,
        contentAr: story.contentAr,
        descriptionEn: story.descriptionEn,
        descriptionAr: story.descriptionAr,
        imageUrl: story.imageUrl,
        imageKey: story.imageKey,
        publish: story.publish,
        featured: story.featured,
        category: story.category ?? "blog",
        createdAt: new Date(story._creationTime).toISOString(),
        updatedAt: new Date(story._creationTime).toISOString(),
      };
    } catch {
      return null;
    }
  },
});

export const getStoryIds = query({
  handler: async (ctx) => {
    const stories = await ctx.db.query("stories").collect();
    const identity = await ctx.auth.getUserIdentity();
    return stories
      .filter((s) => identity !== null || s.publish)
      .map((s) => ({ id: s._id.toString() }));
  },
});
