import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";

// The Paymob plans we created or adopted (YKPAY plan item 12, R7), one
// `paymobPlans` row each. Written only by the real client's ensurePlan
// (real.ts) and the fake's ensurePlanRow (fake.ts). A subscription is ours
// only when its plan is one of these rows for this mode and this MOTO
// integration: Paymob's API key is shared by test and live, so Paymob itself
// can't keep the modes apart.
//
// One shared plan per mode: savePlan runs in one Convex transaction, so two
// starts at the same moment can't both save a plan. The second finds the
// first's row and gets it back instead of saving its own (YKPAY-16).

const realModeValidator = v.union(v.literal("test"), v.literal("live"));

const planValidator = v.object({
  paymobPlanId: v.string(),
  name: v.string(),
  integrationId: v.number(),
  intervalDays: v.number(),
  useTransactionAmount: v.boolean(),
});

/** Our plans for this mode on this MOTO integration, newest first. */
export const ourPlans = internalQuery({
  args: { mode: realModeValidator, integrationId: v.number() },
  returns: v.array(planValidator),
  handler: async (ctx, { mode, integrationId }) => {
    const rows = await ctx.db
      .query("paymobPlans")
      .withIndex("by_mode", (q) => q.eq("mode", mode))
      .order("desc")
      .take(50);
    return rows
      .filter((row) => row.integrationId === integrationId)
      .map((row) => ({
        paymobPlanId: row.paymobPlanId,
        name: row.name,
        integrationId: row.integrationId,
        intervalDays: row.intervalDays,
        useTransactionAmount: row.useTransactionAmount,
      }));
  },
});

/**
 * Saves the shared plan once and returns the plan to use. When this mode
 * already has a saved plan with the same name, integration, interval and
 * `use_transaction_amount` (another start saved it first), that row wins and
 * is returned; nothing new is saved. Saving the same Paymob plan again
 * changes nothing either.
 */
export const savePlan = internalMutation({
  args: { mode: realModeValidator, plan: planValidator },
  returns: planValidator,
  handler: async (ctx, { mode, plan }) => {
    const rows = await ctx.db
      .query("paymobPlans")
      .withIndex("by_mode", (q) => q.eq("mode", mode))
      .order("asc")
      .take(50);
    const winner = rows.find(
      (row) =>
        row.paymobPlanId === plan.paymobPlanId ||
        (row.name === plan.name &&
          row.integrationId === plan.integrationId &&
          row.intervalDays === plan.intervalDays &&
          row.useTransactionAmount === plan.useTransactionAmount),
    );
    if (winner) {
      return {
        paymobPlanId: winner.paymobPlanId,
        name: winner.name,
        integrationId: winner.integrationId,
        intervalDays: winner.intervalDays,
        useTransactionAmount: winner.useTransactionAmount,
      };
    }
    const elsewhere = await ctx.db
      .query("paymobPlans")
      .withIndex("by_paymob_plan", (q) =>
        q.eq("paymobPlanId", plan.paymobPlanId),
      )
      .first();
    // The same Paymob plan saved under another mode is never shared (R7).
    if (elsewhere) throw new Error("PAYMOB_PLAN_OTHER_MODE");
    await ctx.db.insert("paymobPlans", {
      mode,
      ...plan,
      createdAt: Date.now(),
    });
    return plan;
  },
});
