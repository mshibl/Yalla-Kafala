import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  type ActionCtx,
  internalAction,
  internalMutation,
  internalQuery,
} from "../_generated/server";
import {
  type ApplyResult,
  transactionArg,
} from "../donations/applyTransaction";
import { donationSettings, type PaymobMode } from "../donations/settings";
import { insertStaffAlert } from "../email/outbox";
import {
  donationStateValidator,
  paymobModeValidator,
} from "../donations/validators";
import { decideDonation } from "../lib/donationRules";
import { CHECKOUT_TTL_MS } from "../lib/donationStart";
import {
  DAILY_REREAD_WINDOW_MS,
  decideAfterLookup,
  isDueForLookup,
  LATE_LOOKUP_AFTER_MS,
  LOOKUP_ALERT_AFTER_FAILURES,
  PENDING_SCAN_LIMIT,
  RECONCILE_BATCH_SIZE,
  RECONCILE_MAX_BATCHES,
  rereadHow,
  WEEKLY_REREAD_WINDOW_MS,
} from "../lib/reconcile";
import {
  getPaymobClient,
  type PaymobClient,
  type PaymobTransaction,
} from "./client";
import { PaymobError } from "./errors";
import { errorCode } from "./process";

// Lost callbacks and expiry (YKPAY plan item 9). Shape: Vergelo's
// convex/paymob/reconcile.ts. Rules and timings: convex/lib/reconcile.ts.
//
// - expireDue (crons.ts, every 15 minutes): each pending donation whose
//   checkout expired is looked up with Paymob (our reference, then Paymob's
//   order ID, U11). Only a lookup that SUCCEEDED and found nothing (or a
//   decline) lets expireAfterLookup mark it `expired`; a failed lookup is
//   counted and tried again, and alerted after a few. 24 hours after an
//   expiry, lateLookup looks again for a late success.
// - dailyReread (crons.ts, daily): re-reads the last 48 hours' donations
//   (failed and expired included) and the donations of open refunds. Once a
//   week the same job re-reads the last 30 days' paid donations.
//
// Every job works in batches of RECONCILE_BATCH_SIZE, one action each, and
// a failure on one donation is logged (a code only) and skipped, never
// stopping the batch. Money is written by applyTransaction alone (R2);
// expiry moves only `pending` to `expired`. The jobs look at
// `settings.available`, never `open`, so they run while donations are
// closed (R8). Rows of another mode are never touched (R7).

/** Logs a code only: never a body, a reference, an ID list or a key. */
function warn(event: string, code: string): void {
  console.warn(event, { code });
}

/** The client and mode, or null when donations are unavailable. */
function paymobFor(
  ctx: ActionCtx,
): { paymob: PaymobClient; mode: PaymobMode } | null {
  const settings = donationSettings();
  if (!settings.available) return null;
  try {
    return { paymob: getPaymobClient(ctx, settings), mode: settings.mode };
  } catch (error) {
    warn("PAYMOB_RECONCILE_UNAVAILABLE", errorCode(error));
    return null;
  }
}

/** What a lookup or read-back needs of a donation. */
type DonationForRead = {
  _id: Id<"donations">;
  state: Doc<"donations">["state"];
  mode: PaymobMode;
  reference: string;
  paymobOrderId?: string;
  paymobTransactionId?: string;
  flagged: boolean;
};

const donationForReadValidator = v.object({
  _id: v.id("donations"),
  state: donationStateValidator,
  mode: paymobModeValidator,
  reference: v.string(),
  paymobOrderId: v.optional(v.string()),
  paymobTransactionId: v.optional(v.string()),
  flagged: v.boolean(),
});

export const donationForRead = internalQuery({
  args: { donationId: v.id("donations") },
  returns: v.union(donationForReadValidator, v.null()),
  handler: async (ctx, { donationId }): Promise<DonationForRead | null> => {
    const row = await ctx.db.get(donationId);
    if (!row) return null;
    return {
      _id: row._id,
      state: row.state,
      mode: row.mode,
      reference: row.reference,
      paymobOrderId: row.paymobOrderId,
      paymobTransactionId: row.paymobTransactionId,
      flagged: row.flag !== undefined,
    };
  },
});
/** The last transaction for a donation: our reference, then the order (U11). */
async function lookUp(
  paymob: PaymobClient,
  row: DonationForRead,
): Promise<PaymobTransaction | null> {
  const byReference = await paymob.lookUpByReference(row.reference);
  if (byReference) return byReference;
  if (row.paymobOrderId) return await paymob.lookUpByOrderId(row.paymobOrderId);
  return null;
}

/**
 * Applies a transaction read back from Paymob. A refund or void is applied
 * through the donation's own paid transaction, as process.ts does.
 */
async function applyRead(
  ctx: ActionCtx,
  paymob: PaymobClient,
  tx: PaymobTransaction,
): Promise<ApplyResult> {
  const result: ApplyResult = await ctx.runMutation(
    internal.donations.applyTransaction.applyTransaction,
    { transaction: transactionArg(tx) },
  );
  if (result.outcome !== "read_parent") return result;
  const parent = await paymob.getTransaction(result.transactionId);
  if (parent.id !== result.transactionId || parent.isChild) {
    throw new PaymobError("BAD_RESPONSE");
  }
  return await ctx.runMutation(
    internal.donations.applyTransaction.applyTransaction,
    { transaction: transactionArg(parent) },
  );
}

// ---- Expiry: pending donations whose checkout expired ----

/**
 * Up to one batch of this mode's pending donations due for a lookup, oldest
 * first from `from`. `next` is where the following scan starts (null: all
 * seen), so rows that stay pending (flagged, another mode, still waiting)
 * never keep newer ones from being looked up.
 */
export const dueForLookup = internalQuery({
  args: {
    mode: paymobModeValidator,
    now: v.number(),
    from: v.optional(v.number()),
  },
  returns: v.object({
    donationIds: v.array(v.id("donations")),
    next: v.union(v.number(), v.null()),
  }),
  handler: async (ctx, { mode, now, from }) => {
    const rows = await ctx.db
      .query("donations")
      .withIndex("by_state_created", (q) =>
        q
          .eq("state", "pending")
          .gte("createdAt", from ?? 0)
          .lte("createdAt", now),
      )
      .take(PENDING_SCAN_LIMIT);
    const due: Id<"donations">[] = [];
    // A row looked up a moment ago is no longer due, so starting again at
    // the last row's own time repeats nothing.
    let next =
      rows.length === PENDING_SCAN_LIMIT
        ? (rows[rows.length - 1]?.createdAt ?? null)
        : null;
    for (const row of rows) {
      // A flagged row (a payment we refused, R3) waits for staff: looking
      // it up again would only repeat the refusal.
      if (row.mode !== mode || row.flag !== undefined) continue;
      if (!isDueForLookup(row, now, CHECKOUT_TTL_MS)) continue;
      due.push(row._id);
      if (due.length >= RECONCILE_BATCH_SIZE) {
        next = row.createdAt;
        break;
      }
    }
    return { donationIds: due, next };
  },
});

/**
 * Records one lookup of a pending donation. A failed one counts toward
 * LOOKUP_ALERT_AFTER_FAILURES, after which staff get one alert.
 */
export const noteLookup = internalMutation({
  args: {
    donationId: v.id("donations"),
    /** null when the lookup succeeded, else its error code. */
    failedCode: v.union(v.string(), v.null()),
  },
  returns: v.null(),
  handler: async (ctx, { donationId, failedCode }) => {
    const row = await ctx.db.get(donationId);
    if (!row) return null;
    const now = Date.now();
    if (failedCode === null) {
      await ctx.db.patch(donationId, { lookedUpAt: now, lookupFailures: 0 });
      return null;
    }
    const failures = (row.lookupFailures ?? 0) + 1;
    await ctx.db.patch(donationId, {
      lookedUpAt: now,
      lookupFailures: failures,
    });
    if (failures === LOOKUP_ALERT_AFTER_FAILURES) {
      const earlier = await ctx.db
        .query("staffAlerts")
        .withIndex("by_donation", (q) => q.eq("donationId", donationId))
        .collect();
      const alerted = earlier.some(
        (alert) => alert.kind === "read_back_failed" && alert.state === "open",
      );
      if (!alerted) {
        await insertStaffAlert(ctx, {
          kind: "read_back_failed",
          mode: row.mode,
          donationId,
          detail: `lookup:${failedCode}`,
          createdAt: now,
        });
      }
    }
    return null;
  },
});

/**
 * Marks a pending donation `expired`. Called ONLY by this file, right after
 * a lookup with Paymob succeeded and found no payment for it (`none`), or
 * only a decline it couldn't apply (`declined`). Moves `pending` to
 * `expired` and nothing else: no money (R2). Schedules the late lookup.
 */
export const expireAfterLookup = internalMutation({
  args: {
    donationId: v.id("donations"),
    lookup: v.union(v.literal("none"), v.literal("declined")),
  },
  returns: v.boolean(),
  handler: async (ctx, { donationId, lookup }) => {
    const row = await ctx.db.get(donationId);
    if (!row || row.state !== "pending") return false;
    const now = Date.now();
    const decision = decideDonation(
      {
        state: row.state,
        amountPiastres: row.amountPiastres,
        currency: row.currency,
        mode: row.mode,
        paymobTransactionId: row.paymobTransactionId,
        refundedPiastres: row.refundedPiastres,
        expiresAt: row.expiresAt,
      },
      { type: "expired" },
      now,
    );
    if (decision.kind !== "change") return false;
    await ctx.db.patch(donationId, decision.patch);
    await ctx.db.insert("donationAudit", {
      donationId,
      monthlyGiftId: row.monthlyGiftId,
      action: "expired",
      fromState: decision.from,
      toState: decision.to,
      actor: "system",
      detail: `lookup:${lookup}`,
      time: now,
    });
    await ctx.scheduler.runAfter(
      LATE_LOOKUP_AFTER_MS,
      internal.paymob.reconcile.lateLookup,
      { donationId },
    );
    return true;
  },
});

/** Looks one due donation up, then expires, applies or waits. */
async function lookUpPending(
  ctx: ActionCtx,
  paymob: PaymobClient,
  mode: PaymobMode,
  donationId: Id<"donations">,
): Promise<void> {
  const row: DonationForRead | null = await ctx.runQuery(
    internal.paymob.reconcile.donationForRead,
    { donationId },
  );
  if (!row || row.state !== "pending" || row.mode !== mode) return;
  let tx: PaymobTransaction | null;
  try {
    tx = await lookUp(paymob, row);
  } catch (error) {
    const code = errorCode(error);
    warn("PAYMOB_LOOKUP_FAILED", code);
    // The lookup failed: never expire on it. Counted, tried next run.
    await ctx.runMutation(internal.paymob.reconcile.noteLookup, {
      donationId,
      failedCode: code,
    });
    return;
  }
  await ctx.runMutation(internal.paymob.reconcile.noteLookup, {
    donationId,
    failedCode: null,
  });
  const decision = decideAfterLookup(tx);
  if (decision === "expire" || tx === null) {
    await ctx.runMutation(internal.paymob.reconcile.expireAfterLookup, {
      donationId,
      lookup: "none",
    });
    return;
  }
  // Still in progress at Paymob: looked up again after LOOKUP_GAP_MS.
  if (decision === "wait") return;
  await applyRead(ctx, paymob, tx);
  if (!tx.success) {
    // A decline normally made it `failed`; one that couldn't be applied
    // (e.g. on another integration) still proves no money was taken.
    await ctx.runMutation(internal.paymob.reconcile.expireAfterLookup, {
      donationId,
      lookup: "declined",
    });
  }
}

/**
 * The expiry job (crons.ts): one batch of due lookups, then the next batch
 * at once until every pending donation was seen, up to
 * RECONCILE_MAX_BATCHES.
 */
export const expireDue = internalAction({
  args: { batch: v.optional(v.number()), from: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const client = paymobFor(ctx);
    if (!client) return null;
    const {
      donationIds,
      next,
    }: { donationIds: Id<"donations">[]; next: number | null } =
      await ctx.runQuery(internal.paymob.reconcile.dueForLookup, {
        mode: client.mode,
        now: Date.now(),
        from: args.from,
      });
    let failed = 0;
    for (const donationId of donationIds) {
      try {
        await lookUpPending(ctx, client.paymob, client.mode, donationId);
      } catch (error) {
        failed += 1;
        warn("PAYMOB_EXPIRY_ITEM_FAILED", errorCode(error));
      }
    }
    if (failed > 0) console.warn("PAYMOB_EXPIRY_BATCH", { failed });
    const batch = (args.batch ?? 0) + 1;
    if (next !== null && batch < RECONCILE_MAX_BATCHES) {
      await ctx.scheduler.runAfter(0, internal.paymob.reconcile.expireDue, {
        batch,
        from: next,
      });
    }
    return null;
  },
});

/**
 * The second look, 24 hours after an expiry: a late success is applied
 * (expired → paid, R2). A failure is only logged: the daily re-read covers
 * the last 48 hours of donations, this one included.
 */
export const lateLookup = internalAction({
  args: { donationId: v.id("donations") },
  returns: v.null(),
  handler: async (ctx, { donationId }): Promise<null> => {
    const client = paymobFor(ctx);
    if (!client) return null;
    try {
      const row: DonationForRead | null = await ctx.runQuery(
        internal.paymob.reconcile.donationForRead,
        { donationId },
      );
      if (!row || row.state !== "expired" || row.mode !== client.mode) {
        return null;
      }
      const tx = await lookUp(client.paymob, row);
      if (tx && !tx.pending) await applyRead(ctx, client.paymob, tx);
    } catch (error) {
      warn("PAYMOB_LATE_LOOKUP_FAILED", errorCode(error));
    }
    return null;
  },
});

// ---- Daily re-read: recent donations and open refunds ----

const rereadPageValidator = v.object({
  donationIds: v.array(v.id("donations")),
  continueCursor: v.string(),
  isDone: v.boolean(),
});

type RereadPage = {
  donationIds: Id<"donations">[];
  continueCursor: string;
  isDone: boolean;
};

/** One page of this mode's donations made since `since`, worth re-reading. */
export const recentPage = internalQuery({
  args: {
    mode: paymobModeValidator,
    since: v.number(),
    /** Only donations Paymob holds money for (the weekly read). */
    paidOnly: v.optional(v.boolean()),
    paginationOpts: paginationOptsValidator,
  },
  returns: rereadPageValidator,
  handler: async (
    ctx,
    { mode, since, paidOnly, paginationOpts },
  ): Promise<RereadPage> => {
    const wanted = (row: Doc<"donations">) =>
      paidOnly
        ? row.state === "paid" || row.state === "partly_refunded"
        : rereadHow(row) !== "skip";
    const page = await ctx.db
      .query("donations")
      .withIndex("by_created", (q) => q.gte("createdAt", since))
      .paginate(paginationOpts);
    return {
      donationIds: page.page
        .filter((row) => row.mode === mode && wanted(row))
        .map((row) => row._id),
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

const OPEN_REFUND_STATES = ["claimed", "uncertain"] as const;
type OpenRefundState = (typeof OPEN_REFUND_STATES)[number];

/** One page of this mode's open refunds, as their donations. */
export const openRefundsPage = internalQuery({
  args: {
    mode: paymobModeValidator,
    state: v.union(v.literal("claimed"), v.literal("uncertain")),
    paginationOpts: paginationOptsValidator,
  },
  returns: rereadPageValidator,
  handler: async (
    ctx,
    { mode, state, paginationOpts },
  ): Promise<RereadPage> => {
    const page = await ctx.db
      .query("refunds")
      .withIndex("by_state_created", (q) => q.eq("state", state))
      .paginate(paginationOpts);
    const donationIds = new Set<Id<"donations">>();
    for (const refund of page.page) {
      if (refund.mode === mode) donationIds.add(refund.donationId);
    }
    return {
      donationIds: [...donationIds],
      continueCursor: page.continueCursor,
      isDone: page.isDone,
    };
  },
});

/** Reads one donation back from Paymob and applies what was read. */
async function rereadOne(
  ctx: ActionCtx,
  paymob: PaymobClient,
  mode: PaymobMode,
  donationId: Id<"donations">,
): Promise<void> {
  const row: DonationForRead | null = await ctx.runQuery(
    internal.paymob.reconcile.donationForRead,
    { donationId },
  );
  if (!row || row.mode !== mode) return;
  const how = rereadHow(row);
  if (how === "skip") return;
  let tx: PaymobTransaction | null;
  if (how === "transaction" && row.paymobTransactionId) {
    tx = await paymob.getTransaction(row.paymobTransactionId);
    if (tx.id !== row.paymobTransactionId) {
      throw new PaymobError("BAD_RESPONSE");
    }
  } else {
    tx = await lookUp(paymob, row);
  }
  if (tx && !tx.pending) await applyRead(ctx, paymob, tx);
}

/** The daily job's phases, in order. */
const REREAD_PHASES = ["recent", ...OPEN_REFUND_STATES] as const;
type RereadPhase = (typeof REREAD_PHASES)[number];

/** The daily job reads at most this many batches in one run. */
const DAILY_MAX_BATCHES = 200;

/** The weekly job covers a longer window, so it may read more. */
const WEEKLY_MAX_BATCHES = 2000;

/**
 * The daily job (crons.ts): re-reads every donation of the last 48 hours
 * that isn't pending or final, then the donations of open refunds, one
 * batch per action. Each batch schedules the next.
 *
 * The weekly job is the same with `paidOnly`: every paid or partly
 * refunded donation of the last 30 days, so a refund or void made on
 * Paymob's dashboard whose callback was lost is still found. Open refunds
 * are left to the daily one.
 */
export const dailyReread = internalAction({
  args: {
    paidOnly: v.optional(v.boolean()),
    phase: v.optional(
      v.union(
        v.literal("recent"),
        v.literal("claimed"),
        v.literal("uncertain"),
      ),
    ),
    cursor: v.optional(v.union(v.string(), v.null())),
    since: v.optional(v.number()),
    batch: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    const client = paymobFor(ctx);
    if (!client) return null;
    const phase: RereadPhase = args.phase ?? "recent";
    const paidOnly = args.paidOnly === true;
    const since =
      args.since ??
      Date.now() -
        (paidOnly ? WEEKLY_REREAD_WINDOW_MS : DAILY_REREAD_WINDOW_MS);
    const paginationOpts = {
      cursor: args.cursor ?? null,
      numItems: RECONCILE_BATCH_SIZE,
    };
    const page: RereadPage =
      phase === "recent"
        ? await ctx.runQuery(internal.paymob.reconcile.recentPage, {
            mode: client.mode,
            since,
            paidOnly,
            paginationOpts,
          })
        : await ctx.runQuery(internal.paymob.reconcile.openRefundsPage, {
            mode: client.mode,
            state: phase satisfies OpenRefundState,
            paginationOpts,
          });

    let failed = 0;
    for (const donationId of page.donationIds) {
      try {
        await rereadOne(ctx, client.paymob, client.mode, donationId);
      } catch (error) {
        failed += 1;
        warn("PAYMOB_REREAD_ITEM_FAILED", errorCode(error));
      }
    }
    if (failed > 0) console.warn("PAYMOB_REREAD_BATCH", { phase, failed });

    const batch = (args.batch ?? 0) + 1;
    if (batch >= (paidOnly ? WEEKLY_MAX_BATCHES : DAILY_MAX_BATCHES)) {
      console.warn("PAYMOB_REREAD_STOPPED", { code: "MAX_BATCHES" });
      return null;
    }
    const nextPhase = paidOnly
      ? undefined
      : REREAD_PHASES[REREAD_PHASES.indexOf(phase) + 1];
    const next: { phase: RereadPhase; cursor: string | null } | undefined =
      !page.isDone
        ? { phase, cursor: page.continueCursor }
        : nextPhase && { phase: nextPhase, cursor: null };
    if (next) {
      await ctx.scheduler.runAfter(0, internal.paymob.reconcile.dailyReread, {
        ...next,
        paidOnly,
        since,
        batch,
      });
    }
    return null;
  },
});
