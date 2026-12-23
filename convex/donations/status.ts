import { v } from "convex/values";
import { query } from "../_generated/server";
import { isDonationReference } from "../lib/reference";
import { secretMatches } from "../lib/secrets";
import { donationSettings, walletOffered } from "./settings";
import {
  donationKindValidator,
  donationStateValidator,
  paymobModeValidator,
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
      mode: paymobModeValidator,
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
      mode: row.mode,
    };
  },
});

/**
 * Whether the public donate form may show (YKPAY plan item 10, R8). Read by
 * the browser after the pre-rendered donate page loads, never at build time.
 * Open only when Paymob is available in this deployment's mode and
 * DONATIONS_OPEN is on. Answers nothing else: no mode, no reason.
 */
export const publicStatus = query({
  args: {},
  returns: v.object({
    open: v.boolean(),
    monthly: v.boolean(),
    wallet: v.boolean(),
  }),
  handler: async () => {
    const settings = donationSettings();
    return {
      open: settings.available && settings.open,
      monthly: settings.available && settings.monthly,
      wallet: walletOffered(settings),
    };
  },
});
