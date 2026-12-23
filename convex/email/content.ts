/**
 * What each outbox email says (plan item 16). Donor mail comes from the
 * English and Arabic templates in ./templates.ts (HTML and plain text);
 * staff alerts are plain English text.
 *
 * Pure and deterministic: the same row renders the same mail on every try,
 * which Resend's idempotency key needs.
 */
import type { Infer } from "convex/values";
import type {
  emailKindValidator,
  paymobModeValidator,
  staffAlertKindValidator,
} from "../donations/validators";
import {
  type DonorEmailFacts,
  type DonorEmailKind,
  renderDonorEmail,
} from "./templates";

export type EmailKind = Infer<typeof emailKindValidator>;

export type EmailMessage = { subject: string; text: string; html?: string };

export type { DonorEmailFacts };

// The outbox's donor kinds and the templates must name the same values.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
/** Compile-time only: fails the typecheck when the kinds drift apart. */
export type DonorKindsMatchTemplates = Assert<
  Same<Exclude<EmailKind, "staff_alert">, DonorEmailKind>
>;

export type StaffAlertFacts = {
  alertKind: Infer<typeof staffAlertKindValidator>;
  mode: Infer<typeof paymobModeValidator>;
  detail: string | undefined;
  reference: string | undefined;
  paymobTransactionId: string | undefined;
  paymobSubscriptionId: string | undefined;
  createdAt: number;
};

/** The mail to a donor about one event, in their language. */
export function donorEmail(facts: DonorEmailFacts): EmailMessage {
  return renderDonorEmail(facts);
}

/** The mail to the staff address about one staffAlerts row. English. */
export function staffAlertEmail(facts: StaffAlertFacts): EmailMessage {
  const optional = (label: string, value: string | undefined) =>
    value ? [`${label}: ${value}`] : [];
  return {
    subject: `[Yalla Kafala ${facts.mode}] Donation alert: ${facts.alertKind}`,
    text: [
      `A donation alert needs a look: ${facts.alertKind}.`,
      "",
      `Mode: ${facts.mode}`,
      ...optional("Detail", facts.detail),
      ...optional("Reference", facts.reference),
      ...optional("Paymob transaction", facts.paymobTransactionId),
      ...optional("Paymob subscription", facts.paymobSubscriptionId),
      `Raised: ${new Date(facts.createdAt).toISOString()}`,
      // R5: a charge after a stop is offered to staff as a refund.
      ...(facts.alertKind === "charge_after_stop"
        ? [
            "",
            "This charge came after the gift was stopped or replaced: refund this donation in full.",
          ]
        : []),
      "",
      "Open alerts are listed in the site's admin.",
    ].join("\n"),
  };
}
