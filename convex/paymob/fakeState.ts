import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import { donationSettings, type DonationSettings } from "../donations/settings";
import { randomHex } from "../lib/reference";

// The fake Paymob's one state row and its mode guard (YKPAY-8). Everything
// of the fake (client, checkout page, callbacks, `pnpm paymob:simulate`)
// starts with assertFakeMode, so none of it does anything unless
// PAYMOB_MODE is `fake`. A missing mode is never the fake, and the live
// deployment refuses `fake` (convex/donations/settings.ts), so on live every
// one of these throws.

/** True only when this deployment's donations run on the fake. */
export function isFakeMode(
  settings: DonationSettings = donationSettings(),
): boolean {
  return settings.available && settings.mode === "fake";
}

/** Throws PAYMOB_FAKE_ONLY unless PAYMOB_MODE is `fake` here. */
export function assertFakeMode(
  settings: DonationSettings = donationSettings(),
): void {
  if (!isFakeMode(settings)) throw new Error("PAYMOB_FAKE_ONLY");
}

/** The first ID the fake hands out; IDs are integers, like Paymob's. */
const FIRST_FAKE_ID = 100_000_001;

/** The state row, made on first use with a random HMAC secret. */
export async function fakeState(
  ctx: MutationCtx,
): Promise<Doc<"paymobFakeState">> {
  const row = await ctx.db.query("paymobFakeState").first();
  if (row) return row;
  const id = await ctx.db.insert("paymobFakeState", {
    // Random per deployment: a fake secret in the source would let anyone
    // sign callbacks (the plan's note on Vergelo).
    hmacSecret: randomHex(32),
    nextId: FIRST_FAKE_ID,
    delivery: "send",
    deliveryRemaining: 0,
  });
  const created = await ctx.db.get(id);
  if (!created) throw new Error("PAYMOB_FAKE_STATE_MISSING");
  return created;
}

/** The next fake integer ID, as text. */
export async function nextFakeId(ctx: MutationCtx): Promise<string> {
  const state = await fakeState(ctx);
  await ctx.db.patch(state._id, { nextId: state.nextId + 1 });
  return String(state.nextId);
}

/**
 * The fake's HMAC secret, for signing callbacks and for the callback route
 * to verify them in fake mode (callbackSecret.ts). Never logged or printed.
 */
export const hmacSecret = internalMutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    assertFakeMode();
    return (await fakeState(ctx)).hmacSecret;
  },
});
