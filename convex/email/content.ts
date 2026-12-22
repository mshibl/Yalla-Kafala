/**
 * What each outbox email says (plan item 16). Plain text, English and
 * Arabic. These are short working versions: YKPAY-15 replaces them with the
 * real templates (receipt, monthly started, renewal receipt, renewal
 * failed, stopped, refund, manage link).
 *
 * Pure and deterministic: the same row renders the same mail on every try,
 * which Resend's idempotency key needs. No donor name, email or phone in the
 * body, so a kept (fake) mail holds no donor detail.
 */
import type { Infer } from "convex/values";
import { formatPounds } from "../lib/money";
import type {
  emailKindValidator,
  paymobModeValidator,
  staffAlertKindValidator,
} from "../donations/validators";

export type EmailKind = Infer<typeof emailKindValidator>;
type Language = "en" | "ar";

export type EmailMessage = { subject: string; text: string };

export type DonorEmailFacts = {
  kind: Exclude<EmailKind, "staff_alert">;
  language: Language;
  reference: string;
  amountPiastres: bigint;
  eventAt: number;
  /** Payment mode: a mail about a test payment says so. */
  mode: Infer<typeof paymobModeValidator>;
};

export type StaffAlertFacts = {
  alertKind: Infer<typeof staffAlertKindValidator>;
  mode: Infer<typeof paymobModeValidator>;
  detail: string | undefined;
  reference: string | undefined;
  paymobTransactionId: string | undefined;
  paymobSubscriptionId: string | undefined;
  createdAt: number;
};

const SUBJECTS: Record<DonorEmailFacts["kind"], Record<Language, string>> = {
  receipt: {
    en: "Thank you for your donation to Yalla Kafala",
    ar: "شكرًا لتبرعك ليلا كفالة",
  },
  monthly_started: {
    en: "Your monthly gift to Yalla Kafala has started",
    ar: "بدأ تبرعك الشهري ليلا كفالة",
  },
  renewal_receipt: {
    en: "Your monthly gift to Yalla Kafala was received",
    ar: "وصل تبرعك الشهري ليلا كفالة",
  },
  refund: {
    en: "Your Yalla Kafala donation was refunded",
    ar: "تم رد تبرعك ليلا كفالة",
  },
};

const LINES: Record<
  Language,
  {
    amount: string;
    refunded: string;
    reference: string;
    date: string;
    test: string;
    thanks: string;
  }
> = {
  en: {
    amount: "Amount",
    refunded: "Refunded in total",
    reference: "Reference",
    date: "Date",
    test: "This was a test payment: no money moved.",
    thanks: "Thank you,\nYalla Kafala",
  },
  ar: {
    amount: "المبلغ",
    refunded: "إجمالي المبلغ المردود",
    reference: "الرقم المرجعي",
    date: "التاريخ",
    test: "كانت هذه عملية دفع تجريبية: لم يتم تحويل أي أموال.",
    thanks: "شكرًا لك،\nيلا كفالة",
  },
};

function formatDate(time: number, language: Language): string {
  return new Intl.DateTimeFormat(language === "ar" ? "ar-EG" : "en-GB", {
    dateStyle: "long",
    timeZone: "Africa/Cairo",
  }).format(new Date(time));
}

/** The mail to a donor about one payment event. */
export function donorEmail(facts: DonorEmailFacts): EmailMessage {
  const lines = LINES[facts.language];
  const testNote = facts.mode === "live" ? [] : ["", lines.test];
  const subjectPrefix = facts.mode === "live" ? "" : "[TEST] ";
  return {
    subject: subjectPrefix + SUBJECTS[facts.kind][facts.language],
    text: [
      SUBJECTS[facts.kind][facts.language],
      "",
      `${facts.kind === "refund" ? lines.refunded : lines.amount}: ${formatPounds(
        facts.amountPiastres,
        facts.language,
      )}`,
      `${lines.reference}: ${facts.reference}`,
      `${lines.date}: ${formatDate(facts.eventAt, facts.language)}`,
      ...testNote,
      "",
      lines.thanks,
    ].join("\n"),
  };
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
      "",
      "Open alerts are listed in the site's admin.",
    ].join("\n"),
  };
}
