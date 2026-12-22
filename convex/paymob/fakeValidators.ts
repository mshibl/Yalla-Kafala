import { v, type Infer } from "convex/values";
import { paymobErrorCodeValidator } from "./errors";
import type { FakeTransactionFields } from "./fakeCallbacks";

// Validators for the fake Paymob's tables (YKPAY-8, convex/schema.ts). The
// fake keeps no donor detail and no key: references, amounts and fake IDs
// only.

export const fakeMethodValidator = v.union(
  v.literal("card"),
  v.literal("wallet"),
);

/** One fake transaction: a payment, a renewal or a refund (a child). */
export const fakeTransactionFieldsValidator = v.object({
  transactionId: v.string(),
  paymobOrderId: v.optional(v.string()),
  reference: v.optional(v.string()),
  amountPiastres: v.int64(),
  success: v.boolean(),
  pending: v.boolean(),
  sourceType: fakeMethodValidator,
  integrationId: v.number(),
  refundedPiastres: v.int64(),
  isVoided: v.boolean(),
  isRefund: v.boolean(),
  parentTransactionId: v.optional(v.string()),
  createdAt: v.number(),
});

type ValidatorMatchesFields =
  Infer<typeof fakeTransactionFieldsValidator> extends FakeTransactionFields
    ? FakeTransactionFields extends Infer<typeof fakeTransactionFieldsValidator>
      ? true
      : never
    : never;
// Fails the typecheck if the validator and the plain type drift apart.
export const fakeTransactionFieldsMatch: ValidatorMatchesFields = true;

export const fakeSubscriptionStateValidator = v.union(
  v.literal("active"),
  v.literal("suspended"),
  v.literal("canceled"),
);

export const subscriptionTriggerValidator = v.union(
  v.literal("Subscription Created"),
  v.literal("Successful Transaction"),
  v.literal("Failed Transaction"),
  v.literal("canceled"),
  v.literal("suspended"),
  v.literal("resumed"),
);

/**
 * How the fake delivers its next callbacks (`pnpm paymob:simulate`):
 * `send` at once, `lose` (never sent), `delay` by some seconds, or `hold`
 * until `release` (which can send them in reverse, to reorder them).
 */
export const fakeDeliveryModeValidator = v.union(
  v.literal("send"),
  v.literal("lose"),
  v.literal("delay"),
  v.literal("hold"),
);

export const fakeCallbackStateValidator = v.union(
  v.literal("queued"),
  v.literal("held"),
  v.literal("lost"),
  v.literal("sent"),
  v.literal("failed"),
);

/** The client methods a queued failure can name (failNextCall). */
export const FAKE_CLIENT_METHODS = [
  "startPayment",
  "getTransaction",
  "lookUpByReference",
  "lookUpByOrderId",
  "ensurePlan",
  "startSubscription",
  "getSubscription",
  "findSubscriptionByTransaction",
  "listPlanSubscriptions",
  "listSubscriptionTransactions",
  "cancel",
  "refund",
] as const;
export type FakeClientMethod = (typeof FAKE_CLIENT_METHODS)[number];

export const fakeClientMethodValidator = v.union(
  ...FAKE_CLIENT_METHODS.map((m) => v.literal(m)),
);

export { paymobErrorCodeValidator };
