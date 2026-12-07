"use client";

import { usePreloadedQuery, type Preloaded } from "convex/react";
import type { api } from "../../../../convex/_generated/api";
import { FacebookPost } from "./FacebookPost";

/**
 * Starts from the posts the page was built with, then follows Convex live, so
 * the daily sync (convex/crons.ts) shows without rebuilding the page.
 */
export const LivePosts = ({
  preloaded,
}: {
  preloaded: Preloaded<typeof api.facebookPosts.queries.getFacebookPosts>;
}) => {
  const posts = usePreloadedQuery(preloaded);
  if (posts.length === 0) return null;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      {posts.map((post, index) => (
        <FacebookPost key={post.id} post={post} index={index} />
      ))}
    </div>
  );
};
