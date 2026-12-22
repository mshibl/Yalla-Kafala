import { v } from "convex/values";
import { query } from "../_generated/server";
import { type DonationEnv, isLiveDeployment } from "../donations/settings";
import { requireFinance } from "../lib/finance";
import { DONOR_EMAIL_KINDS, previewDonorEmails } from "./templates";

/**
 * The finance-only email preview (YKPAY plan item 16): every donor template
 * in English and Arabic, rendered with made-up data (no donor, no row is
 * read). Refused on the live deployment: there it returns
 * `{ available: false }`. The admin page is /admin/email-preview.
 */
export const templates = query({
  args: { mode: v.union(v.literal("test"), v.literal("live")) },
  returns: v.union(
    v.object({ available: v.literal(false) }),
    v.object({
      available: v.literal(true),
      emails: v.array(
        v.object({
          kind: v.union(...DONOR_EMAIL_KINDS.map((kind) => v.literal(kind))),
          language: v.union(v.literal("en"), v.literal("ar")),
          subject: v.string(),
          text: v.string(),
          html: v.string(),
        }),
      ),
    }),
  ),
  handler: async (ctx, { mode }) => {
    await requireFinance(ctx);
    if (isLiveDeployment(process.env as DonationEnv)) {
      return { available: false as const };
    }
    return { available: true as const, emails: previewDonorEmails(mode) };
  },
});
