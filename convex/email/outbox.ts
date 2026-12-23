import { v, type Infer } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { PaymobMode } from "../donations/settings";
import type { staffAlertKindValidator } from "../donations/validators";
import {
  EMAIL_LEASE_MS,
  EMAIL_SWEEP_BATCH,
  emailRetryWait,
  emailTooOld,
  paidEmailKey,
  refundEmailKey,
  renewalFailedEmailKey,
  resendIdempotencyKey,
  staffAlertEmailKey,
  stoppedEmailKey,
  voidEmailKey,
} from "../lib/emailRules";
import type { DonationState } from "../lib/donationRules";
import {
  donorEmail,
  type EmailKind,
  type EmailMessage,
  staffAlertEmail,
} from "./content";
import { addressAllowed, cleanAddress, emailSettings } from "./settings";
import { hasManageLink } from "./templates";
import { ensureManageLink } from "../donations/manageLinks";
import { hideToken } from "../lib/manageLink";

// The email outbox (YKPAY plan item 16, R6, R7). See convex/email/README.md.
//
// - enqueueEmail and insertStaffAlert run INSIDE the mutation that changes
//   the payment or raises the alert, so the row exists exactly when the
//   change does. The unique dedupeKey makes a repeat a no-op.
// - Sending happens later, in convex/email/send.ts, in its own action: a
//   failed or slow email can't undo or hold up a payment change.
// - Logs carry the row ID, the kind and a short code only: never an
//   address, a subject or a body.

type StaffAlertKind = Infer<typeof staffAlertKindValidator>;

/**
 * Queues one email, unless a row with this key already exists. Call it from
 * the mutation that makes the change. Hands it to the sender at once when
 * email is configured; otherwise it waits for the sweep.
 */
export async function enqueueEmail(
  ctx: MutationCtx,
  row: {
    kind: EmailKind;
    to: "donor" | "staff";
    dedupeKey: string;
    mode: PaymobMode;
    language: "en" | "ar";
    donationId?: Id<"donations">;
    staffAlertId?: Id<"staffAlerts">;
    amountPiastres?: bigint;
    eventAt: number;
  },
): Promise<Id<"emailOutbox"> | null> {
  const existing = await ctx.db
    .query("emailOutbox")
    .withIndex("by_dedupe", (q) => q.eq("dedupeKey", row.dedupeKey))
    .first();
  if (existing) return null;
  const now = Date.now();
  const id = await ctx.db.insert("emailOutbox", {
    ...row,
    state: "queued",
    attempts: 0,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
  });
  if (emailSettings().available) {
    await ctx.scheduler.runAfter(0, internal.email.send.sendOne, {
      outboxId: id,
    });
  }
  return id;
}

/**
 * Queues the donor's email for a donation that just moved `from` -> `to`
 * (called by applyTransaction with the row as written). Paid: a receipt
 * (one per donation). Refunded in part or whole: one per refunded total.
 * Voided: one.
 */
export async function enqueueDonationEmail(
  ctx: MutationCtx,
  donation: Doc<"donations">,
  from: DonationState,
  to: DonationState,
  now: number,
): Promise<void> {
  const base = {
    to: "donor" as const,
    mode: donation.mode,
    language: donation.language,
    donationId: donation._id,
    eventAt: now,
  };
  if (to === "paid" && from !== "paid") {
    const kind: EmailKind =
      donation.kind === "monthly_first"
        ? "monthly_started"
        : donation.kind === "monthly_renewal"
          ? "renewal_receipt"
          : "receipt";
    await enqueueEmail(ctx, {
      ...base,
      kind,
      dedupeKey: paidEmailKey(donation._id),
      amountPiastres: donation.amountPiastres,
    });
    return;
  }
  if (to === "partly_refunded" || to === "refunded") {
    await enqueueEmail(ctx, {
      ...base,
      kind: "refund",
      dedupeKey: refundEmailKey(donation._id, donation.refundedPiastres),
      amountPiastres: donation.refundedPiastres,
    });
    return;
  }
  if (to === "voided" && from !== "voided") {
    await enqueueEmail(ctx, {
      ...base,
      kind: "refund",
      dedupeKey: voidEmailKey(donation._id),
      amountPiastres: donation.amountPiastres,
    });
  }
}

/**
 * Queues the donor's "this month's payment didn't go through" email for a
 * gift that a declined renewal just made `payment_failed` (plan item 14),
 * about the failed renewal's donation. One per failure period, by its key
 * (renewalFailedEmailKey). The template promises no retry date (U6).
 */
export async function enqueueRenewalFailedEmail(
  ctx: MutationCtx,
  gift: Doc<"monthlyGifts">,
  donationId: Id<"donations">,
  now: number,
): Promise<void> {
  await enqueueEmail(ctx, {
    kind: "renewal_failed",
    to: "donor",
    dedupeKey: renewalFailedEmailKey(gift._id, gift.lastPaidAt),
    mode: gift.mode,
    language: gift.language,
    donationId,
    amountPiastres: gift.amountPiastres,
    eventAt: now,
  });
}

/**
 * Queues the donor's "your monthly gift has stopped" email, once per gift
 * (stoppedEmailKey), in the step where Paymob's confirmed cancel ends it
 * (plan item 13, R5). About the gift's first donation, whose reference the
 * mail shows. A gift replaced by a new one (changed amount or card) gets
 * none: the new gift's own mail tells the donor.
 */
export async function enqueueGiftStoppedEmail(
  ctx: MutationCtx,
  gift: Doc<"monthlyGifts">,
  now: number,
): Promise<void> {
  if (!gift.firstDonationId || gift.stopReason === "replaced") return;
  await enqueueEmail(ctx, {
    kind: "stopped",
    to: "donor",
    dedupeKey: stoppedEmailKey(gift._id),
    mode: gift.mode,
    language: gift.language,
    donationId: gift.firstDonationId,
    amountPiastres: gift.amountPiastres,
    eventAt: now,
  });
}

/**
 * Inserts a staffAlerts row and queues its email to the staff address, in
 * one step. Every place that raises an alert uses this.
 */
export async function insertStaffAlert(
  ctx: MutationCtx,
  alert: {
    kind: StaffAlertKind;
    mode: PaymobMode;
    donationId?: Id<"donations">;
    monthlyGiftId?: Id<"monthlyGifts">;
    refundId?: Id<"refunds">;
    paymobTransactionId?: string;
    paymobSubscriptionId?: string;
    detail?: string;
    createdAt: number;
  },
): Promise<Id<"staffAlerts">> {
  const alertId = await ctx.db.insert("staffAlerts", {
    ...alert,
    state: "open",
  });
  await enqueueEmail(ctx, {
    kind: "staff_alert",
    to: "staff",
    dedupeKey: staffAlertEmailKey(alertId),
    mode: alert.mode,
    language: "en",
    donationId: alert.donationId,
    staffAlertId: alertId,
    eventAt: alert.createdAt,
  });
  return alertId;
}

/** What one try sends. The address never leaves this and send.ts. */
const claimedValidator = v.object({
  address: v.string(),
  subject: v.string(),
  text: v.string(),
  html: v.optional(v.string()),
  idempotencyKey: v.string(),
});

/** The address and mail for a row, or a code saying why there is none. */
async function buildMail(
  ctx: MutationCtx,
  row: Doc<"emailOutbox">,
  staffAddress: string | undefined,
): Promise<
  { address: string; message: EmailMessage; token?: string } | { code: string }
> {
  if (row.to === "staff") {
    if (!row.staffAlertId) return { code: "no_alert" };
    const alert = await ctx.db.get(row.staffAlertId);
    if (!alert) return { code: "no_alert" };
    if (!staffAddress) return { code: "no_staff_address" };
    const donation = alert.donationId
      ? await ctx.db.get(alert.donationId)
      : null;
    return {
      address: staffAddress,
      message: staffAlertEmail({
        alertKind: alert.kind,
        mode: alert.mode,
        detail: alert.detail,
        reference: donation?.reference,
        paymobTransactionId: alert.paymobTransactionId,
        paymobSubscriptionId: alert.paymobSubscriptionId,
        createdAt: alert.createdAt,
      }),
    };
  }
  if (!row.donationId || row.kind === "staff_alert") {
    return { code: "no_donation" };
  }
  const donation = await ctx.db.get(row.donationId);
  if (!donation) return { code: "no_donation" };
  const address = cleanAddress(donation.donorEmail);
  if (!address) return { code: "bad_address" };
  // A monthly mail carries the gift's private link (YKPAY-17), made now
  // from the row's ID so every try sends the same mail. Without the shared
  // secret the mail says to write to us; a manage link mail can't go.
  const link =
    hasManageLink(row.kind) && donation.monthlyGiftId
      ? await ensureManageLink(ctx, {
          outboxId: row._id,
          monthlyGiftId: donation.monthlyGiftId,
          requested: row.kind === "manage_link",
          now: Date.now(),
        })
      : null;
  if (row.kind === "manage_link" && !link) return { code: "no_manage_link" };
  return {
    address,
    token: link?.token,
    message: donorEmail({
      manageUrl: link?.url,
      kind: row.kind,
      language: row.language,
      reference: donation.reference,
      amountPiastres: row.amountPiastres ?? donation.amountPiastres,
      eventAt: row.eventAt,
      mode: row.mode,
      method: donation.method,
      donorName: donation.donorName,
    }),
  };
}

/**
 * Gives up on a row. A donor's email raises a staff alert, one open per
 * donation and cause; a staff email doesn't, or a broken staff address
 * would raise alerts about its own alerts.
 */
async function giveUp(
  ctx: MutationCtx,
  row: Doc<"emailOutbox">,
  code: string,
  now: number,
): Promise<void> {
  await ctx.db.patch(row._id, {
    state: "failed",
    leaseUntil: undefined,
    nextAttemptAt: undefined,
    lastError: code,
    updatedAt: now,
  });
  console.warn("EMAIL_FAILED", {
    outboxId: row._id,
    kind: row.kind,
    attempts: row.attempts,
    code,
  });
  if (row.to !== "donor") return;
  const detail = `${row.kind}: ${code}`;
  const earlier = await ctx.db
    .query("staffAlerts")
    .withIndex("by_donation", (q) => q.eq("donationId", row.donationId))
    .filter((q) =>
      q.and(
        q.eq(q.field("kind"), "email_failed"),
        q.eq(q.field("state"), "open"),
        q.eq(q.field("detail"), detail),
      ),
    )
    .first();
  if (earlier) return;
  await insertStaffAlert(ctx, {
    kind: "email_failed",
    mode: row.mode,
    donationId: row.donationId,
    detail,
    createdAt: now,
  });
}

/** Why a due row must not be sent any more, or undefined. */
async function skipReason(
  ctx: MutationCtx,
  row: Doc<"emailOutbox">,
  now: number,
): Promise<string | undefined> {
  if (emailTooOld(row, now)) return "too_old";
  if (row.staffAlertId) {
    const alert = await ctx.db.get(row.staffAlertId);
    if (alert?.state === "resolved") return "alert_resolved";
  }
  return undefined;
}

/** How long a row waits when its address can't be found yet. */
const WAIT_FOR_SETTINGS_MS = 60 * 60_000;

/**
 * Claims a due row for one try. Returns the mail to send, or null when
 * there is nothing to send now: EMAIL_MODE missing (the row waits), not
 * due, claimed by another sender, kept (fake), skipped (too old, its alert
 * already handled, or in test mode not on the allowed list), or waiting for
 * the staff address.
 */
export const claim = internalMutation({
  args: { outboxId: v.id("emailOutbox") },
  returns: v.union(v.null(), claimedValidator),
  handler: async (ctx, { outboxId }) => {
    const settings = emailSettings();
    if (!settings.available) return null;
    const row = await ctx.db.get(outboxId);
    if (!row) return null;
    const now = Date.now();
    const due =
      (row.state === "queued" && (row.nextAttemptAt ?? 0) <= now) ||
      (row.state === "sending" && (row.leaseUntil ?? 0) <= now);
    if (!due) return null;

    const skip = await skipReason(ctx, row, now);
    if (skip) {
      await ctx.db.patch(outboxId, {
        state: "skipped",
        leaseUntil: undefined,
        nextAttemptAt: undefined,
        lastError: skip,
        updatedAt: now,
      });
      return null;
    }

    const mail = await buildMail(ctx, row, settings.staffAddress);
    if ("code" in mail) {
      if (mail.code === "no_staff_address") {
        await ctx.db.patch(outboxId, {
          state: "queued",
          leaseUntil: undefined,
          nextAttemptAt: now + WAIT_FOR_SETTINGS_MS,
          lastError: mail.code,
          updatedAt: now,
        });
        return null;
      }
      await giveUp(ctx, row, mail.code, now);
      return null;
    }

    if (settings.mode === "fake") {
      // A private link is never stored in plain text, even in a kept mail:
      // `donations/manage:fakeLink` makes it again for local testing.
      const kept = mail.token
        ? hideToken(mail.message, mail.token)
        : mail.message;
      await ctx.db.patch(outboxId, {
        state: "kept",
        leaseUntil: undefined,
        nextAttemptAt: undefined,
        keptSubject: kept.subject,
        keptText: kept.text,
        keptHtml: kept.html,
        updatedAt: now,
      });
      return null;
    }
    if (!addressAllowed(settings, mail.address)) {
      await ctx.db.patch(outboxId, {
        state: "skipped",
        leaseUntil: undefined,
        nextAttemptAt: undefined,
        lastError: "not_allowed",
        updatedAt: now,
      });
      return null;
    }

    await ctx.db.patch(outboxId, {
      state: "sending",
      attempts: row.attempts + 1,
      leaseUntil: now + EMAIL_LEASE_MS,
      nextAttemptAt: undefined,
      updatedAt: now,
    });
    return {
      address: mail.address,
      subject: mail.message.subject,
      text: mail.message.text,
      html: mail.message.html,
      idempotencyKey: resendIdempotencyKey(outboxId, row.resends),
    };
  },
});

/** Records one try's result: sent, queued again after a wait, or failed. */
export const finish = internalMutation({
  args: {
    outboxId: v.id("emailOutbox"),
    result: v.union(
      v.object({ ok: v.literal(true), id: v.string() }),
      v.object({ ok: v.literal(false), code: v.string(), retry: v.boolean() }),
    ),
  },
  returns: v.null(),
  handler: async (ctx, { outboxId, result }) => {
    const row = await ctx.db.get(outboxId);
    if (!row || row.state !== "sending") return null;
    const now = Date.now();
    if (result.ok) {
      await ctx.db.patch(outboxId, {
        state: "sent",
        resendId: result.id,
        sentAt: now,
        leaseUntil: undefined,
        lastError: undefined,
        updatedAt: now,
      });
      if (row.staffAlertId) {
        await ctx.db.patch(row.staffAlertId, { emailedAt: now });
      }
      return null;
    }
    const wait = result.retry ? emailRetryWait(row.attempts) : undefined;
    if (wait !== undefined) {
      await ctx.db.patch(outboxId, {
        state: "queued",
        leaseUntil: undefined,
        nextAttemptAt: now + wait,
        lastError: result.code,
        updatedAt: now,
      });
      await ctx.scheduler.runAfter(wait, internal.email.send.sendOne, {
        outboxId,
      });
      return null;
    }
    await giveUp(ctx, row, result.code, now);
    return null;
  },
});

/**
 * The sweep (cron): hands every due row to the sender. Picks up rows that
 * waited for EMAIL_MODE, retries whose scheduled run was lost, and rows
 * whose sender died while `sending`. Does nothing while EMAIL_MODE is
 * missing.
 */
export const sweep = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    if (!emailSettings().available) return 0;
    const now = Date.now();
    const queued = await ctx.db
      .query("emailOutbox")
      .withIndex("by_state_next", (q) =>
        q.eq("state", "queued").lte("nextAttemptAt", now),
      )
      .take(EMAIL_SWEEP_BATCH);
    const stuck = await ctx.db
      .query("emailOutbox")
      .withIndex("by_state_lease", (q) =>
        q.eq("state", "sending").lte("leaseUntil", now),
      )
      .take(EMAIL_SWEEP_BATCH);
    for (const row of [...queued, ...stuck]) {
      await ctx.scheduler.runAfter(0, internal.email.send.sendOne, {
        outboxId: row._id,
      });
    }
    return queued.length + stuck.length;
  },
});
