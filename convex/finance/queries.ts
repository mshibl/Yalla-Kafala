import { query } from "../_generated/server";
import { financeUserId } from "../lib/finance";

/**
 * Whether the signed-in user holds the finance role. The admin menu uses it
 * to show or hide the donation pages. Hiding is only a convenience: every
 * donation admin function checks `requireFinance` on the server itself.
 */
export const isFinance = query({
  args: {},
  handler: async (ctx) => (await financeUserId(ctx)) !== null,
});
