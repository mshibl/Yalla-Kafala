"use server";
import type { FacebookPostType } from "@/lib/types";
import { fetchQuery } from "convex/nextjs";
import { api } from "../../../convex/_generated/api";
import { auth } from "@clerk/nextjs/server";
import { revalidatePath } from "next/cache";
import { runFacebookSync } from "../facebookSync";

/**
 * fetchFacebookPosts.ts
 *
 * This module defines the fetchFacebookPosts server action, which is responsible for:
 *   - Fetching the latest posts from a specific Facebook page using the Facebook Graph API.
 *   - Translating post content between Arabic and English as needed.
 *   - Synchronizing the latest posts with Convex (adding new posts, removing outdated ones).
 *   - Returning the most recent 4 posts, sorted by date (descending).
 */
export const fetchFacebookPosts: () => Promise<
  FacebookPostType[]
> = async () => {
  try {
    // Fetch the stored Facebook posts directly from Convex
    return await fetchQuery(api.facebookPosts.queries.getFacebookPosts, {
      limit: 4,
    });
  } catch (error) {
    console.error("Error fetching Facebook posts:", error);
    if (error instanceof Error) {
      console.error("Error details:", error.message);
    }
    return [];
  }
};

export const syncFacebookPostsAction = async (): Promise<{
  success: boolean;
  message: string;
}> => {
  try {
    const { userId } = await auth();
    if (!userId) {
      return {
        success: false,
        message:
          "Unauthorized: Only authenticated admins can sync Facebook posts.",
      };
    }

    const result = await runFacebookSync();
    if (!result.ok) {
      console.error(
        "INTERNAL_SYNC_SECRET is not set; Facebook sync is disabled.",
      );
      return {
        success: false,
        message:
          "Facebook sync is not configured: INTERNAL_SYNC_SECRET is missing on the server.",
      };
    }

    // Revalidate homepage cache on-demand
    revalidatePath("/[region]/[locale]", "page");

    return {
      success: true,
      message: "Facebook posts synced successfully.",
    };
  } catch (error) {
    console.error("Error syncing Facebook posts:", error);
    return {
      success: false,
      message:
        error instanceof Error
          ? error.message
          : "Failed to sync Facebook posts.",
    };
  }
};
