import { ConvexError, v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
} from "../_generated/server";
import { transactionArg } from "../donations/applyTransaction";
import { refundRows, settleRefunds } from "../donations/refundLedger";
import { donationSettings, type PaymobMode } from "../donations/settings";
import {
  giftStopResultValidator,
  requestGiftStop,
  type GiftStopResult,
} from "../donations/stop";
import { insertStaffAlert } from "../email/outbox";
import { requireFinance } from "../lib/finance";
import type { Piastres } from "../lib/money";
import {
  checkRefundAmount,
  checkRefundReason,
  REFUND_ALERT_AFTER_FAILED_READS,
  REFUND_CLAIM_STALE_MS,
  REFUND_NOT_SEEN_AFTER_READS,
  refundableLeft,
  refundCheckWait,
} from "../lib/refundRules";
import {
  getPaymobClient,
  type PaymobClient,
  type RefundResult,
} from "../paymob/client";
import { PaymobError, PaymobUnavailableError } from "../paymob/errors";
import { errorCode } from "../paymob/process";

// Refunds and stops on the finance admin (YKPAY plan item 18, R2, R4, R5).
// The public functions here (requestRefund, stopMonthlyGift) start with
// `requireFinance`; everything else is internal, run by the scheduler.
//
// A refund:
// 1. requestRefund checks the reason, the typed amount (twice) and what is
//    left, then saves a `claimed` refunds row: the amount is reserved
//    BEFORE Paymob is called. Two refunds started together are two
//    mutations reading the same rows, which Convex runs one after the
//    other, so together they can't exceed the payment.
// 2. sendRefund sends the refund to Paymob once (the client sends the POST
//    at most once, R4). Paymob's answer marks the claim succeeded or failed.
// 3. A lost or still pending answer leaves it `uncertain`: checkRefund
//    READS the payment's refunded total from Paymob, applies it through
//    applyTransaction (the only writer of money, R2) and settles the claim
//    by that total (convex/donations/refundLedger.ts). Never sent again.
//    After REFUND_NOT_SEEN_AFTER_READS reads that don't show it, a lost one
//    is failed and a pending one stays open, and staff are alerted; reads
//    that keep failing alert too.
// 4. A claim whose sender never answered (REFUND_CLAIM_STALE_MS) is
//    treated as uncertain: looked up, never sent.
//
// The donor's refund email is queued by applyTransaction when Paymob's
// total shows the money returned. Refunds made in Paymob's dashboard reach
// the ledger the same way, through callbacks and the daily check.
//
// Refunding a monthly payment can stop the gift in the same step, and
// staff can stop a gift on its own: both through requestGiftStop
// (convex/donations/stop.ts), the donor page's own stop.

/** A request refused: the code the admin shows as a sentence. */
function refuse(code: string): never {
  throw new ConvexError({ code });
}

/** Runs a pure check that throws Error(code), as a ConvexError. */
function checked<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    return refuse((error as Error).message);
  }
}

async function audit(
  ctx: MutationCtx,
  refund: Doc<"refunds">,
  entry: {
    action: string;
    fromState?: string;
    toState?: string;
    actor?: string;
    detail?: string;
  },
  now: number,
): Promise<void> {
  await ctx.db.insert("donationAudit", {
    donationId: refund.donationId,
    refundId: refund._id,
    action: entry.action,
    fromState: entry.fromState,
    toState: entry.toState,
    actor: entry.actor ?? "system",
    ...(entry.detail ? { detail: entry.detail } : {}),
    time: now,
  });
}

/** One refund_problem alert per refund and detail, ever. */
async function alertRefundProblem(
  ctx: MutationCtx,
  refund: Doc<"refunds">,
  detail: string,
  now: number,
): Promise<void> {
  const earlier = await ctx.db
    .query("staffAlerts")
    .withIndex("by_donation", (q) => q.eq("donationId", refund.donationId))
    .collect();
  if (
    earlier.some(
      (row) =>
        row.kind === "refund_problem" &&
        row.refundId === refund._id &&
        row.detail === detail,
    )
  ) {
    return;
  }
  const donation = await ctx.db.get(refund.donationId);
  await insertStaffAlert(ctx, {
    kind: "refund_problem",
    mode: refund.mode,
    donationId: refund.donationId,
    monthlyGiftId: donation?.monthlyGiftId,
    refundId: refund._id,
    paymobTransactionId: donation?.paymobTransactionId,
    detail,
    createdAt: now,
  });
}

// ---- Asking ----

/**
 * Refunds part or all of a paid donation. `amountPiastres` and
 * `confirmPiastres` are the amount staff typed twice; `stopGift` also
 * stops the donation's monthly gift (the admin asks for a monthly
 * payment). Returns the claim and, when asked, what the stop did.
 */
export const requestRefund = mutation({
  args: {
    donationId: v.id("donations"),
    amountPiastres: v.int64(),
    confirmPiastres: v.int64(),
    reason: v.string(),
    stopGift: v.optional(v.boolean()),
  },
  returns: v.object({
    refundId: v.id("refunds"),
    stop: v.optional(giftStopResultValidator),
  }),
  handler: async (ctx, args) => {
    const userId = await requireFinance(ctx);
    const reason = checked(() => checkRefundReason(args.reason));
    const donation = await ctx.db.get(args.donationId);
    if (!donation) refuse("NOT_FOUND");
    // Closing donations doesn't stop refunds (R8); no usable Paymob does.
    const settings = donationSettings();
    if (!settings.available) refuse("UNAVAILABLE");
    if (donation.mode !== settings.mode) refuse("WRONG_MODE");
    if (donation.state !== "paid" && donation.state !== "partly_refunded") {
      refuse("NOT_REFUNDABLE");
    }
    if (!donation.paymobTransactionId) refuse("NO_TRANSACTION");

    const rows = await refundRows(ctx, donation._id);
    const left = refundableLeft(
      donation.amountPiastres,
      donation.refundedPiastres,
      rows,
    );
    checked(() =>
      checkRefundAmount(args.amountPiastres, args.confirmPiastres, left),
    );

    const now = Date.now();
    const refundId = await ctx.db.insert("refunds", {
      donationId: donation._id,
      mode: donation.mode,
      amountPiastres: args.amountPiastres,
      reason,
      source: "admin",
      state: "claimed",
      requestedBy: userId,
      createdAt: now,
    });
    // The reason stays on the refund row; the audit names the amount.
    await ctx.db.insert("donationAudit", {
      donationId: donation._id,
      monthlyGiftId: donation.monthlyGiftId,
      refundId,
      action: "refund_requested",
      toState: "claimed",
      actor: userId,
      detail: `amount:${args.amountPiastres} left:${left}${
        args.stopGift ? " stop_gift" : ""
      }`,
      time: now,
    });
    await ctx.scheduler.runAfter(0, internal.finance.refunds.sendRefund, {
      refundId,
    });
    await ctx.scheduler.runAfter(
      REFUND_CLAIM_STALE_MS,
      internal.finance.refunds.staleClaim,
      { refundId },
    );

    let stop: GiftStopResult | undefined;
    if (args.stopGift && donation.monthlyGiftId) {
      stop = await requestGiftStop(
        ctx,
        {
          monthlyGiftId: donation.monthlyGiftId,
          reason: "staff",
          actor: userId,
        },
        now,
      );
    }
    return stop ? { refundId, stop } : { refundId };
  },
});

/**
 * Stops a monthly gift from the admin, through the donor page's own stop:
 * `stopping` until Paymob confirms the cancel (R5).
 */
export const stopMonthlyGift = mutation({
  args: { monthlyGiftId: v.id("monthlyGifts") },
  returns: giftStopResultValidator,
  handler: async (ctx, { monthlyGiftId }) => {
    const userId = await requireFinance(ctx);
    return await requestGiftStop(ctx, {
      monthlyGiftId,
      reason: "staff",
      actor: userId,
    });
  },
});

// ---- Sending once ----

/** What sending or looking up a refund needs. */
export const refundForSend = internalQuery({
  args: { refundId: v.id("refunds") },
  handler: async (ctx, { refundId }) => {
    const refund = await ctx.db.get(refundId);
    if (!refund) return null;
    const donation = await ctx.db.get(refund.donationId);
    return {
      state: refund.state,
      mode: refund.mode,
      amountPiastres: refund.amountPiastres,
      transactionId: donation?.paymobTransactionId,
      refundTransactionId: refund.paymobRefundTransactionId,
    };
  },
});

/** This deployment's client for a refund of `mode`, or why there is none. */
function clientFor(
  ctx: Parameters<typeof getPaymobClient>[0],
  mode: PaymobMode,
): PaymobClient | { code: string } {
  const settings = donationSettings();
  if (!settings.available || settings.mode !== mode) {
    return { code: "UNAVAILABLE" };
  }
  try {
    return getPaymobClient(ctx, settings);
  } catch (error) {
    return { code: errorCode(error) };
  }
}

const sendOutcomeValidator = v.union(
  v.object({
    outcome: v.literal("succeeded"),
    refundTransactionId: v.string(),
    pending: v.boolean(),
  }),
  /** Paymob refused it, or it was refused before anything was sent. */
  v.object({ outcome: v.literal("failed"), code: v.string() }),
  /** The answer was lost: money may have moved. Looked up, never resent. */
  v.object({
    outcome: v.literal("uncertain"),
    code: v.string(),
    refundedNow: v.optional(v.int64()),
  }),
);

/**
 * Sends one claimed refund to Paymob, once. Never called again for the
 * same claim: an unknown outcome is settled by checkRefund's lookups.
 */
export const sendRefund = internalAction({
  args: { refundId: v.id("refunds") },
  returns: v.null(),
  handler: async (ctx, { refundId }): Promise<null> => {
    const refund = await ctx.runQuery(internal.finance.refunds.refundForSend, {
      refundId,
    });
    // Only a fresh claim is sent; one marked uncertain is only looked up.
    if (!refund || refund.state !== "claimed") return null;
    const record = async (
      result:
        | {
            outcome: "succeeded";
            refundTransactionId: string;
            pending: boolean;
          }
        | { outcome: "failed"; code: string }
        | { outcome: "uncertain"; code: string; refundedNow?: Piastres },
    ) => {
      await ctx.runMutation(internal.finance.refunds.recordSendResult, {
        refundId,
        result,
      });
    };
    if (!refund.transactionId) {
      await record({ outcome: "failed", code: "NO_TRANSACTION" });
      return null;
    }
    const paymob = clientFor(ctx, refund.mode);
    if ("code" in paymob) {
      await record({ outcome: "failed", code: paymob.code });
      return null;
    }

    let result: RefundResult;
    try {
      result = await paymob.refund({
        transactionId: refund.transactionId,
        amount: refund.amountPiastres,
      });
    } catch (error) {
      const code = errorCode(error);
      console.warn("PAYMOB_REFUND_FAILED", { code });
      // A PaymobError is a refusal (checked before sending, or a 4xx):
      // nothing moved. Anything else may have happened after the POST.
      if (
        error instanceof PaymobError ||
        error instanceof PaymobUnavailableError
      ) {
        await record({ outcome: "failed", code });
      } else {
        await record({ outcome: "uncertain", code });
      }
      return null;
    }
    if (result.outcome === "refunded") {
      await record({
        outcome: "succeeded",
        refundTransactionId: result.refundTransactionId,
        pending: result.pending,
      });
    } else if (result.outcome === "declined") {
      await record({ outcome: "failed", code: "DECLINED" });
    } else {
      await record({
        outcome: "uncertain",
        code: "TEMPORARY",
        ...(result.refundedNow !== null
          ? { refundedNow: result.refundedNow }
          : {}),
      });
    }
    return null;
  },
});

/** Records Paymob's answer to the one refund POST. */
export const recordSendResult = internalMutation({
  args: { refundId: v.id("refunds"), result: sendOutcomeValidator },
  returns: v.null(),
  handler: async (ctx, { refundId, result }) => {
    const now = Date.now();
    const refund = await ctx.db.get(refundId);
    if (!refund) return null;
    // Settled meanwhile (a callback's total covered it): keep the ID only.
    if (refund.state === "succeeded" || refund.state === "failed") {
      if (
        result.outcome === "succeeded" &&
        refund.state === "succeeded" &&
        !refund.paymobRefundTransactionId
      ) {
        await ctx.db.patch(refundId, {
          paymobRefundTransactionId: result.refundTransactionId,
        });
      }
      if (result.outcome === "succeeded" && refund.state === "failed") {
        // Paymob took a refund we had given up on: staff must look.
        await alertRefundProblem(ctx, refund, "refund_taken_after_failed", now);
      }
      return null;
    }

    if (result.outcome === "succeeded" && result.pending) {
      // Accepted, not done: it can still fail, so it is not `succeeded`
      // until Paymob's refunded total shows it (checkRefund). The amount
      // stays reserved meanwhile.
      await ctx.db.patch(refundId, {
        state: "uncertain",
        paymobRefundTransactionId: result.refundTransactionId,
        error: "PENDING",
      });
      await audit(
        ctx,
        refund,
        {
          action: "refund_uncertain",
          fromState: refund.state,
          toState: "uncertain",
          detail: `PENDING rtx:${result.refundTransactionId}`,
        },
        now,
      );
      await ctx.scheduler.runAfter(
        refundCheckWait(0),
        internal.finance.refunds.checkRefund,
        { refundId, attempt: 0 },
      );
      return null;
    }

    if (result.outcome === "succeeded") {
      await ctx.db.patch(refundId, {
        state: "succeeded",
        paymobRefundTransactionId: result.refundTransactionId,
        error: undefined,
        settledAt: now,
      });
      await audit(
        ctx,
        refund,
        {
          action: "refund_succeeded",
          fromState: refund.state,
          toState: "succeeded",
          detail: `rtx:${result.refundTransactionId}`,
        },
        now,
      );
      await settleRecorded(ctx, refund, now);
      // Read the payment back so applyTransaction records the money (R2);
      // the refund's own callback does the same.
      await ctx.scheduler.runAfter(
        refundCheckWait(0),
        internal.finance.refunds.checkRefund,
        { refundId, attempt: 0 },
      );
      return null;
    }

    if (result.outcome === "failed") {
      await ctx.db.patch(refundId, {
        state: "failed",
        error: result.code,
        settledAt: now,
      });
      await audit(
        ctx,
        refund,
        {
          action: "refund_failed",
          fromState: refund.state,
          toState: "failed",
          detail: result.code,
        },
        now,
      );
      await settleRecorded(ctx, refund, now);
      return null;
    }

    await ctx.db.patch(refundId, { state: "uncertain", error: result.code });
    await audit(
      ctx,
      refund,
      {
        action: "refund_uncertain",
        fromState: refund.state,
        toState: "uncertain",
        detail: result.code,
      },
      now,
    );
    // The first read-back, made by the client right after the lost answer:
    // settles it at once when Paymob's total already shows it.
    if (result.refundedNow !== undefined) {
      const donation = await ctx.db.get(refund.donationId);
      if (donation) {
        await settleRefunds(ctx, donation, result.refundedNow, now);
      }
    }
    // Settled or not, read the payment back: applyTransaction records the
    // money (R2), and an unsettled claim keeps being looked up.
    await ctx.scheduler.runAfter(
      refundCheckWait(0),
      internal.finance.refunds.checkRefund,
      { refundId, attempt: 0 },
    );
    return null;
  },
});

/**
 * With this claim closed, Paymob's recorded total may now show a refund
 * from its dashboard that the open claim was hiding.
 */
async function settleRecorded(
  ctx: MutationCtx,
  refund: Doc<"refunds">,
  now: number,
): Promise<void> {
  const donation = await ctx.db.get(refund.donationId);
  if (donation && donation.refundedPiastres > 0n) {
    await settleRefunds(ctx, donation, donation.refundedPiastres, now);
  }
}

/**
 * A claim whose sender never recorded an answer: we can't know whether
 * the POST went out, so it is looked up from now on, never sent (R4).
 */
export const staleClaim = internalMutation({
  args: { refundId: v.id("refunds") },
  returns: v.null(),
  handler: async (ctx, { refundId }) => {
    const refund = await ctx.db.get(refundId);
    if (!refund || refund.state !== "claimed") return null;
    const now = Date.now();
    await ctx.db.patch(refundId, { state: "uncertain", error: "NO_ANSWER" });
    await audit(
      ctx,
      refund,
      {
        action: "refund_uncertain",
        fromState: "claimed",
        toState: "uncertain",
        detail: "NO_ANSWER",
      },
      now,
    );
    await ctx.scheduler.runAfter(0, internal.finance.refunds.checkRefund, {
      refundId,
      attempt: 0,
    });
    return null;
  },
});

// ---- Looking up, never resending ----

/**
 * Reads the refunded payment back from Paymob and applies it through
 * applyTransaction (R2), then settles the claim by Paymob's refunded total.
 * A read only: nothing is ever sent.
 */
export const checkRefund = internalAction({
  args: { refundId: v.id("refunds"), attempt: v.number() },
  returns: v.null(),
  handler: async (ctx, { refundId, attempt }): Promise<null> => {
    const refund = await ctx.runQuery(internal.finance.refunds.refundForSend, {
      refundId,
    });
    if (!refund || refund.state === "failed") return null;
    const record = async (
      read:
        | { ok: true; totalRefundedPiastres: Piastres; declined: boolean }
        | { ok: false },
      code?: string,
    ) => {
      await ctx.runMutation(internal.finance.refunds.recordCheckResult, {
        refundId,
        attempt,
        ...(read.ok
          ? {
              totalRefundedPiastres: read.totalRefundedPiastres,
              declined: read.declined,
            }
          : {}),
        ...(code ? { code } : {}),
      });
    };
    if (!refund.transactionId) {
      await record({ ok: false }, "NO_TRANSACTION");
      return null;
    }
    const paymob = clientFor(ctx, refund.mode);
    if ("code" in paymob) {
      await record({ ok: false }, paymob.code);
      return null;
    }
    try {
      const tx = await paymob.getTransaction(refund.transactionId);
      if (tx.id !== refund.transactionId || tx.isChild) {
        throw new PaymobError("BAD_RESPONSE");
      }
      if (!tx.pending) {
        await ctx.runMutation(
          internal.donations.applyTransaction.applyTransaction,
          { transaction: transactionArg(tx) },
        );
      }
      // A refund Paymob accepted as pending has its own transaction, which
      // says whether it was refused in the end.
      let declined = false;
      if (refund.state === "uncertain" && refund.refundTransactionId) {
        const own = await paymob.getTransaction(refund.refundTransactionId);
        if (own.id !== refund.refundTransactionId) {
          throw new PaymobError("BAD_RESPONSE");
        }
        declined = !own.pending && !own.success;
      }
      await record({
        ok: true,
        totalRefundedPiastres: tx.refundedAmount,
        declined,
      });
    } catch (error) {
      const code = errorCode(error);
      console.warn("PAYMOB_REFUND_CHECK_FAILED", { code });
      await record({ ok: false }, code);
    }
    return null;
  },
});

/**
 * Records one lookup of a refund. An uncertain claim that Paymob's total
 * covers is succeeded; one Paymob still doesn't show after
 * REFUND_NOT_SEEN_AFTER_READS reads is failed and alerted; reads that keep
 * failing alert and go on. A refund Paymob accepted as pending fails only
 * when its own transaction says it was refused: until then it may still pay
 * out, so it is alerted, stays reserved and is looked up again.
 */
export const recordCheckResult = internalMutation({
  args: {
    refundId: v.id("refunds"),
    attempt: v.number(),
    /** Paymob's refunded total, when the read worked. */
    totalRefundedPiastres: v.optional(v.int64()),
    /** The refund's own transaction ended refused. */
    declined: v.optional(v.boolean()),
    code: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (
    ctx,
    { refundId, attempt, totalRefundedPiastres, declined, code },
  ): Promise<null> => {
    const now = Date.now();
    const refund = await ctx.db.get(refundId);
    // Only an uncertain claim is settled here; a succeeded one was a
    // read-back for applyTransaction only.
    if (!refund || refund.state !== "uncertain") return null;
    const donation = await ctx.db.get(refund.donationId);
    if (!donation) return null;
    const next = async () => {
      await ctx.scheduler.runAfter(
        refundCheckWait(attempt + 1),
        internal.finance.refunds.checkRefund,
        { refundId, attempt: attempt + 1 },
      );
    };

    if (totalRefundedPiastres === undefined) {
      const failedReads = (refund.failedReads ?? 0) + 1;
      await ctx.db.patch(refundId, { failedReads });
      await audit(
        ctx,
        refund,
        {
          action: "refund_check_failed",
          fromState: "uncertain",
          detail: `try:${attempt + 1} ${code ?? "UNKNOWN"}`,
        },
        now,
      );
      // Can't be settled while Paymob can't be read: staff look, and the
      // lookups go on (the daily check reads it too).
      if (failedReads >= REFUND_ALERT_AFTER_FAILED_READS) {
        await alertRefundProblem(ctx, refund, "refund_unsettled", now);
      }
      await next();
      return null;
    }

    // The larger of what was just read and what is recorded: a total never
    // goes down (applyTransaction refuses that).
    const total =
      totalRefundedPiastres > donation.refundedPiastres
        ? totalRefundedPiastres
        : donation.refundedPiastres;
    await settleRefunds(ctx, donation, total, now);
    const after = await ctx.db.get(refundId);
    if (!after || after.state !== "uncertain") return null;

    const reads = (refund.readsWithoutRefund ?? 0) + 1;
    if (declined) {
      await ctx.db.patch(refundId, {
        state: "failed",
        readsWithoutRefund: reads,
        error: "DECLINED",
        settledAt: now,
      });
      await audit(
        ctx,
        refund,
        {
          action: "refund_failed",
          fromState: "uncertain",
          toState: "failed",
          detail: `DECLINED after pending total:${total}`,
        },
        now,
      );
      await alertRefundProblem(ctx, refund, "refund_declined_later", now);
      return null;
    }
    const seenLate = reads >= REFUND_NOT_SEEN_AFTER_READS;
    if (seenLate && refund.paymobRefundTransactionId) {
      await alertRefundProblem(ctx, refund, "refund_still_pending", now);
    } else if (seenLate) {
      // Paymob had hours and shows no such refund: it didn't happen. If it
      // shows up later, the ledger records it as a refund from Paymob.
      await ctx.db.patch(refundId, {
        state: "failed",
        readsWithoutRefund: reads,
        error: "NOT_SEEN",
        settledAt: now,
      });
      await audit(
        ctx,
        refund,
        {
          action: "refund_failed",
          fromState: "uncertain",
          toState: "failed",
          detail: `NOT_SEEN total:${total}`,
        },
        now,
      );
      await alertRefundProblem(ctx, refund, "refund_not_seen_at_paymob", now);
      return null;
    }
    await ctx.db.patch(refundId, { readsWithoutRefund: reads });
    await audit(
      ctx,
      refund,
      {
        action: "refund_check",
        fromState: "uncertain",
        detail: `try:${attempt + 1} total:${total}`,
      },
      now,
    );
    await next();
    return null;
  },
});
