import { v } from "convex/values";
import { query } from "../_generated/server";
import { isDonationReference } from "../lib/reference";
import { secretMatches } from "../lib/secrets";
import {
  donationKindValidator,
  donationStateValidator,
  piastresValidator,
} from "./validators";

// The result page after Paymob's checkout (YKPAY plan item 11, R1, R6).
//
// Only the Next route `GET /api/donate/status` calls this, with the shared
// secret DONATION_START_SECRET and the reference it read from the donor's
// HTTP-only cookie (set by `/api/donate/return`). It answers from our own
// row, which only `applyTransaction` marks paid (R2): nothing Paymob put in
// the return address is believed. No donor detail is returned.

export const returnPageStatus = query({
  args: { secret: v.string(), reference: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      state: donationStateValidator,
      kind: donationKindValidator,
      amountPiastres: piastresValidator,
    }),
  ),
  handler: async (ctx, { secret, reference }) => {
    const expected = process.env.DONATION_START_SECRET;
    if (!expected || !secretMatches(secret, expected)) {
      throw new Error("Unauthorized");
    }
    if (!isDonationReference(reference)) return null;
    const row = await ctx.db
      .query("donations")
      .withIndex("by_reference", (q) => q.eq("reference", reference))
      .unique();
    if (!row) return null;
    return {
      state: row.state,
      kind: row.kind,
      amountPiastres: row.amountPiastres,
    };
  },
});
