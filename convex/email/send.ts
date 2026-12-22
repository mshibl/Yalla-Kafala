import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalAction } from "../_generated/server";
import {
  EMAIL_SEND_TIMEOUT_MS,
  readResendAnswer,
  type SendResult,
} from "../lib/emailRules";
import { emailSettings } from "./settings";

// The sender (YKPAY plan item 16): one try for one outbox row. Claim the
// row (convex/email/outbox.ts), send it through Resend with a timeout and
// the row's idempotency key, record the result. A failure only changes the
// outbox row; the payment it is about was committed before this ran.
//
// Logs: the row ID and a code only, never the address, subject or body.

const RESEND_EMAILS_URL = "https://api.resend.com/emails";

/** One POST to Resend. Never throws: a failure is a retryable code. */
async function sendThroughResend(
  apiKey: string,
  mail: {
    from: string;
    address: string;
    subject: string;
    text: string;
    html?: string;
    idempotencyKey: string;
  },
): Promise<SendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EMAIL_SEND_TIMEOUT_MS);
  try {
    const response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        // The same key on every try: Resend sends it once (24-hour window).
        "Idempotency-Key": mail.idempotencyKey,
      },
      body: JSON.stringify({
        from: mail.from,
        to: [mail.address],
        subject: mail.subject,
        text: mail.text,
        ...(mail.html ? { html: mail.html } : {}),
      }),
      signal: controller.signal,
    });
    let id: string | undefined;
    let errorName: string | undefined;
    try {
      const body = (await response.json()) as { id?: unknown; name?: unknown };
      if (typeof body.id === "string") id = body.id;
      if (typeof body.name === "string") errorName = body.name;
    } catch {
      // An empty or non-JSON answer: the status decides.
    }
    return readResendAnswer(response.status, id, errorName);
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    return { ok: false, code: timedOut ? "timeout" : "network", retry: true };
  } finally {
    clearTimeout(timer);
  }
}

/** Sends one outbox row, if it is due and email is configured. */
export const sendOne = internalAction({
  args: { outboxId: v.id("emailOutbox") },
  returns: v.null(),
  handler: async (ctx, { outboxId }): Promise<null> => {
    const settings = emailSettings();
    if (!settings.available) return null;
    const mail = await ctx.runMutation(internal.email.outbox.claim, {
      outboxId,
    });
    if (!mail) return null;
    if (settings.mode === "fake") {
      // claim keeps fake mail itself and returns null; never reached.
      return null;
    }
    const result = await sendThroughResend(settings.apiKey, {
      from: settings.from,
      ...mail,
    });
    await ctx.runMutation(internal.email.outbox.finish, { outboxId, result });
    return null;
  },
});
