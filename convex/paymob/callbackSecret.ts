import { internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { donationSettings, type DonationSettings } from "../donations/settings";

// The secret a callback's HMAC is checked with (R1), for the callback
// routes YKPAY-10 adds:
//
//   const secret = await paymobCallbackSecret(ctx);
//   if (!secret || !(await verifyTransactionHmac(obj, hmac, secret))) → 403
//
// - `test` and `live`: PAYMOB_HMAC_SECRET.
// - `fake`: the fake's own secret, random per deployment and kept in
//   `paymobFakeState` (never in the source, so no one can sign a callback
//   from reading the code). Only in fake mode, which live refuses.
// - Donations unavailable: null, so every callback is refused.

export async function paymobCallbackSecret(
  ctx: Pick<ActionCtx, "runMutation">,
  settings: DonationSettings = donationSettings(),
): Promise<string | null> {
  if (!settings.available) return null;
  if (settings.mode === "fake") {
    return await ctx.runMutation(internal.paymob.fakeState.hmacSecret, {});
  }
  return settings.paymob.hmacSecret || null;
}
