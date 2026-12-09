"use node";

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod/v4";
import { action, internalAction, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";

/**
 * Keeps the homepage Facebook feed in line with the Facebook page: inserts new
 * posts (translated to both languages), removes posts that dropped out of the
 * latest few, and refreshes image links, which Facebook expires.
 *
 * Runs daily from convex/crons.ts, and on demand from the admin dashboard.
 * Needs FACEBOOK_PAGE_ACCESS_TOKEN and ANTHROPIC_API_KEY set on the Convex
 * deployment.
 */

const PAGE_ID = "469771757195549";
const POSTS_TO_KEEP = 4;

type Post = {
  id: string;
  image: string;
  contentEn: string;
  contentAr: string;
  date: string;
  likes: number;
  comments: number;
  shares: number;
  permalink: string;
};

export type FacebookSyncResult = {
  added: number;
  removed: number;
  imagesRefreshed: number;
  totalFetched: number;
};

const translationSystemPrompt = `You are a translator. You will be given a facebook post and will return the following format: {
            arabic: string,
            english: string
          }

          - If the post is in english, the english field should be the same as the post content and the arabic field should be the translated text.
          - If the post is in arabic, the arabic field should be the same as the post content and the english field should be the translated text.
          - If the post is in both languages, dont translate the text. Extract the english text into the english field and the arabic text into the arabic field.

          Your job is to only translate the text to the language that is not provided without changing the text.
          `;

const hasVideoType = (value: unknown) =>
  typeof value === "string" && value.toLowerCase().includes("video");

const isVideoAttachment = (attachment: any): boolean => {
  if (!attachment || typeof attachment !== "object") return false;

  const attachmentTypes = [
    attachment.media_type,
    attachment.type,
    attachment.media?.media_type,
    attachment.media?.type,
  ];

  if (attachmentTypes.some(hasVideoType)) return true;

  return (
    Array.isArray(attachment.subattachments?.data) &&
    attachment.subattachments.data.some(isVideoAttachment)
  );
};

const isVideoPost = (post: any): boolean => {
  const postTypes = [
    post?.type,
    post?.media_type,
    post?.attachment?.media_type,
    post?.attachment?.type,
  ];

  return (
    postTypes.some(hasVideoType) ||
    (Array.isArray(post?.attachments?.data) &&
      post.attachments.data.some(isVideoAttachment))
  );
};

const mapFacebookPost = (post: any): Post => ({
  id: String(post.id),
  image: post.full_picture || "",
  contentEn: post.message || "", // translated before insert
  contentAr: post.message || "", // translated before insert
  date: post.created_time,
  likes: post.reactions?.summary?.total_count || 0,
  comments: post.comments?.summary?.total_count || 0,
  shares: post.shares?.count || 0,
  permalink: post.permalink_url || "",
});

/** The latest non-video posts on the page, following pages until there are enough. */
async function fetchPostsFromFacebook(
  minPosts: number,
  token: string,
): Promise<Post[]> {
  const posts: Post[] = [];
  let nextPageUrl: string | null =
    `https://graph.facebook.com/v20.0/${PAGE_ID}/posts?limit=10&fields=message,created_time,permalink_url,full_picture,attachments{media_type,type,subattachments{media_type,type}},id,comments.summary(true),reactions.summary(true),shares&access_token=${token}`;

  while (posts.length < minPosts && nextPageUrl !== null) {
    const response = await fetch(nextPageUrl);
    if (!response.ok) {
      // Throw rather than sync from a partial list, which would delete posts.
      throw new Error(
        `Facebook API responded ${response.status} ${response.statusText}`,
      );
    }
    const data = (await response.json()) as {
      data?: unknown;
      paging?: { next?: string };
    };
    if (!Array.isArray(data.data)) {
      throw new Error("Facebook API response has no posts array");
    }
    posts.push(
      ...data.data.filter((post) => !isVideoPost(post)).map(mapFacebookPost),
    );
    nextPageUrl = data.paging?.next ?? null;
  }
  return posts.slice(0, minPosts);
}

const Translation = z.object({ arabic: z.string(), english: z.string() });

async function translate(post: Post): Promise<Post> {
  try {
    const response = await new Anthropic().messages.parse({
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      system: translationSystemPrompt,
      messages: [
        {
          role: "user",
          content: `The following is the text you work with: ${post.contentEn}`,
        },
      ],
      output_config: { format: zodOutputFormat(Translation) },
    });
    if (!response.parsed_output) {
      throw new Error(`No translation (stop reason: ${response.stop_reason})`);
    }
    return {
      ...post,
      contentAr: response.parsed_output.arabic,
      contentEn: response.parsed_output.english,
    };
  } catch (error) {
    // Keep the original text in both languages rather than skip the post.
    console.error(`Translation failed for post ${post.id}:`, error);
    return post;
  }
}

async function runSync(ctx: ActionCtx): Promise<FacebookSyncResult> {
  const token = process.env.FACEBOOK_PAGE_ACCESS_TOKEN;
  if (!token) {
    throw new Error(
      "FACEBOOK_PAGE_ACCESS_TOKEN is not set on the Convex deployment.",
    );
  }

  const latest = await fetchPostsFromFacebook(POSTS_TO_KEEP, token);
  const stored = await ctx.runQuery(
    internal.facebookPosts.queries.listForSync,
    {},
  );

  const storedById = new Map(stored.map((p) => [p.id, p]));
  const latestIds = new Set(latest.map((p) => p.id));

  const newPosts = latest.filter((p) => !storedById.has(p.id));
  const idsToRemove = stored
    .filter((p) => !latestIds.has(p.id))
    .map((p) => p.id);
  const imagesToUpdate = latest
    .filter((p) => {
      const old = storedById.get(p.id);
      return old !== undefined && old.image !== p.image;
    })
    .map((p) => ({ id: p.id, image: p.image }));

  const postsToInsert = await Promise.all(newPosts.map(translate));

  await ctx.runMutation(internal.facebookPosts.mutations.applySync, {
    postsToInsert,
    idsToRemove,
    imagesToUpdate,
  });

  return {
    added: postsToInsert.length,
    removed: idsToRemove.length,
    imagesRefreshed: imagesToUpdate.length,
    totalFetched: latest.length,
  };
}

/** Called by the daily cron. */
export const syncFromFacebook = internalAction({
  args: {},
  handler: async (ctx): Promise<FacebookSyncResult> => runSync(ctx),
});

/** The admin dashboard's "Sync Facebook Posts" button. Signed-in users only. */
export const syncNow = action({
  args: {},
  handler: async (ctx): Promise<FacebookSyncResult> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new Error("Unauthorized: sign in to sync Facebook posts.");
    }
    return runSync(ctx);
  },
});
