import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import {
  action,
  internalMutation,
  internalQuery,
  type ActionCtx,
  type MutationCtx,
} from "../_generated/server";
import {
  UNKNOWN_IP,
  UNKNOWN_IP_FACTOR,
  emailForLimit,
  ipForLimit,
  limitKey,
} from "../lib/attemptLimits";
import {
  CHECKOUT_TTL_MS,
  DONATION_CHANGE_CODES,
  DONATION_START_CODES,
  DONATION_START_LIMITS,
  attemptAllowed,
  checkDonationForm,
  decideKeyedAttempt,
  splitDonorName,
  type DonationChangeCode,
  type DonationStartCode,
  type DonationStartForm,
} from "../lib/donationStart";
import { financeUserId } from "../lib/finance";
import { decideMonthlyGift } from "../lib/monthlyGiftRules";
import { DONATION_CURRENCY, wholePoundsToPiastres } from "../lib/money";
import { newDonationReference } from "../lib/reference";
import { secretMatches } from "../lib/secrets";
import { getPaymobClient, type StartPaymentResult } from "../paymob/client";
import { PaymobError, PaymobUnavailableError } from "../paymob/errors";
import {
  donationSettings,
  type DonationSettings,
  oneTimeMethods,
} from "./settings";
import {
  checkoutClosedReasonValidator,
  languageValidator,
  paymobModeValidator,
} from "./validators";

// Starting a one-time donation (YKPAY plan item 7, R4, R7, R8) or a monthly
// gift by card (plan item 12, YKPAY-16).
//
// Only the Next route `POST /api/donate/start` calls `startDonation`, with
// the shared secret DONATION_START_SECRET (set on both the Convex deployment
// and the Next site). Without it, or with a wrong one, the action throws
// before reading anything: it can't be used from a browser.
//
// The order is fixed so no path calls Paymob without a saved row:
//   1. the secret, the settings (available, open or a finance caller), the form;
//   2. `begin` (one mutation): a repeat of the form's one-time key gets its
//      checkout back; otherwise the attempt limits, then a new `pending` row
//      with a new reference and `checkoutState: "creating"`;
//   3. only then `startPayment` (one-time: card and wallet) or
//      `startSubscription` (monthly: card only, on the shared plan), sent
//      once (R4);
//   4. `checkoutReady` saves the checkout, or `closeCheckout` closes the row
//      to new use. A timed-out row keeps its reference and stays `pending`,
//      so the lookup job (plan item 9) still finds an intention Paymob made.
//
// A monthly start saves a `pending` monthly gift and its first donation
// (kind `monthly_first`) in the same `begin`. The first payment is an
// ordinary donation; convex/donations/monthly.ts links the subscription to
// the gift and turns each renewal into a donation. A monthly gift by wallet
// is refused (MONTHLY_CARD_ONLY): wallets can't renew.
//
// `startChange` (YKPAY-18) runs the same steps from the donor page: a new
// monthly gift with `replacesGiftId` set, the donor's details copied from
// the gift it replaces. The old gift is stopped only once the new one's
// first payment is paid (convex/donations/stop.ts).
//
// Nothing here logs a donor detail, the checkout address or a key (R6).

const formValidator = v.object({
  amountPounds: v.number(),
  // Optional so an older Next build still starts one-time donations.
  frequency: v.optional(v.union(v.literal("once"), v.literal("monthly"))),
  method: v.optional(v.union(v.literal("card"), v.literal("wallet"))),
  name: v.string(),
  email: v.string(),
  phone: v.string(),
  language: languageValidator,
  consent: v.boolean(),
  key: v.string(),
});

const startCodeValidator = v.union(
  ...DONATION_START_CODES.map((code) => v.literal(code)),
);

const startResultValidator = v.union(
  v.object({
    ok: v.literal(true),
    checkoutUrl: v.string(),
    reference: v.string(),
  }),
  v.object({ ok: v.literal(false), code: startCodeValidator }),
);

type StartResult =
  | { ok: true; checkoutUrl: string; reference: string }
  | { ok: false; code: DonationStartCode };

const refuse = (code: DonationStartCode): StartResult => ({ ok: false, code });

const isStartCode = (code: string): code is DonationStartCode =>
  (DONATION_START_CODES as readonly string[]).includes(code);

const changeCodeValidator = v.union(
  ...[...DONATION_START_CODES, ...DONATION_CHANGE_CODES].map((code) =>
    v.literal(code),
  ),
);

const changeResultValidator = v.union(
  v.object({
    ok: v.literal(true),
    checkoutUrl: v.string(),
    reference: v.string(),
  }),
  v.object({ ok: v.literal(false), code: changeCodeValidator }),
);

type ChangeResult =
  | { ok: true; checkoutUrl: string; reference: string }
  | { ok: false; code: DonationStartCode | DonationChangeCode };

/** What the donor sees as the item on Paymob's checkout. */
const ITEM_NAME = {
  once: { en: "Donation to Yalla Kafala", ar: "تبرع لـ يلا كفالة" },
  monthly: {
    en: "Monthly donation to Yalla Kafala",
    ar: "تبرع شهري لـ يلا كفالة",
  },
} as const;

/** Only http(s) return addresses; plain http only for a local site. */
function isReturnUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol === "https:") return true;
    return (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export const startDonation = action({
  args: {
    secret: v.string(),
    form: formValidator,
    /** The donor's IP as the Next route saw it, for the per-IP limit. */
    clientIp: v.optional(v.string()),
    /** Where Paymob sends the donor back (`/api/donate/return`). */
    redirectionUrl: v.string(),
  },
  returns: startResultValidator,
  handler: async (ctx, args): Promise<StartResult> => {
    const expected = process.env.DONATION_START_SECRET;
    if (!secretMatches(args.secret, expected) || !expected) {
      throw new Error("Unauthorized");
    }

    const settings = donationSettings();
    if (!settings.available) return refuse("UNAVAILABLE");

    // Closing donations stops new gifts only (R8); a finance user can still
    // start one, e.g. to try the checkout before opening.
    let startedBy: string | undefined;
    if (!settings.open) {
      const financeId = await ctx.runQuery(
        internal.donations.start.financeCaller,
        {},
      );
      if (financeId === null) return refuse("CLOSED");
      startedBy = financeId;
    }

    const checked = checkDonationForm(args.form);
    if (!checked.ok) return refuse(checked.code);
    // Before anything is saved or sent to Paymob. Only new gifts: the
    // change flow, renewals, stops and refunds don't look at this.
    if (checked.form.frequency === "monthly" && !settings.monthly) {
      return refuse("MONTHLY_OFF");
    }
    const result = await startChecked(ctx, {
      settings,
      secret: expected,
      form: checked.form,
      startedBy,
      clientIp: args.clientIp,
      redirectionUrl: args.redirectionUrl,
    });
    // Change codes come only with replacesGiftId, never from here.
    if (!result.ok && !isStartCode(result.code)) return refuse("UNAVAILABLE");
    return result as StartResult;
  },
});

/**
 * Changes the amount or the card of the donor page's gift (YKPAY-18): a new
 * monthly gift for the same donor that replaces the session's gift. The
 * new gift's first payment is taken now, on Paymob's checkout; only once
 * it is paid is the old gift stopped (convex/donations/stop.ts
 * replacementPaid). Unpaid, the old gift stays exactly as it is. A new
 * card is a change with the same amount.
 *
 * U12 (changing a subscription in place on Paymob) is unproved (YKPAY-3),
 * so a change never edits the old subscription.
 *
 * Changes are allowed while donations are closed: they keep an existing
 * gift going rather than start a new one (R8, assumed).
 */
export const startChange = action({
  args: {
    secret: v.string(),
    /** The page's session token, from the HTTP-only cookie. */
    sessionToken: v.string(),
    amountPounds: v.number(),
    /** The change form's one-time key. */
    key: v.string(),
    clientIp: v.optional(v.string()),
    redirectionUrl: v.string(),
  },
  returns: changeResultValidator,
  handler: async (ctx, args): Promise<ChangeResult> => {
    const expected = process.env.DONATION_START_SECRET;
    if (!secretMatches(args.secret, expected) || !expected) {
      throw new Error("Unauthorized");
    }
    const gift = await ctx.runQuery(internal.donations.manage.giftForChange, {
      sessionToken: args.sessionToken,
    });
    if (!gift) return { ok: false, code: "SESSION_EXPIRED" };
    if (gift.state !== "active" && gift.state !== "payment_failed") {
      return { ok: false, code: "NOT_CHANGEABLE" };
    }

    const settings = donationSettings();
    if (!settings.available || settings.mode !== gift.mode) {
      return { ok: false, code: "UNAVAILABLE" };
    }

    const checked = checkDonationForm({
      amountPounds: args.amountPounds,
      frequency: "monthly",
      method: "card",
      name: gift.donorName,
      email: gift.donorEmail,
      phone: gift.donorPhone,
      language: gift.language,
      consent: true,
      key: args.key,
    });
    if (!checked.ok) return { ok: false, code: checked.code };
    return await startChecked(ctx, {
      settings,
      secret: expected,
      form: checked.form,
      clientIp: args.clientIp,
      redirectionUrl: args.redirectionUrl,
      replacesGiftId: gift.monthlyGiftId,
    });
  },
});

/**
 * Everything after the form check, shared by a new donation and a change:
 * `begin`, then Paymob (sent once, R4), then the checkout saved or closed.
 */
async function startChecked(
  ctx: ActionCtx,
  args: {
    settings: Extract<DonationSettings, { available: true }>;
    secret: string;
    form: DonationStartForm;
    startedBy?: string;
    clientIp?: string;
    redirectionUrl: string;
    replacesGiftId?: Id<"monthlyGifts">;
  },
): Promise<ChangeResult> {
  const { settings, form } = args;
  if (!isReturnUrl(args.redirectionUrl)) return refuse("UNAVAILABLE");

  // Build the client before saving anything: an unavailable Paymob leaves
  // no row behind.
  let paymob;
  try {
    paymob = getPaymobClient(ctx, settings);
  } catch (error) {
    if (error instanceof PaymobUnavailableError) return refuse("UNAVAILABLE");
    throw error;
  }

  const ip = ipForLimit(args.clientIp);
  const monthly = form.frequency === "monthly";
  const begun = await ctx.runMutation(internal.donations.start.begin, {
    key: form.key,
    frequency: form.frequency,
    amountPiastres: wholePoundsToPiastres(form.amountPounds),
    name: form.name,
    email: form.email,
    phone: form.phone,
    language: form.language,
    mode: settings.mode,
    startedBy: args.startedBy,
    ipKey: await limitKey("ip", ip, args.secret),
    ipLimit:
      DONATION_START_LIMITS.perIp * (ip === UNKNOWN_IP ? UNKNOWN_IP_FACTOR : 1),
    emailKey: await limitKey("email", emailForLimit(form.email), args.secret),
    ...(args.replacesGiftId ? { replacesGiftId: args.replacesGiftId } : {}),
  });
  if (begun.kind === "refuse") return { ok: false, code: begun.code };
  if (begun.kind === "reuse") {
    return {
      ok: true,
      checkoutUrl: begun.checkoutUrl,
      reference: begun.reference,
    };
  }

  // The row is saved: now, and only now, Paymob. Sent once (R4).
  let started: StartPaymentResult & { paymobPlanId?: string };
  try {
    const input = {
      reference: begun.reference,
      amount: wholePoundsToPiastres(form.amountPounds),
      itemName: ITEM_NAME[form.frequency][form.language],
      donor: {
        ...splitDonorName(form.name),
        email: form.email,
        phoneNumber: form.phone,
      },
      redirectionUrl: args.redirectionUrl,
    };
    // Monthly: card only, on the shared plan (ensurePlan finds or makes
    // it and saves it in paymobPlans). One-time: card, and wallet when its
    // integration exists (U8).
    started = monthly
      ? await paymob.startSubscription(input)
      : await paymob.startPayment({
          ...input,
          methods: oneTimeMethods(settings),
        });
  } catch (error) {
    // TEMPORARY: Paymob may have made the intention. Close the row to new
    // use, keep it pending for the lookup, never resend (R4).
    const code = error instanceof PaymobError ? error.code : undefined;
    const reason =
      code === "TEMPORARY"
        ? "timed_out"
        : code === "REJECTED"
          ? "refused"
          : "failed";
    await ctx.runMutation(internal.donations.start.closeCheckout, {
      donationId: begun.donationId,
      reason,
      detail: code ?? (error instanceof Error ? error.name : "unknown"),
    });
    // Paymob refusing a valid form is most likely the amount (or the
    // donor's bank's limit behind it): ask for a smaller one.
    return refuse(reason === "refused" ? "AMOUNT_REFUSED" : "UNAVAILABLE");
  }

  // Paymob made the checkout: from here a failure is ours, not Paymob's.
  // Only our own save is tried again; the donor isn't sent to a checkout
  // our row doesn't know.
  const ready = {
    donationId: begun.donationId,
    checkoutUrl: started.checkoutUrl,
    paymobIntentionId: started.intentionId,
    paymobOrderId: started.paymobOrderId,
    ...(started.paymobPlanId !== undefined
      ? { paymobPlanId: started.paymobPlanId }
      : {}),
  };
  try {
    try {
      await ctx.runMutation(internal.donations.start.checkoutReady, ready);
    } catch {
      await ctx.runMutation(internal.donations.start.checkoutReady, ready);
    }
  } catch (error) {
    const name = error instanceof Error ? error.name : "unknown";
    // Paymob's intention ID is not a secret: with it, the intention can be
    // found on Paymob's dashboard.
    console.error(
      `[donations] checkout made but not saved: reference=${begun.reference} intention=${started.intentionId} error=${name}`,
    );
    // The intention exists, so the row stays pending and is looked up.
    await ctx.runMutation(internal.donations.start.closeCheckout, {
      donationId: begun.donationId,
      reason: "timed_out",
      detail: `not_saved:intention=${started.intentionId}`,
    });
    return refuse("UNAVAILABLE");
  }
  return {
    ok: true,
    checkoutUrl: started.checkoutUrl,
    reference: begun.reference,
  };
}

/** The caller's Clerk ID when they hold the finance role, else null. */
export const financeCaller = internalQuery({
  args: {},
  returns: v.union(v.string(), v.null()),
  handler: async (ctx) => await financeUserId(ctx),
});

/** Counts one attempt for `key`; false when its window is full. */
async function countAttempt(
  ctx: MutationCtx,
  key: string,
  limit: number,
  now: number,
): Promise<{ allowed: boolean; write: () => Promise<void> }> {
  const row = await ctx.db
    .query("donationStartLimits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
  const next = attemptAllowed(row, limit, now);
  return {
    allowed: next.allowed,
    write: async () => {
      const value = { windowStart: next.windowStart, count: next.count };
      if (row) await ctx.db.patch(row._id, value);
      else await ctx.db.insert("donationStartLimits", { key, ...value });
    },
  };
}

const beginResultValidator = v.union(
  v.object({ kind: v.literal("refuse"), code: changeCodeValidator }),
  v.object({
    kind: v.literal("reuse"),
    checkoutUrl: v.string(),
    reference: v.string(),
  }),
  v.object({
    kind: v.literal("created"),
    donationId: v.id("donations"),
    reference: v.string(),
  }),
);

/**
 * One transaction: the repeated-key check, the attempt limits and the new
 * row, so two requests with one key can't both create a checkout.
 */
export const begin = internalMutation({
  args: {
    key: v.string(),
    frequency: v.union(v.literal("once"), v.literal("monthly")),
    amountPiastres: v.int64(),
    name: v.string(),
    email: v.string(),
    phone: v.string(),
    language: languageValidator,
    mode: paymobModeValidator,
    startedBy: v.optional(v.string()),
    ipKey: v.string(),
    ipLimit: v.number(),
    emailKey: v.string(),
    /** A change from the donor page: the monthly gift this one replaces. */
    replacesGiftId: v.optional(v.id("monthlyGifts")),
  },
  returns: beginResultValidator,
  handler: async (ctx, args) => {
    const now = Date.now();
    if (args.replacesGiftId) {
      const old = await ctx.db.get(args.replacesGiftId);
      if (
        !old ||
        old.mode !== args.mode ||
        args.frequency !== "monthly" ||
        (old.state !== "active" && old.state !== "payment_failed")
      ) {
        return { kind: "refuse" as const, code: "NOT_CHANGEABLE" as const };
      }
    }
    const latest = await ctx.db
      .query("donations")
      .withIndex("by_idempotency_key", (q) => q.eq("idempotencyKey", args.key))
      .order("desc")
      .first();

    const decision = decideKeyedAttempt(
      latest
        ? {
            checkoutState: latest.checkoutState ?? "closed",
            donationState: latest.state,
            amountPiastres: latest.amountPiastres,
            donorEmail: latest.donorEmail,
            frequency: latest.kind === "one_time" ? "once" : "monthly",
            createdAt: latest.createdAt,
            expiresAt: latest.expiresAt,
            hasCheckoutUrl: latest.checkoutUrl !== undefined,
          }
        : null,
      {
        amountPiastres: args.amountPiastres,
        email: args.email,
        frequency: args.frequency,
      },
      now,
    );
    if (decision.kind === "reuse" && latest?.checkoutUrl) {
      return {
        kind: "reuse" as const,
        checkoutUrl: latest.checkoutUrl,
        reference: latest.reference,
      };
    }
    if (decision.kind === "in_progress") {
      return { kind: "refuse" as const, code: "IN_PROGRESS" as const };
    }
    if (decision.kind === "already_paid") {
      return { kind: "refuse" as const, code: "ALREADY_PAID" as const };
    }
    if (decision.kind === "already_returned") {
      return { kind: "refuse" as const, code: "ALREADY_RETURNED" as const };
    }

    // One open change per gift: a second checkout could leave the donor
    // with two new gifts. The same form's key gets its checkout back above.
    if (args.replacesGiftId) {
      const replacesGiftId = args.replacesGiftId;
      const changes = await ctx.db
        .query("monthlyGifts")
        .withIndex("by_replaces", (q) => q.eq("replacesGiftId", replacesGiftId))
        .order("desc")
        .take(20);
      for (const change of changes) {
        if (change.state !== "pending" || !change.firstDonationId) continue;
        const first = await ctx.db.get(change.firstDonationId);
        if (
          first &&
          first.state === "pending" &&
          first.checkoutState !== "closed" &&
          (first.expiresAt === undefined || now < first.expiresAt)
        ) {
          return { kind: "refuse" as const, code: "CHANGE_OPEN" as const };
        }
      }
    }

    // A new attempt: count it against this IP and this email.
    const counters = [
      await countAttempt(
        ctx,
        args.emailKey,
        DONATION_START_LIMITS.perEmail,
        now,
      ),
      await countAttempt(ctx, args.ipKey, args.ipLimit, now),
    ];
    if (counters.some((counter) => !counter.allowed)) {
      return { kind: "refuse" as const, code: "TOO_MANY_ATTEMPTS" as const };
    }
    for (const counter of counters) await counter.write();

    // A row whose action died while creating is closed to new use: its
    // reference is still looked up, the new try gets a new one (U7).
    if (latest && latest.checkoutState === "creating") {
      await closeRow(ctx, latest._id, "timed_out", "stale_creating", now);
    }

    // A monthly gift: the gift row first, pending until its first payment
    // is paid; the subscription is linked later (convex/donations/monthly.ts).
    const monthlyGiftId =
      args.frequency === "monthly"
        ? await ctx.db.insert("monthlyGifts", {
            amountPiastres: args.amountPiastres,
            currency: DONATION_CURRENCY,
            donorName: args.name,
            donorEmail: args.email,
            donorPhone: args.phone,
            language: args.language,
            mode: args.mode,
            state: "pending",
            ...(args.replacesGiftId
              ? { replacesGiftId: args.replacesGiftId }
              : {}),
            createdAt: now,
            updatedAt: now,
          })
        : undefined;

    const reference = newDonationReference();
    const donationId = await ctx.db.insert("donations", {
      reference,
      amountPiastres: args.amountPiastres,
      currency: DONATION_CURRENCY,
      kind: monthlyGiftId ? "monthly_first" : "one_time",
      ...(monthlyGiftId ? { monthlyGiftId } : {}),
      donorName: args.name,
      donorEmail: args.email,
      donorPhone: args.phone,
      language: args.language,
      consentAt: now,
      mode: args.mode,
      state: "pending",
      refundedPiastres: 0n,
      expiresAt: now + CHECKOUT_TTL_MS,
      idempotencyKey: args.key,
      checkoutState: "creating",
      startedBy: args.startedBy,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert("donationAudit", {
      donationId,
      ...(monthlyGiftId ? { monthlyGiftId } : {}),
      action: "start",
      toState: "pending",
      actor: args.startedBy ?? "donor",
      time: now,
    });
    if (monthlyGiftId) {
      await ctx.db.patch(monthlyGiftId, { firstDonationId: donationId });
      await ctx.db.insert("donationAudit", {
        monthlyGiftId,
        donationId,
        action: "monthly_start",
        toState: "pending",
        actor: args.startedBy ?? "donor",
        ...(args.replacesGiftId
          ? { detail: `replaces:${args.replacesGiftId}` }
          : {}),
        time: now,
      });
    }
    return { kind: "created" as const, donationId, reference };
  },
});

/** Saves the hosted checkout. Paymob's IDs are kept even on a closed row. */
export const checkoutReady = internalMutation({
  args: {
    donationId: v.id("donations"),
    checkoutUrl: v.string(),
    paymobIntentionId: v.string(),
    paymobOrderId: v.optional(v.string()),
    /** A monthly gift's plan (Paymob's ID), saved on the gift. */
    paymobPlanId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.donationId);
    if (!row) return null;
    const now = Date.now();
    if (row.monthlyGiftId && args.paymobPlanId) {
      const plan = await ctx.db
        .query("paymobPlans")
        .withIndex("by_paymob_plan", (q) =>
          q.eq("paymobPlanId", args.paymobPlanId!),
        )
        .first();
      if (plan && plan.mode === row.mode) {
        await ctx.db.patch(row.monthlyGiftId, {
          paymobPlanId: plan._id,
          updatedAt: now,
        });
      }
    }
    await ctx.db.patch(args.donationId, {
      paymobIntentionId: args.paymobIntentionId,
      ...(args.paymobOrderId ? { paymobOrderId: args.paymobOrderId } : {}),
      // A row closed meanwhile (stale) is never handed out again.
      ...(row.checkoutState === "creating"
        ? { checkoutState: "ready" as const, checkoutUrl: args.checkoutUrl }
        : {}),
      updatedAt: now,
    });
    await ctx.db.insert("donationAudit", {
      donationId: args.donationId,
      action: "checkout_ready",
      actor: "system",
      time: now,
    });
    return null;
  },
});

async function closeRow(
  ctx: MutationCtx,
  donationId: Id<"donations">,
  reason: "timed_out" | "refused" | "failed",
  detail: string,
  now: number,
): Promise<void> {
  await ctx.db.patch(donationId, {
    checkoutState: "closed",
    checkoutClosedReason: reason,
    // Paymob answered, so no intention exists: the expiry job may expire it
    // at once. A timed-out row keeps its hour, to be looked up first.
    ...(reason === "timed_out" ? {} : { expiresAt: now }),
    updatedAt: now,
  });
  await ctx.db.insert("donationAudit", {
    donationId,
    action: "checkout_closed",
    actor: "system",
    detail: `${reason}:${detail}`,
    time: now,
  });
  // Paymob answered with no intention: a monthly gift can never start from
  // this row, so it ends. A timed-out one stays pending (it may exist).
  if (reason === "timed_out") return;
  const row = await ctx.db.get(donationId);
  const gift = row?.monthlyGiftId ? await ctx.db.get(row.monthlyGiftId) : null;
  if (!gift) return;
  const decision = decideMonthlyGift(gift, { type: "abandoned" }, now);
  if (decision.kind !== "change") return;
  await ctx.db.patch(gift._id, decision.patch);
  await ctx.db.insert("donationAudit", {
    monthlyGiftId: gift._id,
    donationId,
    action: "monthly_abandoned",
    fromState: decision.from,
    toState: decision.to,
    actor: "system",
    detail: reason,
    time: now,
  });
}

/** Closes a row to new use after creating its checkout failed. */
export const closeCheckout = internalMutation({
  args: {
    donationId: v.id("donations"),
    reason: checkoutClosedReasonValidator,
    /** A PaymobError code or an error name. Never a message or a body. */
    detail: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.donationId);
    if (!row || row.checkoutState === "closed") return null;
    await closeRow(ctx, args.donationId, args.reason, args.detail, Date.now());
    return null;
  },
});
