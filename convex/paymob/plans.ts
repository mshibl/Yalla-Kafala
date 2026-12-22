import { v } from "convex/values";
import { internalMutation, internalQuery } from "../_generated/server";

// The Paymob plans we created or adopted (YKPAY plan item 12, R7), one
// `paymobPlans` row each. Written only by the real client's ensurePlan
// (real.ts). A subscription is ours only when its plan is one of these rows
// for this mode and this MOTO integration: Paymob's API key is shared by
// test and live, so Paymob itself can't keep the modes apart.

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

/** Saves a plan once; saving the same Paymob plan again changes nothing. */
export const savePlan = internalMutation({
  args: { mode: realModeValidator, plan: planValidator },
  returns: v.null(),
  handler: async (ctx, { mode, plan }) => {
    const existing = await ctx.db
      .query("paymobPlans")
      .withIndex("by_paymob_plan", (q) =>
        q.eq("paymobPlanId", plan.paymobPlanId),
      )
      .first();
    if (existing) return null;
    await ctx.db.insert("paymobPlans", {
      mode,
      ...plan,
      createdAt: Date.now(),
    });
    return null;
  },
});
