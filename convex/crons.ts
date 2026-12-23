import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { EMAIL_SWEEP_MINUTES } from "./lib/emailRules";
import { EXPIRY_JOB_MINUTES } from "./lib/reconcile";

const crons = cronJobs();

// Refresh the homepage Facebook feed once a day: new posts, and fresh image
// links (Facebook expires them). 04:00 UTC is 06:00 or 07:00 in Cairo.
crons.daily(
  "sync facebook posts",
  { hourUTC: 4, minuteUTC: 0 },
  internal.facebookPosts.sync.syncFromFacebook,
);

// Paymob donations (YKPAY plan item 9, convex/paymob/reconcile.ts). Both run
// while donations are closed (R8) and do nothing while they are unavailable.
// Look up pending donations whose checkout expired, then expire them.
crons.interval(
  "expire abandoned donations",
  { minutes: EXPIRY_JOB_MINUTES },
  internal.paymob.reconcile.expireDue,
  {},
);

// Re-read the last 48 hours' donations and open refunds from Paymob.
// 01:30 UTC is 03:30 or 04:30 in Cairo.
crons.daily(
  "re-read recent donations",
  { hourUTC: 1, minuteUTC: 30 },
  internal.paymob.reconcile.dailyReread,
  {},
);

// Once a week, re-read the last 30 days' paid donations too: a refund made
// on Paymob's dashboard whose callback was lost. Friday 03:00 UTC.
crons.weekly(
  "re-read the last month's paid donations",
  { dayOfWeek: "friday", hourUTC: 3, minuteUTC: 0 },
  internal.paymob.reconcile.dailyReread,
  { paidOnly: true },
);

// Read every live monthly subscription back from Paymob and fix what
// differs (plan item 14, convex/paymob/subscriptionCheck.ts): missed
// payments, cancelled or suspended there, live there but ended here, and
// subscriptions on our plan that no gift knows. 02:00 UTC, after the
// re-read above.
crons.daily(
  "check monthly subscriptions",
  { hourUTC: 2, minuteUTC: 0 },
  internal.paymob.subscriptionCheck.dailySubscriptionCheck,
  {},
);

// Transactional email (plan item 16, convex/email/outbox.ts): hand due
// outbox rows to the sender. Does nothing while EMAIL_MODE is missing.
crons.interval(
  "send queued email",
  { minutes: EMAIL_SWEEP_MINUTES },
  internal.email.outbox.sweep,
  {},
);

// The donor page (YKPAY-17, convex/donations/manage.ts): delete expired
// private links and sessions, and old attempt counters. 02:15 UTC is 04:15
// or 05:15 in Cairo.
crons.daily(
  "delete expired donor links",
  { hourUTC: 2, minuteUTC: 15 },
  internal.donations.manage.deleteExpired,
  {},
);

export default crons;
