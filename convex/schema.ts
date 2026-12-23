import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  checkoutClosedReasonValidator,
  checkoutStateValidator,
  currencyValidator,
  donationKindValidator,
  donationMethodValidator,
  donationStateValidator,
  emailKindValidator,
  emailStateValidator,
  languageValidator,
  monthlyGiftStateValidator,
  monthlyGiftStopReasonValidator,
  paymobEventStatusValidator,
  paymobModeValidator,
  piastresValidator,
  refundSourceValidator,
  refundStateValidator,
  staffAlertKindValidator,
  staffAlertStateValidator,
} from "./donations/validators";
import {
  fakeCallbackStateValidator,
  fakeClientMethodValidator,
  fakeDeliveryModeValidator,
  fakeMethodValidator,
  fakeSubscriptionStateValidator,
  fakeTransactionFieldsValidator,
  paymobErrorCodeValidator,
  subscriptionTriggerValidator,
} from "./paymob/fakeValidators";

export const storyCategory = v.union(v.literal("blog"), v.literal("article"));

export default defineSchema({
  boardMembers: defineTable({
    publish: v.boolean(),
    nameEn: v.string(),
    nameAr: v.string(),
    imageUrl: v.optional(v.string()),
    imageKey: v.optional(v.string()),
    bioEn: v.string(),
    bioAr: v.string(),
    type: v.union(v.literal("board"), v.literal("advisor")),
    country: v.union(v.literal("egypt"), v.literal("usa"), v.literal("all")),
  }),
  resources: defineTable({
    nameEn: v.string(),
    nameAr: v.string(),
    slug: v.string(),
    link: v.string(),
    uploadthingKey: v.string(),
  }).index("by_slug", ["slug"]),

  // Custom User Profile table mapped to Clerk IDs
  userProfiles: defineTable({
    userId: v.string(), // Clerk user ID (e.g. "user_...")
    profileApproved: v.boolean(),
    // Extra powers beyond being signed in. "finance" sees donor data and
    // refunds; only the internal mutations in convex/finance/roles.ts set it.
    roles: v.optional(v.array(v.literal("finance"))),
  }).index("by_userId", ["userId"]),

  carouselImages: defineTable({
    uploadthingKey: v.string(),
    src: v.string(),
    captionEn: v.optional(v.string()),
    captionAr: v.optional(v.string()),
    altDescription: v.string(),
    order: v.float64(),
  }).index("by_order", ["order"]),

  faqs: defineTable({
    questionEn: v.string(),
    questionAr: v.string(),
    answerEn: v.string(),
    answerAr: v.string(),
    publish: v.boolean(),
    featured: v.boolean(),
  }),

  stories: defineTable({
    titleEn: v.string(),
    titleAr: v.string(),
    contentEn: v.string(),
    contentAr: v.string(),
    descriptionEn: v.string(),
    descriptionAr: v.string(),
    imageUrl: v.string(),
    imageKey: v.string(),
    publish: v.boolean(),
    featured: v.boolean(),
    // Missing means "blog" (stories created before articles existed).
    category: v.optional(storyCategory),
  }),

  facebookPosts: defineTable({
    id: v.string(), // FB post ID
    image: v.string(),
    contentEn: v.string(),
    contentAr: v.string(),
    date: v.string(),
    likes: v.float64(),
    comments: v.float64(),
    shares: v.float64(),
    permalink: v.string(),
  })
    .index("by_fbId", ["id"])
    .index("by_date", ["date"]),

  emailSubscribers: defineTable({
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    email: v.string(),
  }).index("by_email", ["email"]),

  // ---- Donations through Paymob (YKPAY plan item 5) ----
  // Every amount is whole piastres (`piastresValidator`, a bigint): pounds
  // exist only on screen (R9). Every donation and monthly gift stores its
  // Paymob mode (R7). State changes are decided by the pure rules in
  // convex/lib/donationRules.ts and convex/lib/monthlyGiftRules.ts; only
  // `applyTransaction` marks money received or returned (R2). Donor names,
  // emails and phones are never logged (R6).

  // One row per payment attempt: a new row and reference for each try (U7).
  donations: defineTable({
    // Random hex (convex/lib/reference.ts), sent to Paymob as our reference.
    reference: v.string(),
    amountPiastres: piastresValidator,
    currency: currencyValidator,
    kind: donationKindValidator,
    // Card or wallet, once known (one-time checkout offers both).
    method: v.optional(donationMethodValidator),
    donorName: v.string(),
    // Stored lowercased and trimmed, for the by_email index.
    donorEmail: v.string(),
    donorPhone: v.string(),
    language: languageValidator,
    consentAt: v.number(),
    mode: paymobModeValidator,
    state: donationStateValidator,
    // Paymob's order ID from the intention (lookup when a callback is lost,
    // U11) and the transaction that settled this attempt.
    paymobOrderId: v.optional(v.string()),
    paymobTransactionId: v.optional(v.string()),
    refundedPiastres: piastresValidator,
    // Set by applyTransaction when Paymob's read-back can't be applied and
    // staff must look (a wrong amount or currency, a second payment, R3).
    // The details are in donationAudit and the open staffAlerts row.
    flag: v.optional(staffAlertKindValidator),
    flaggedAt: v.optional(v.number()),
    monthlyGiftId: v.optional(v.id("monthlyGifts")),
    // When the checkout stops being usable (plan item 9).
    expiresAt: v.optional(v.number()),
    // The expiry job's lookups (plan item 9, convex/paymob/reconcile.ts):
    // when it last asked Paymob about this pending row, and how many of
    // those asks failed in a row (staff are alerted after a few).
    lookedUpAt: v.optional(v.number()),
    lookupFailures: v.optional(v.number()),
    // The start endpoint (plan item 7, convex/donations/start.ts). The
    // form's one-time key: a repeat with it gets this row's checkout back.
    idempotencyKey: v.optional(v.string()),
    // `creating` before the Paymob call, `ready` with a checkout, `closed`
    // when creating it timed out or failed: closed rows are never handed out
    // again but are still looked up (a timed-out intention may exist).
    checkoutState: v.optional(checkoutStateValidator),
    checkoutClosedReason: v.optional(checkoutClosedReasonValidator),
    // Paymob's hosted checkout. Holds the intention's client secret: never
    // logged and never returned by an admin query.
    checkoutUrl: v.optional(v.string()),
    paymobIntentionId: v.optional(v.string()),
    // A finance user's Clerk ID when they started it while donations were
    // closed (R8).
    startedBy: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    failedAt: v.optional(v.number()),
    expiredAt: v.optional(v.number()),
    refundedAt: v.optional(v.number()),
    voidedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_reference", ["reference"])
    .index("by_paymob_transaction", ["paymobTransactionId"])
    .index("by_paymob_order", ["paymobOrderId"])
    .index("by_state_created", ["state", "createdAt"])
    // Money received in a date range (finance/donations:donationTotals).
    .index("by_mode_state_paid", ["mode", "state", "paidAt"])
    .index("by_email_created", ["donorEmail", "createdAt"])
    .index("by_monthly_gift_created", ["monthlyGiftId", "createdAt"])
    .index("by_idempotency_key", ["idempotencyKey", "createdAt"])
    .index("by_created", ["createdAt"]),

  // Attempt counters for the start endpoint (plan item 7): one per IP and
  // one per email, in fixed windows. `key` is "ip:" or "email:" and a
  // SHA-256 of the value (convex/lib/attemptLimits.ts), so no address or
  // email is stored here. Old counters are deleted daily.
  donationStartLimits: defineTable({
    key: v.string(),
    windowStart: v.number(),
    count: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_window_start", ["windowStart"]),

  // A monthly gift by card: one shared Paymob plan, one subscription each.
  monthlyGifts: defineTable({
    amountPiastres: piastresValidator,
    currency: currencyValidator,
    donorName: v.string(),
    donorEmail: v.string(),
    donorPhone: v.string(),
    language: languageValidator,
    mode: paymobModeValidator,
    state: monthlyGiftStateValidator,
    paymobSubscriptionId: v.optional(v.string()),
    paymobPlanId: v.optional(v.id("paymobPlans")),
    // The donation for the first payment.
    firstDonationId: v.optional(v.id("donations")),
    // The gift this one replaces (changed amount or card, plan item 13);
    // the old one is stopped once this one is paid.
    replacesGiftId: v.optional(v.id("monthlyGifts")),
    nextChargeAt: v.optional(v.number()),
    cardLastFour: v.optional(v.string()),
    lastPaidAt: v.optional(v.number()),
    lastFailedAt: v.optional(v.number()),
    stopRequestedAt: v.optional(v.number()),
    stopReason: v.optional(monthlyGiftStopReasonValidator),
    endedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_paymob_subscription", ["paymobSubscriptionId"])
    .index("by_state_created", ["state", "createdAt"])
    .index("by_state_next_charge", ["state", "nextChargeAt"])
    .index("by_email_created", ["donorEmail", "createdAt"])
    .index("by_first_donation", ["firstDonationId"])
    .index("by_replaces", ["replacesGiftId"])
    .index("by_created", ["createdAt"]),

  // The donor page's private links and sessions (plan item 13, YKPAY-17,
  // R6, convex/lib/manageLink.ts). Only a token's SHA-256 is stored, never
  // the token. A `link` is made when its mail is built (one per outbox row);
  // a `session` when a link is opened (the HTTP-only cookie). Each reads
  // exactly one gift. Expired rows are deleted daily.
  donorManageTokens: defineTable({
    kind: v.union(v.literal("link"), v.literal("session")),
    tokenHash: v.string(),
    monthlyGiftId: v.id("monthlyGifts"),
    // The mail that carries a link.
    outboxId: v.optional(v.id("emailOutbox")),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_outbox", ["outboxId"])
    .index("by_expires", ["expiresAt"]),

  // One verified Paymob callback: a hint to read back, never applied as it
  // came (R1). Only IDs and the trigger are kept, never the body (R6).
  paymobEvents: defineTable({
    kind: v.union(v.literal("transaction"), v.literal("subscription")),
    mode: paymobModeValidator,
    transactionId: v.optional(v.string()),
    orderId: v.optional(v.string()),
    subscriptionId: v.optional(v.string()),
    // Our reference as Paymob echoed it (`merchant_order_id`).
    reference: v.optional(v.string()),
    trigger: v.optional(v.string()),
    // Drops a repeat of the same callback.
    dedupeKey: v.string(),
    status: paymobEventStatusValidator,
    // What processing did, or the refusal / error code. Never body text.
    detail: v.optional(v.string()),
    attempts: v.number(),
    // When a failed read-back is tried again (convex/paymob/process.ts);
    // cleared once it succeeds or is given up and alerted.
    nextAttemptAt: v.optional(v.number()),
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
  })
    .index("by_dedupe", ["dedupeKey"])
    .index("by_transaction", ["transactionId"])
    .index("by_order", ["orderId"])
    .index("by_subscription", ["subscriptionId"])
    .index("by_reference", ["reference"])
    .index("by_status_received", ["status", "receivedAt"])
    .index("by_received", ["receivedAt"]),

  // A refund, from our admin or found from Paymob's dashboard. Claimed
  // before the POST; an uncertain one is looked up, never re-sent (R4).
  refunds: defineTable({
    donationId: v.id("donations"),
    mode: paymobModeValidator,
    amountPiastres: piastresValidator,
    reason: v.optional(v.string()),
    source: refundSourceValidator,
    state: refundStateValidator,
    // Clerk user ID of the finance user who asked, for admin refunds.
    requestedBy: v.optional(v.string()),
    paymobRefundTransactionId: v.optional(v.string()),
    // The PaymobError code when it failed or was uncertain.
    error: v.optional(v.string()),
    // An uncertain refund's lookups (convex/finance/refunds.ts): reads of
    // Paymob that didn't show it yet, and reads that failed.
    readsWithoutRefund: v.optional(v.number()),
    failedReads: v.optional(v.number()),
    // Paymob's refunded total read just before this refund was sent: only
    // an increase past it can be this refund (convex/lib/refundRules.ts).
    refundedBeforePiastres: v.optional(piastresValidator),
    createdAt: v.number(),
    settledAt: v.optional(v.number()),
  })
    .index("by_donation", ["donationId"])
    .index("by_paymob_transaction", ["paymobRefundTransactionId"])
    .index("by_state_created", ["state", "createdAt"]),

  // Who did what to a donation, gift or refund: state changes, admin views
  // and exports. Never donor details or callback bodies.
  donationAudit: defineTable({
    donationId: v.optional(v.id("donations")),
    monthlyGiftId: v.optional(v.id("monthlyGifts")),
    refundId: v.optional(v.id("refunds")),
    action: v.string(),
    fromState: v.optional(v.string()),
    toState: v.optional(v.string()),
    // "system", "donor", or a finance user's Clerk ID.
    actor: v.string(),
    detail: v.optional(v.string()),
    time: v.number(),
  })
    .index("by_donation_time", ["donationId", "time"])
    .index("by_monthly_gift_time", ["monthlyGiftId", "time"])
    .index("by_refund_time", ["refundId", "time"])
    .index("by_time", ["time"]),

  // The shared 30-day Paymob plan, one per mode (plan item 12). The mode is
  // part of the plan's name; we act only on plans we created (R7).
  paymobPlans: defineTable({
    mode: paymobModeValidator,
    paymobPlanId: v.string(),
    name: v.string(),
    intervalDays: v.number(),
    integrationId: v.number(),
    useTransactionAmount: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_mode", ["mode"])
    .index("by_paymob_plan", ["paymobPlanId"]),

  // Paymob's auth token, cached for 50 minutes (plan item 6). A secret: read
  // only by convex/paymob/real.ts, never returned to a client. `keyHash` is a
  // SHA-256 of the API key it came from, so a changed key gets a new token.
  paymobAuthTokens: defineTable({
    keyHash: v.string(),
    token: v.string(),
    expiresAt: v.number(),
  }).index("by_key_hash", ["keyHash"]),

  // Something staff must look at (R3, R5): saved here, emailed by plan
  // item 16, listed on the admin (item 17).
  staffAlerts: defineTable({
    kind: staffAlertKindValidator,
    mode: paymobModeValidator,
    state: staffAlertStateValidator,
    donationId: v.optional(v.id("donations")),
    monthlyGiftId: v.optional(v.id("monthlyGifts")),
    refundId: v.optional(v.id("refunds")),
    paymobTransactionId: v.optional(v.string()),
    paymobSubscriptionId: v.optional(v.string()),
    // A short code or note. Never donor details or callback bodies.
    detail: v.optional(v.string()),
    createdAt: v.number(),
    emailedAt: v.optional(v.number()),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.string()),
    // What the finance user who marked it handled wrote (admin, plan
    // item 17). Staff text: never shown outside the finance admin.
    resolvedNote: v.optional(v.string()),
  })
    .index("by_state_created", ["state", "createdAt"])
    .index("by_donation", ["donationId"])
    .index("by_monthly_gift", ["monthlyGiftId"])
    .index("by_paymob_transaction", ["paymobTransactionId"])
    .index("by_paymob_subscription", ["paymobSubscriptionId"])
    .index("by_created", ["createdAt"]),

  // Transactional email (plan item 16, convex/email/). A row is inserted in
  // the same mutation as the payment change or alert that causes it, keyed
  // by `dedupeKey` (convex/lib/emailRules.ts) so each event mails once. The
  // address is read at send time from the donation or the settings; it is
  // never copied here or logged. What the mail says is fixed at insert
  // (`amountPiastres`, `eventAt`), so every try sends the same mail under
  // the same Resend idempotency key.
  emailOutbox: defineTable({
    kind: emailKindValidator,
    to: v.union(v.literal("donor"), v.literal("staff")),
    dedupeKey: v.string(),
    // The payment mode of the row that caused it (R7).
    mode: paymobModeValidator,
    language: languageValidator,
    donationId: v.optional(v.id("donations")),
    staffAlertId: v.optional(v.id("staffAlerts")),
    // The amount the mail states: paid, or refunded in total.
    amountPiastres: v.optional(piastresValidator),
    eventAt: v.number(),
    state: emailStateValidator,
    attempts: v.number(),
    nextAttemptAt: v.optional(v.number()),
    leaseUntil: v.optional(v.number()),
    // How often staff sent it again after it failed (finance/alerts.ts).
    resends: v.optional(v.number()),
    // A short code (`http_503`, `timeout`, `not_allowed`), never a body.
    lastError: v.optional(v.string()),
    resendId: v.optional(v.string()),
    sentAt: v.optional(v.number()),
    // EMAIL_MODE=fake only: the mail that would have gone (local backend).
    keptSubject: v.optional(v.string()),
    keptText: v.optional(v.string()),
    keptHtml: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_dedupe", ["dedupeKey"])
    .index("by_state_next", ["state", "nextAttemptAt"])
    .index("by_state_lease", ["state", "leaseUntil"])
    // The admin's failed-email list (plan item 17), newest first.
    .index("by_state_created", ["state", "createdAt"])
    .index("by_donation", ["donationId"])
    .index("by_created", ["createdAt"]),

  // ---- The fake Paymob (YKPAY-8, PAYMOB_MODE=fake only) ----
  // Its state, read and written only by convex/paymob/fake*.ts and
  // simulate.ts. No donor detail and no key: references, amounts and fake
  // IDs only. README: convex/paymob/README.md.

  // One row: the fake's HMAC secret (random per deployment, never in the
  // source), its ID counter and how the next callbacks are delivered.
  paymobFakeState: defineTable({
    hmacSecret: v.string(),
    nextId: v.number(),
    delivery: fakeDeliveryModeValidator,
    // How many more callbacks the delivery applies to; then back to `send`.
    deliveryRemaining: v.number(),
    deliveryDelaySeconds: v.optional(v.number()),
  }),

  // A checkout the fake opened: what the fake checkout page pays.
  paymobFakeIntentions: defineTable({
    intentionId: v.string(),
    // In the checkout address, like Paymob's client secret.
    clientSecret: v.string(),
    kind: v.union(v.literal("payment"), v.literal("subscription")),
    reference: v.string(),
    amountPiastres: v.int64(),
    methods: v.array(fakeMethodValidator),
    itemName: v.string(),
    paymobOrderId: v.string(),
    paymobPlanId: v.optional(v.string()),
    // Our own return route, given by the start action; never from the page.
    redirectionUrl: v.string(),
    state: v.union(
      v.literal("open"),
      v.literal("paid"),
      v.literal("declined"),
      v.literal("left"),
    ),
    transactionId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_intention", ["intentionId"])
    .index("by_reference", ["reference"]),

  paymobFakeTransactions: defineTable({
    ...fakeTransactionFieldsValidator.fields,
    subscriptionId: v.optional(v.string()),
  })
    .index("by_transaction", ["transactionId"])
    .index("by_reference_created", ["reference", "createdAt"])
    .index("by_order_created", ["paymobOrderId", "createdAt"])
    .index("by_subscription_created", ["subscriptionId", "createdAt"])
    .index("by_parent", ["parentTransactionId"]),

  paymobFakeSubscriptions: defineTable({
    subscriptionId: v.string(),
    paymobPlanId: v.string(),
    integrationId: v.number(),
    state: fakeSubscriptionStateValidator,
    amountPiastres: v.int64(),
    initialTransactionId: v.optional(v.string()),
    startsAt: v.number(),
    nextBillingAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_subscription", ["subscriptionId"])
    .index("by_initial_transaction", ["initialTransactionId"])
    .index("by_plan_created", ["paymobPlanId", "createdAt"]),

  // A callback the fake made: a snapshot of what it describes (never a
  // body or an HMAC), signed again each time it is sent.
  paymobFakeCallbacks: defineTable({
    kind: v.union(v.literal("transaction"), v.literal("subscription")),
    transaction: v.optional(fakeTransactionFieldsValidator),
    subscriptionId: v.optional(v.string()),
    trigger: v.optional(subscriptionTriggerValidator),
    // The charge a subscription trigger is about.
    transactionId: v.optional(v.string()),
    state: fakeCallbackStateValidator,
    sendAt: v.optional(v.number()),
    sentCount: v.number(),
    // The route's last HTTP status, 0 when it couldn't be reached.
    lastStatus: v.optional(v.number()),
    createdAt: v.number(),
    sentAt: v.optional(v.number()),
  })
    .index("by_state_created", ["state", "createdAt"])
    .index("by_created", ["createdAt"]),

  // Every fake client call: the method and a queued failure's code only.
  paymobFakeCalls: defineTable({
    method: fakeClientMethodValidator,
    failedWith: v.optional(paymobErrorCodeValidator),
    time: v.number(),
  }).index("by_time", ["time"]),

  // A failure the next fake call (of `method`, or any) throws. With
  // `afterEffect`, a call that moves money acts first, then the answer is
  // "lost" (a timeout after Paymob acted, R4).
  paymobFakeFailures: defineTable({
    method: v.optional(fakeClientMethodValidator),
    code: paymobErrorCodeValidator,
    afterEffect: v.boolean(),
    createdAt: v.number(),
  }).index("by_created", ["createdAt"]),
});
