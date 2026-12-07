import type { FacebookPostType } from "@/lib/types";
import { generateTranslatedText } from "./actions/ai/generateTranslatedText";
import { fetchQuery, fetchMutation } from "convex/nextjs";
import { api } from "../../convex/_generated/api";
import { env } from "@/env";

interface FacebookPagingCursors {
  before: string;
  after: string;
}

interface FacebookPaging {
  cursors: FacebookPagingCursors;
  next?: string;
}

interface FacebookResponse {
  data: any[];
  paging: FacebookPaging;
}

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

// Helper to map a raw Facebook post to internal structure
function mapFacebookPost(post: any): FacebookPostType {
  return {
    id: post.id,
    image: post.full_picture || "",
    contentEn: post.message || "", // Will be translated if needed
    contentAr: post.message || "", // Will be translated if needed
    date: post.created_time,
    likes: post.reactions?.summary?.total_count || 0,
    comments: post.comments?.summary?.total_count || 0,
    shares: post.shares?.count || 0,
    permalink: post.permalink_url || "",
  };
}

// Helper to fetch posts from Facebook API (with pagination)
async function fetchPostsFromFacebook(
  minPosts: number,
): Promise<FacebookPostType[]> {
  const latestFacebookPosts: FacebookPostType[] = [];
  let nextPageUrl: string | null =
    `https://graph.facebook.com/v20.0/469771757195549/posts?limit=10&fields=message,created_time,permalink_url,full_picture,attachments{media_type,type,subattachments{media_type,type}},id,comments.summary(true),reactions.summary(true),shares&access_token=${process.env.FACEBOOK_PAGE_ACCESS_TOKEN}`;

  while (latestFacebookPosts.length < minPosts && nextPageUrl !== null) {
    const response = await fetch(nextPageUrl, {
      method: "GET",
      cache: "no-store", // image links expire; never reuse a cached response
    });
    if (!response.ok) {
      console.error("Facebook API response not OK:", {
        status: response.status,
        statusText: response.statusText,
      });
      break;
    }
    const data: FacebookResponse = await response.json();
    if (!Array.isArray(data.data)) {
      console.error("Facebook posts data is not an array:", data);
      break;
    }
    const posts = data.data
      .filter((post) => !isVideoPost(post))
      .map(mapFacebookPost);
    latestFacebookPosts.push(...posts);
    nextPageUrl = data.paging?.next || null;
  }
  return latestFacebookPosts.slice(0, minPosts);
}

// Helper to translate posts
async function translatePosts(
  posts: FacebookPostType[],
): Promise<FacebookPostType[]> {
  return Promise.all(
    posts.map(async (post) => {
      const translatedPost = await generateTranslatedText({
        text: post.contentEn,
        system: translationSystemPrompt,
      });
      return {
        ...post,
        contentAr: translatedPost?.arabic ?? post.contentAr,
        contentEn: translatedPost?.english ?? post.contentEn,
      };
    }),
  );
}

// Helper to sync DB with Facebook posts
async function syncDatabaseWithFacebook(
  dbPosts: FacebookPostType[],
  latestPosts: FacebookPostType[],
  secret: string,
) {
  const dbPostIds = new Set(dbPosts.map((post) => String(post.id)));
  const latestPostIds = new Set(latestPosts.map((post) => String(post.id)));
  const newPosts = latestPosts.filter((post) => !dbPostIds.has(post.id));
  const removedPosts = dbPosts.filter((post) => !latestPostIds.has(post.id));

  const idsToRemove = removedPosts.map((post) => post.id);

  // Check for changed images in kept posts
  const keptPosts = dbPosts.filter((post) => latestPostIds.has(post.id));
  const latestPostsMap = new Map(
    latestPosts.map((post) => [String(post.id), post]),
  );
  const imagesToUpdate: { id: string; image: string }[] = [];

  for (const dbPost of keptPosts) {
    const latestPost = latestPostsMap.get(String(dbPost.id));
    if (latestPost && dbPost.image !== latestPost.image) {
      imagesToUpdate.push({ id: dbPost.id, image: latestPost.image });
      dbPost.image = latestPost.image; // sync locally in memory
    }
  }

  let translatedNewPosts: FacebookPostType[] = [];
  if (newPosts.length > 0) {
    translatedNewPosts = await translatePosts(newPosts);
  }

  // Call the single sync mutation in Convex
  await fetchMutation(api.facebookPosts.mutations.syncFacebookPosts, {
    secret,
    postsToInsert: translatedNewPosts,
    idsToRemove,
    imagesToUpdate,
  });

  return { translatedNewPosts, removedPosts };
}

export type FacebookSyncResult =
  | {
      ok: true;
      added: number;
      removed: number;
      imagesRefreshed: number;
      totalFetched: number;
    }
  | { ok: false; reason: "missing-sync-secret" };

/**
 * Plain server function shared by the admin action and the daily cron:
 * fetch the latest posts from Facebook and bring Convex in line (insert new,
 * remove gone, refresh image links of posts that are kept). Does no auth.
 */
export async function runFacebookSync(): Promise<FacebookSyncResult> {
  const syncSecret = env.INTERNAL_SYNC_SECRET;
  if (!syncSecret) return { ok: false, reason: "missing-sync-secret" };

  const dbPosts = await fetchQuery(api.facebookPosts.queries.getFacebookPosts, {
    limit: 100,
  });
  const latestPosts = await fetchPostsFromFacebook(4);
  const before = dbPosts.map((p) => ({ id: p.id, image: p.image }));
  const { translatedNewPosts, removedPosts } = await syncDatabaseWithFacebook(
    dbPosts,
    latestPosts,
    syncSecret,
  );
  const imagesRefreshed = dbPosts.filter((p) => {
    const old = before.find((b) => b.id === p.id);
    return old !== undefined && old.image !== p.image;
  }).length;

  return {
    ok: true,
    added: translatedNewPosts.length,
    removed: removedPosts.length,
    imagesRefreshed,
    totalFetched: latestPosts.length,
  };
}
