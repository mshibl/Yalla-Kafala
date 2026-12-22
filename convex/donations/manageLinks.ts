import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { EMAIL_SITE_URL } from "../email/templates";
import {
  RECEIPT_LINK_TTL_MS,
  REQUESTED_LINK_TTL_MS,
  hashManageToken,
  linkTokenForOutbox,
  manageLinkUrl,
  manageSiteBase,
} from "../lib/manageLink";

// Making the private link a donor mail carries (plan item 13, YKPAY-17,
// R6). Called by convex/email/outbox.ts while it builds a monthly mail.
// See convex/lib/manageLink.ts for how links and sessions work.

/** The site the link opens on: DONOR_SITE_URL, else the Egypt site. */
export function donorSiteBase(): string {
  return manageSiteBase(process.env.DONOR_SITE_URL, EMAIL_SITE_URL);
}

/**
 * The link for one outbox row, saving its hash the first time. The token
 * comes from the row's ID, so a retry builds the same mail. Returns null
 * when the shared secret is missing: the mail then tells the donor to
 * write to us instead. The token is returned only to be put in the mail.
 */
export async function ensureManageLink(
  ctx: MutationCtx,
  args: {
    outboxId: Id<"emailOutbox">;
    monthlyGiftId: Id<"monthlyGifts">;
    requested: boolean;
    now: number;
  },
): Promise<{ token: string; url: string } | null> {
  const secret = process.env.DONATION_START_SECRET;
  if (!secret) return null;
  const token = await linkTokenForOutbox(secret, args.outboxId);
  const tokenHash = await hashManageToken(token);
  const existing = await ctx.db
    .query("donorManageTokens")
    .withIndex("by_outbox", (q) => q.eq("outboxId", args.outboxId))
    .first();
  if (!existing) {
    await ctx.db.insert("donorManageTokens", {
      kind: "link",
      tokenHash,
      monthlyGiftId: args.monthlyGiftId,
      outboxId: args.outboxId,
      expiresAt:
        args.now +
        (args.requested ? REQUESTED_LINK_TTL_MS : RECEIPT_LINK_TTL_MS),
      createdAt: args.now,
    });
  } else if (existing.tokenHash !== tokenHash) {
    // The secret changed since the first try: this try's mail carries the
    // new token, so the row follows it.
    await ctx.db.patch(existing._id, { tokenHash });
  }
  return { token, url: manageLinkUrl(donorSiteBase(), token) };
}
