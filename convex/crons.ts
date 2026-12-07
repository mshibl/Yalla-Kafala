import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Refresh the homepage Facebook feed once a day: new posts, and fresh image
// links (Facebook expires them). 04:00 UTC is 06:00 or 07:00 in Cairo.
crons.daily(
  "sync facebook posts",
  { hourUTC: 4, minuteUTC: 0 },
  internal.facebookPosts.sync.syncFromFacebook,
);

export default crons;
