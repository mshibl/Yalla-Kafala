import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  internalMutation,
  internalQuery,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "../_generated/server";
import { enqueueEmail } from "../email/outbox";
import {
  LIMIT_COUNTER_KEEP_MS,
  UNKNOWN_IP,
  UNKNOWN_IP_FACTOR,
  emailForLimit,
  ipForLimit,
  limitKey,
} from "../lib/attemptLimits";
import {
  DONOR_EMAIL_MAX,
  DONOR_EMAIL_PATTERN,
  attemptAllowed,
} from "../lib/donationStart";
import {
  MANAGE_LINK_COOLDOWN_MS,
  MANAGE_LINK_LIMITS,
  MANAGE_LINK_MAX_GIFTS,
  MANAGE_PAYMENTS_SHOWN,
  SESSION_TTL_MS,
  hashManageToken,
  isManageToken,
  linkTokenForOutbox,
  manageLinkUrl,
  tokenUsable,
} from "../lib/manageLink";
import { secretMatches } from "../lib/secrets";
import { donorSiteBase } from "./manageLinks";
import {
  donationSettings,
  isLiveDeployment,
  type DonationEnv,
} from "./settings";
import { giftStopResultValidator, requestGiftStop } from "./stop";
import {
  donationStateValidator,
  languageValidator,
  monthlyGiftStateValidator,
  paymobModeValidator,
  piastresValidator,
} from "./validators";

// The donor page (YKPAY plan item 13, YKPAY-17, R6). Donors have no
// account: a private link in their monthly emails opens the page for one
// gift. See convex/lib/manageLink.ts.
//
// Only the Next routes under `/api/donate/manage` call these, with the
// shared secret DONATION_START_SECRET; without it they throw before
// reading anything. Opening a link or the page changes nothing about the
// gift: it only adds a session row. Only `stop` (and a change, started by
// `startChange` in convex/donations/start.ts, YKPAY-18) acts on the gift.
// Nothing here logs a token, an address or a donor detail.

function checkSecret(secret: string) {
  const expected = process.env.DONATION_START_SECRET;
  if (!expected || !secretMatches(secret, expected)) {
    throw new Error("Unauthorized");
  }
}

/** How many replacements the page follows from the session's gift. */
const MAX_REPLACEMENT_HOPS = 5;

/**
 * The gift a session manages, or null for an unknown, expired or malformed
 * session. A gift replaced by a change (YKPAY-18) hands over to its paid
 * replacement, so the same link and session keep working after a change:
 * an unpaid replacement is never followed, the old gift stays in charge.
 */
async function sessionGift(
  ctx: QueryCtx,
  sessionToken: string,
): Promise<Doc<"monthlyGifts"> | null> {
  if (!isManageToken(sessionToken)) return null;
  const sessionHash = await hashManageToken(sessionToken);
  const session = await ctx.db
    .query("donorManageTokens")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", sessionHash))
    .first();
  if (
    !session ||
    session.kind !== "session" ||
    !tokenUsable(session, Date.now())
  ) {
    return null;
  }
  let gift = await ctx.db.get(session.monthlyGiftId);
  for (let hop = 0; gift && hop < MAX_REPLACEMENT_HOPS; hop++) {
    if (gift.stopReason !== "replaced") break;
    const from: Id<"monthlyGifts"> = gift._id;
    const replacements = await ctx.db
      .query("monthlyGifts")
      .withIndex("by_replaces", (q) => q.eq("replacesGiftId", from))
      .order("desc")
      .take(20);
    const paid = replacements.find(
      (row) => row.state !== "pending" && row.lastPaidAt !== undefined,
    );
    if (!paid) break;
    gift = paid;
  }
  return gift;
}

/**
 * Swaps a link for a session. `sessionToken` is a random token the Next
 * route made and keeps only in the HTTP-only cookie; its hash is saved for
 * the link's gift. Returns the gift's language for the redirect, or null
 * for an unknown, expired or malformed link (one answer for all three).
 * A link can be opened again until it expires.
 */
export const openLink = mutation({
  args: { secret: v.string(), token: v.string(), sessionToken: v.string() },
  returns: v.union(v.null(), v.object({ language: languageValidator })),
  handler: async (ctx, { secret, token, sessionToken }) => {
    checkSecret(secret);
    if (!isManageToken(token) || !isManageToken(sessionToken)) return null;
    const now = Date.now();
    const linkHash = await hashManageToken(token);
    const link = await ctx.db
      .query("donorManageTokens")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", linkHash))
      .first();
    if (!link || link.kind !== "link" || !tokenUsable(link, now)) return null;
    const gift = await ctx.db.get(link.monthlyGiftId);
    if (!gift) return null;
    await ctx.db.insert("donorManageTokens", {
      kind: "session",
      tokenHash: await hashManageToken(sessionToken),
      monthlyGiftId: gift._id,
      expiresAt: now + SESSION_TTL_MS,
      createdAt: now,
    });
    return { language: gift.language };
  },
});

const paymentValidator = v.object({
  amountPiastres: piastresValidator,
  state: donationStateValidator,
  at: v.number(),
});

/** When a payment happened, as the page shows it. */
function paymentTime(row: Doc<"donations">): number {
  return (
    row.paidAt ??
    row.failedAt ??
    row.refundedAt ??
    row.voidedAt ??
    row.createdAt
  );
}

/** Payments the page lists: settled ones, not open or abandoned checkouts. */
const SHOWN_PAYMENT_STATES: ReadonlySet<Doc<"donations">["state"]> = new Set([
  "paid",
  "partly_refunded",
  "refunded",
  "voided",
  "failed",
]);

/**
 * What the page shows for the session's gift, and only that gift: amount,
 * state, next date, the card's last four digits, the last payments, and
 * the donor's name, email and phone (masked on screen). Null for an
 * unknown or expired session.
 */
export const view = query({
  args: { secret: v.string(), sessionToken: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      language: languageValidator,
      state: monthlyGiftStateValidator,
      amountPiastres: piastresValidator,
      test: v.boolean(),
      nextChargeAt: v.optional(v.number()),
      cardLastFour: v.optional(v.string()),
      startedAt: v.number(),
      donorName: v.string(),
      donorEmail: v.string(),
      donorPhone: v.string(),
      payments: v.array(paymentValidator),
    }),
  ),
  handler: async (ctx, { secret, sessionToken }) => {
    checkSecret(secret);
    const gift = await sessionGift(ctx, sessionToken);
    if (!gift) return null;
    const recent = await ctx.db
      .query("donations")
      .withIndex("by_monthly_gift_created", (q) =>
        q.eq("monthlyGiftId", gift._id),
      )
      .order("desc")
      .take(MANAGE_PAYMENTS_SHOWN * 4);
    const payments = recent
      .filter((row) => SHOWN_PAYMENT_STATES.has(row.state))
      .slice(0, MANAGE_PAYMENTS_SHOWN)
      .map((row) => ({
        amountPiastres: row.amountPiastres,
        state: row.state,
        at: paymentTime(row),
      }));
    const charging = gift.state === "active" || gift.state === "payment_failed";
    return {
      language: gift.language,
      state: gift.state,
      amountPiastres: gift.amountPiastres,
      test: gift.mode !== "live",
      nextChargeAt: charging ? gift.nextChargeAt : undefined,
      cardLastFour:
        gift.cardLastFour && /^\d{4}$/.test(gift.cardLastFour)
          ? gift.cardLastFour
          : undefined,
      startedAt: gift.createdAt,
      donorName: gift.donorName,
      donorEmail: gift.donorEmail,
      donorPhone: gift.donorPhone,
      payments,
    };
  },
});

/**
 * The donor's stop button, after they confirmed it on the page (YKPAY-18).
 * The shared stop (convex/donations/stop.ts): the gift is `stopping` until
 * Paymob confirms, and only then `stopped`. Pressing twice changes nothing
 * more. Null for an unknown or expired session.
 */
export const stop = mutation({
  args: { secret: v.string(), sessionToken: v.string() },
  returns: v.union(v.null(), giftStopResultValidator),
  handler: async (ctx, { secret, sessionToken }) => {
    checkSecret(secret);
    const gift = await sessionGift(ctx, sessionToken);
    if (!gift) return null;
    return await requestGiftStop(ctx, {
      monthlyGiftId: gift._id,
      reason: "donor",
      actor: "donor",
    });
  },
});

/** What a change from the donor page needs (convex/donations/start.ts). */
export const giftForChange = internalQuery({
  args: { sessionToken: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      monthlyGiftId: v.id("monthlyGifts"),
      state: monthlyGiftStateValidator,
      mode: paymobModeValidator,
      language: languageValidator,
      donorName: v.string(),
      donorEmail: v.string(),
      donorPhone: v.string(),
    }),
  ),
  handler: async (ctx, { sessionToken }) => {
    const gift = await sessionGift(ctx, sessionToken);
    if (!gift) return null;
    return {
      monthlyGiftId: gift._id,
      state: gift.state,
      mode: gift.mode,
      language: gift.language,
      donorName: gift.donorName,
      donorEmail: gift.donorEmail,
      donorPhone: gift.donorPhone,
    };
  },
});

/** Counts one request for `key`; false when its window is full. */
async function countRequest(
  ctx: MutationCtx,
  key: string,
  limit: number,
  now: number,
): Promise<boolean> {
  const row = await ctx.db
    .query("donationStartLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const next = attemptAllowed(row, limit, now, MANAGE_LINK_LIMITS.windowMs);
  if (!next.allowed) return false;
  const value = { windowStart: next.windowStart, count: next.count };
  if (row) await ctx.db.patch(row._id, value);
  else await ctx.db.insert("donationStartLimits", { key, ...value });
  return true;
}

/** Gifts a new link can be sent for: still charging or stopping. */
const LINKABLE_GIFT_STATES: ReadonlySet<Doc<"monthlyGifts">["state"]> = new Set(
  ["active", "payment_failed", "stopping"],
);

/**
 * "Email me a new link". Answers the same whether or not the address has a
 * gift: `sent` for any valid address within the limits (per IP and per
 * email, counted either way), `too_many` past them, `invalid` for
 * something that isn't an email address. Each of the address's gifts in
 * this deployment's mode gets its own manage link mail.
 */
export const requestLink = mutation({
  args: {
    secret: v.string(),
    email: v.string(),
    clientIp: v.optional(v.string()),
  },
  returns: v.union(
    v.literal("sent"),
    v.literal("too_many"),
    v.literal("invalid"),
  ),
  handler: async (ctx, { secret, email: rawEmail, clientIp }) => {
    checkSecret(secret);
    const email = rawEmail.trim().toLowerCase();
    if (
      email === "" ||
      email.length > DONOR_EMAIL_MAX ||
      !DONOR_EMAIL_PATTERN.test(email)
    ) {
      return "invalid";
    }
    const now = Date.now();
    const ip = ipForLimit(clientIp);
    const ipKey = await limitKey("manage-ip", ip, secret);
    const ipLimit =
      MANAGE_LINK_LIMITS.perIp * (ip === UNKNOWN_IP ? UNKNOWN_IP_FACTOR : 1);
    if (!(await countRequest(ctx, ipKey, ipLimit, now))) return "too_many";
    const emailKey = await limitKey(
      "manage-email",
      emailForLimit(email),
      secret,
    );
    if (
      !(await countRequest(ctx, emailKey, MANAGE_LINK_LIMITS.perEmail, now))
    ) {
      return "too_many";
    }

    const settings = donationSettings();
    if (!settings.available) return "sent";
    const gifts = await ctx.db
      .query("monthlyGifts")
      .withIndex("by_email_created", (q) => q.eq("donorEmail", email))
      .order("desc")
      .take(50);
    const linkable = gifts
      .filter(
        (gift) =>
          gift.mode === settings.mode &&
          LINKABLE_GIFT_STATES.has(gift.state) &&
          gift.firstDonationId !== undefined,
      )
      .slice(0, MANAGE_LINK_MAX_GIFTS);
    for (const gift of linkable) {
      if (!gift.firstDonationId) continue;
      await enqueueEmail(ctx, {
        kind: "manage_link",
        to: "donor",
        // One mail per gift per cooldown, however often it is asked for:
        // the mail already on its way carries a working link.
        dedupeKey: `manage_link:${gift._id}:${Math.floor(now / MANAGE_LINK_COOLDOWN_MS)}`,
        mode: gift.mode,
        language: gift.language,
        donationId: gift.firstDonationId,
        amountPiastres: gift.amountPiastres,
        eventAt: now,
      });
    }
    return "sent";
  },
});

/**
 * Local testing only (EMAIL_MODE=fake keeps mail with the link hidden):
 * the link a kept monthly mail carried, made again from its outbox row.
 * Refused on the live deployment and unless PAYMOB_MODE=fake.
 *
 *   npx convex run donations/manage:fakeLink '{"outboxId":"…"}'
 */
export const fakeLink = internalQuery({
  args: { outboxId: v.id("emailOutbox") },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, { outboxId }) => {
    const settings = donationSettings();
    if (
      isLiveDeployment(process.env as DonationEnv) ||
      !settings.available ||
      settings.mode !== "fake"
    ) {
      throw new Error("Only on a local backend with PAYMOB_MODE=fake");
    }
    const secret = process.env.DONATION_START_SECRET;
    if (!secret) return null;
    const link = await ctx.db
      .query("donorManageTokens")
      .withIndex("by_outbox", (q) => q.eq("outboxId", outboxId))
      .first();
    if (!link) return null;
    const token = await linkTokenForOutbox(secret, outboxId);
    return manageLinkUrl(donorSiteBase(), token);
  },
});

/** Rows of each kind deleted in one transaction. */
const DELETE_BATCH = 500;

/**
 * Daily cron: deletes expired links and sessions, and attempt counters
 * whose window is long over. A full batch runs again until nothing is left.
 */
export const deleteExpired = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("donorManageTokens")
      .withIndex("by_expires", (q) => q.lt("expiresAt", now))
      .take(DELETE_BATCH);
    const counters = await ctx.db
      .query("donationStartLimits")
      .withIndex("by_window_start", (q) =>
        q.lt("windowStart", now - LIMIT_COUNTER_KEEP_MS),
      )
      .take(DELETE_BATCH);
    for (const row of [...expired, ...counters]) await ctx.db.delete(row._id);
    if (expired.length === DELETE_BATCH || counters.length === DELETE_BATCH) {
      await ctx.scheduler.runAfter(
        0,
        internal.donations.manage.deleteExpired,
        {},
      );
    }
    return expired.length + counters.length;
  },
});
