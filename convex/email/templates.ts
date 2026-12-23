/**
 * The donor email templates (YKPAY plan item 16, R10): receipt, monthly
 * started, renewal receipt, renewal failed, stopped, refund and manage link,
 * each in English and Arabic, as HTML and plain text. Sent in the language
 * the donor used on the form (`donations.language`).
 *
 * - Pure and deterministic: the same facts render the same mail on every
 *   try, which Resend's idempotency key needs. No Convex imports, so it can
 *   be unit-tested and previewed (convex/email/preview.ts).
 * - Arabic is right-to-left in the mail's own markup: `dir="rtl"` and
 *   `lang="ar"` on the document and on every table, and `align` taken from
 *   the direction. Email clients ignore logical CSS (`text-align: start`),
 *   so the direction attributes carry it here.
 * - Every value put into the HTML goes through `escapeHtml`; the donor's
 *   name is the only donor-typed text, and the manage link is only used
 *   when it is an http(s) address.
 * - The monthly templates have a place for the private link that
 *   convex/email/outbox.ts makes when it builds the mail (`manageUrl`,
 *   YKPAY-17); without one they tell the donor how to reach us instead.
 */
import { formatPounds } from "../lib/money";

export type DonorEmailKind =
  | "receipt"
  | "monthly_started"
  | "renewal_receipt"
  | "renewal_failed"
  | "stopped"
  | "refund"
  | "manage_link";

export const DONOR_EMAIL_KINDS: readonly DonorEmailKind[] = [
  "receipt",
  "monthly_started",
  "renewal_receipt",
  "renewal_failed",
  "stopped",
  "refund",
  "manage_link",
];

export type EmailLanguage = "en" | "ar";

export type DonorEmailFacts = {
  kind: DonorEmailKind;
  language: EmailLanguage;
  /** Our reference (random hex). */
  reference: string;
  /**
   * The amount the mail states: paid, the monthly amount, or (refund) the
   * refunded total. Whole piastres.
   */
  amountPiastres: bigint;
  /** When the event happened (payment, failure, stop, refund). */
  eventAt: number;
  /** Payment mode: a mail about a test payment says so. */
  mode: "fake" | "test" | "live";
  /** Card or wallet, once known. */
  method?: "card" | "wallet";
  /** As the donor typed it. Escaped in the HTML. */
  donorName?: string;
  /** The private manage link (YKPAY-17). Used only when http(s). */
  manageUrl?: string;
};

export type RenderedEmail = { subject: string; text: string; html: string };

/** The site donors give on, and the address they can write to. */
export const EMAIL_SITE_URL = "https://eg.yallakafala.org";
export const EMAIL_CONTACT_ADDRESS = "info@yallakafala.org";

const BRAND = "#7b2082";
const MAX_NAME_LENGTH = 60;

/** Escapes text for HTML content and double- or single-quoted attributes. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * The donor's name for a greeting: trimmed, one line. Anyone can type any
 * name with any address on the form, so a name that holds a link, an email
 * address or a long message is left out (the greeting then has no name)
 * and our emails can't carry someone else's text.
 */
function cleanName(raw: string | undefined): string | undefined {
  const name = raw
    ?.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!name || name.length > MAX_NAME_LENGTH) return undefined;
  // "://", "www.", "@", a slash, or a dot joining two words ("example.com");
  // "A. Hassan" and "Mohamed A." are fine.
  if (/[@/\\]|www\.|[\p{L}\p{N}]{2,}\.[\p{L}]{2,}/iu.test(name)) {
    return undefined;
  }
  return name;
}

/** The manage link, only when it is an http(s) address. */
function cleanUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

/** A date and time in Cairo, in the donor's language. */
export function formatEmailDate(time: number, language: EmailLanguage): string {
  return new Intl.DateTimeFormat(language === "ar" ? "ar-EG" : "en-GB", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Africa/Cairo",
  }).format(new Date(time));
}

type Words = {
  charityName: string;
  charityLine: string;
  hello: (name: string) => string;
  helloNoName: string;
  labels: {
    amount: string;
    monthlyAmount: string;
    refunded: string;
    date: string;
    method: string;
    reference: string;
    charity: string;
  };
  methods: { card: string; wallet: string; unknown: string };
  receiptNote: string;
  testNote: string;
  testBanner: string;
  manageButton: string;
  otherCardButton: string;
  manageKeepPrivate: string;
  manageFallback: string;
  questions: string;
  thanks: string;
  footer: string;
};

const WORDS: Record<EmailLanguage, Words> = {
  en: {
    charityName: "Yalla Kafala",
    charityLine:
      "Yalla Kafala, an NGO registered in Egypt in 2021 (licence no. 990)",
    hello: (name) => `Hello ${name},`,
    helloNoName: "Hello,",
    labels: {
      amount: "Amount",
      monthlyAmount: "Monthly amount",
      refunded: "Refunded in total",
      date: "Date",
      method: "Payment method",
      reference: "Our reference",
      charity: "Charity",
    },
    methods: { card: "Card", wallet: "Mobile wallet", unknown: "Online" },
    receiptNote:
      "This is a receipt for your donation. It is not an official tax receipt.",
    testNote: "This email comes from our test system: no real money moved.",
    testBanner: "TEST: no money moved",
    manageButton: "Manage my monthly gift",
    otherCardButton: "Use another card",
    manageKeepPrivate:
      "This link is private: anyone who has it can manage your gift, so please don't forward this email.",
    manageFallback: `To stop or change your monthly gift, reply to this email or write to ${EMAIL_CONTACT_ADDRESS} with the reference above.`,
    questions: `Questions? Reply to this email or write to ${EMAIL_CONTACT_ADDRESS}.`,
    thanks: "With thanks,\nThe Yalla Kafala team",
    footer: "Yalla Kafala · Registered in Egypt, licence no. 990",
  },
  ar: {
    charityName: "يلا كفالة",
    charityLine:
      "يلا كفالة، منظمة غير حكومية مسجلة في مصر عام 2021 (رخصة رقم 990)",
    hello: (name) => `مرحبًا ${name}،`,
    helloNoName: "مرحبًا،",
    labels: {
      amount: "المبلغ",
      monthlyAmount: "المبلغ الشهري",
      refunded: "إجمالي المبلغ المردود",
      date: "التاريخ",
      method: "طريقة الدفع",
      reference: "الرقم المرجعي",
      charity: "الجهة",
    },
    methods: {
      card: "بطاقة",
      wallet: "محفظة إلكترونية",
      unknown: "دفع إلكتروني",
    },
    receiptNote: "هذا إيصال بتبرعك، وليس إيصالًا ضريبيًا رسميًا.",
    testNote: "هذه الرسالة من نظامنا التجريبي: لم يتم تحويل أي أموال حقيقية.",
    testBanner: "تجربة: لم يتم تحويل أي أموال",
    manageButton: "إدارة تبرعي الشهري",
    otherCardButton: "استخدام بطاقة أخرى",
    manageKeepPrivate:
      "هذا الرابط خاص بك: يستطيع أي شخص لديه الرابط إدارة تبرعك، لذا يُرجى عدم إعادة توجيه هذه الرسالة.",
    manageFallback: `لإيقاف تبرعك الشهري أو تغييره، رُدّ على هذه الرسالة أو راسلنا على ${EMAIL_CONTACT_ADDRESS} مع ذكر الرقم المرجعي أعلاه.`,
    questions: `لديك سؤال؟ رُدّ على هذه الرسالة أو راسلنا على ${EMAIL_CONTACT_ADDRESS}.`,
    thanks: "مع الشكر،\nفريق يلا كفالة",
    footer: "يلا كفالة · مسجلة في مصر، رخصة رقم 990",
  },
};

type DetailRow = "amount" | "date" | "method" | "reference" | "charity";

type Template = {
  subject: string;
  heading: string;
  /** Paragraphs after the greeting. */
  intro: string[];
  /** Which rows the details table shows, in order. */
  rows: DetailRow[];
  /** The label of the amount row. */
  amountLabel: keyof Words["labels"];
  /** A receipt: shows the "not an official tax receipt" note. */
  receipt: boolean;
  /** The manage link block, and its button. */
  manage?: "manage" | "other_card";
};

const RECEIPT_ROWS: DetailRow[] = [
  "amount",
  "date",
  "method",
  "reference",
  "charity",
];

const TEMPLATES: Record<DonorEmailKind, Record<EmailLanguage, Template>> = {
  receipt: {
    en: {
      subject: "Your donation receipt from Yalla Kafala",
      heading: "Thank you for your donation",
      intro: [
        "We have received your donation. It helps children without parental care grow up in loving families.",
      ],
      rows: RECEIPT_ROWS,
      amountLabel: "amount",
      receipt: true,
    },
    ar: {
      subject: "إيصال تبرعك ليلا كفالة",
      heading: "شكرًا لتبرعك",
      intro: [
        "وصلنا تبرعك. يساعد تبرعك الأطفال فاقدي الرعاية الوالدية على النشأة في أسر محبة.",
      ],
      rows: RECEIPT_ROWS,
      amountLabel: "amount",
      receipt: true,
    },
  },
  monthly_started: {
    en: {
      subject: "Your monthly gift to Yalla Kafala has started",
      heading: "Your monthly gift has started",
      intro: [
        "Thank you for giving every month. We have received your first payment.",
        "Your card will be charged the same amount every 30 days until you stop your gift. You can stop it at any time.",
      ],
      rows: RECEIPT_ROWS,
      amountLabel: "monthlyAmount",
      receipt: true,
      manage: "manage",
    },
    ar: {
      subject: "بدأ تبرعك الشهري ليلا كفالة",
      heading: "بدأ تبرعك الشهري",
      intro: [
        "شكرًا لتبرعك كل شهر. وصلتنا دفعتك الأولى.",
        "سيتم خصم المبلغ نفسه من بطاقتك كل 30 يومًا حتى توقف تبرعك. يمكنك إيقافه في أي وقت.",
      ],
      rows: RECEIPT_ROWS,
      amountLabel: "monthlyAmount",
      receipt: true,
      manage: "manage",
    },
  },
  renewal_receipt: {
    en: {
      subject: "Your monthly donation receipt from Yalla Kafala",
      heading: "Thank you for this month's gift",
      intro: [
        "We have received this month's payment of your monthly gift. Thank you for staying with us.",
      ],
      rows: RECEIPT_ROWS,
      amountLabel: "amount",
      receipt: true,
      manage: "manage",
    },
    ar: {
      subject: "إيصال تبرعك الشهري ليلا كفالة",
      heading: "شكرًا لتبرع هذا الشهر",
      intro: ["وصلتنا دفعة هذا الشهر من تبرعك الشهري. شكرًا لبقائك معنا."],
      rows: RECEIPT_ROWS,
      amountLabel: "amount",
      receipt: true,
      manage: "manage",
    },
  },
  renewal_failed: {
    en: {
      subject: "This month's payment for your monthly gift didn't go through",
      heading: "This month's payment didn't go through",
      intro: [
        "We tried to take this month's payment for your monthly gift to Yalla Kafala, but it didn't go through. No money was taken.",
        "If your card has expired or changed, you can use another card for your monthly gift.",
      ],
      rows: ["amount", "date", "reference"],
      amountLabel: "monthlyAmount",
      receipt: false,
      manage: "other_card",
    },
    ar: {
      subject: "لم تتم دفعة هذا الشهر لتبرعك الشهري",
      heading: "لم تتم دفعة هذا الشهر",
      intro: [
        "حاولنا تحصيل دفعة هذا الشهر من تبرعك الشهري ليلا كفالة، لكنها لم تتم. لم يُخصم أي مبلغ.",
        "إذا انتهت صلاحية بطاقتك أو تغيّرت، يمكنك استخدام بطاقة أخرى لتبرعك الشهري.",
      ],
      rows: ["amount", "date", "reference"],
      amountLabel: "monthlyAmount",
      receipt: false,
      manage: "other_card",
    },
  },
  stopped: {
    en: {
      subject: "Your monthly gift to Yalla Kafala has stopped",
      heading: "Your monthly gift has stopped",
      intro: [
        "Your monthly gift has stopped, and your card won't be charged for it again.",
        "Thank you for everything you have given. You are welcome back at any time.",
      ],
      rows: ["amount", "date", "reference"],
      amountLabel: "monthlyAmount",
      receipt: false,
    },
    ar: {
      subject: "توقف تبرعك الشهري ليلا كفالة",
      heading: "توقف تبرعك الشهري",
      intro: [
        "توقف تبرعك الشهري، ولن يتم الخصم من بطاقتك له مرة أخرى.",
        "شكرًا على كل ما قدّمته. يسعدنا أن تعود في أي وقت.",
      ],
      rows: ["amount", "date", "reference"],
      amountLabel: "monthlyAmount",
      receipt: false,
    },
  },
  refund: {
    en: {
      subject: "Your Yalla Kafala donation was refunded",
      heading: "Your donation was refunded",
      intro: [
        "We have refunded your donation. Depending on your bank or wallet, it can take a few working days to show on your statement.",
      ],
      rows: ["amount", "date", "method", "reference"],
      amountLabel: "refunded",
      receipt: false,
    },
    ar: {
      subject: "تم رد تبرعك ليلا كفالة",
      heading: "تم رد تبرعك",
      intro: [
        "قمنا برد تبرعك. قد يستغرق ظهور المبلغ في كشف حسابك بضعة أيام عمل، حسب البنك أو المحفظة.",
      ],
      rows: ["amount", "date", "method", "reference"],
      amountLabel: "refunded",
      receipt: false,
    },
  },
  manage_link: {
    en: {
      subject: "Your link to manage your monthly gift",
      heading: "Manage your monthly gift",
      intro: [
        "You asked for a link to manage your monthly gift to Yalla Kafala. Use the button below to see your gift, stop it, or change the amount or card.",
        "The link expires after a while. You can ask for a new one at any time. If you didn't ask for it, you can ignore this email.",
      ],
      rows: [],
      amountLabel: "amount",
      receipt: false,
      manage: "manage",
    },
    ar: {
      subject: "رابط إدارة تبرعك الشهري",
      heading: "إدارة تبرعك الشهري",
      intro: [
        "طلبت رابطًا لإدارة تبرعك الشهري ليلا كفالة. استخدم الزر أدناه لعرض تبرعك أو إيقافه أو تغيير المبلغ أو البطاقة.",
        "تنتهي صلاحية الرابط بعد فترة، ويمكنك طلب رابط جديد في أي وقت. إذا لم تطلب هذا الرابط، يمكنك تجاهل هذه الرسالة.",
      ],
      rows: [],
      amountLabel: "amount",
      receipt: false,
      manage: "manage",
    },
  },
};

type Facts = {
  words: Words;
  template: Template;
  name: string | undefined;
  url: string | undefined;
  test: boolean;
  rows: { label: string; value: string; ltr: boolean }[];
};

function gather(facts: DonorEmailFacts): Facts {
  const words = WORDS[facts.language];
  const template = TEMPLATES[facts.kind][facts.language];
  const values: Record<
    DetailRow,
    { label: string; value: string; ltr: boolean }
  > = {
    amount: {
      label: words.labels[template.amountLabel],
      value: formatPounds(facts.amountPiastres, facts.language),
      ltr: false,
    },
    date: {
      label: words.labels.date,
      value: formatEmailDate(facts.eventAt, facts.language),
      ltr: false,
    },
    method: {
      label: words.labels.method,
      value: words.methods[facts.method ?? "unknown"],
      ltr: false,
    },
    reference: {
      label: words.labels.reference,
      value: facts.reference,
      ltr: true,
    },
    charity: {
      label: words.labels.charity,
      value: words.charityLine,
      ltr: false,
    },
  };
  return {
    words,
    template,
    name: cleanName(facts.donorName),
    url: cleanUrl(facts.manageUrl),
    test: facts.mode !== "live",
    rows: template.rows.map((row) => values[row]),
  };
}

function renderText(f: Facts): string {
  const { words, template } = f;
  const lines: string[] = [];
  if (f.test) lines.push(`[${words.testBanner}]`, "");
  lines.push(template.heading, "");
  lines.push(f.name ? words.hello(f.name) : words.helloNoName, "");
  for (const paragraph of template.intro) lines.push(paragraph, "");
  if (f.rows.length > 0) {
    for (const row of f.rows) lines.push(`${row.label}: ${row.value}`);
    lines.push("");
  }
  if (template.receipt) lines.push(words.receiptNote, "");
  if (f.test) lines.push(words.testNote, "");
  if (template.manage) {
    if (f.url) {
      const button =
        template.manage === "other_card"
          ? words.otherCardButton
          : words.manageButton;
      lines.push(`${button}:`, f.url, "", words.manageKeepPrivate, "");
    } else {
      lines.push(words.manageFallback, "");
    }
  }
  lines.push(words.questions, "", words.thanks, "", "--", words.footer);
  lines.push(EMAIL_SITE_URL);
  return lines.join("\n");
}

function renderHtml(
  f: Facts,
  language: EmailLanguage,
  subject: string,
): string {
  const { words, template } = f;
  const rtl = language === "ar";
  const dir = rtl ? "rtl" : "ltr";
  const align = rtl ? "right" : "left";
  const font = rtl
    ? "Tahoma, 'Segoe UI', Arial, sans-serif"
    : "Helvetica, Arial, sans-serif";
  const e = escapeHtml;
  const para = (text: string, style = "") =>
    `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#2b2b2b;${style}">${e(text).replace(/\n/g, "<br>")}</p>`;

  const banner = f.test
    ? `<tr><td align="center" style="background:#fff4cc;color:#6b5200;font-size:14px;font-weight:bold;padding:10px 24px;">${e(words.testBanner)}</td></tr>`
    : "";

  const details =
    f.rows.length > 0
      ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="border-collapse:collapse;margin:8px 0 20px;background:#faf7fb;border-radius:8px;">${f.rows
          .map(
            (row, index) =>
              `<tr><td width="34%" align="${align}" valign="top" style="padding:12px 14px;font-size:14px;line-height:1.5;color:#6b6b6b;${index > 0 ? "border-top:1px solid #ece4ee;" : ""}">${e(row.label)}</td><td align="${align}" valign="top" style="padding:12px 14px;font-size:15px;line-height:1.5;color:#2b2b2b;font-weight:bold;${index > 0 ? "border-top:1px solid #ece4ee;" : ""}"${row.ltr ? ' dir="ltr"' : ""}>${row.ltr ? `<span dir="ltr" style="font-family:Menlo,Consolas,monospace;font-size:13px;word-break:break-all;">${e(row.value)}</span>` : e(row.value)}</td></tr>`,
          )
          .join("")}</table>`
      : "";

  let manage = "";
  if (template.manage) {
    if (f.url) {
      const button =
        template.manage === "other_card"
          ? words.otherCardButton
          : words.manageButton;
      manage = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="margin:4px 0 16px;"><tr><td align="center" bgcolor="${BRAND}" style="border-radius:8px;"><a href="${e(f.url)}" style="display:inline-block;padding:12px 24px;font-size:16px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px;">${e(button)}</a></td></tr></table>${para(words.manageKeepPrivate, "font-size:14px;color:#6b6b6b;")}`;
    } else {
      manage = para(words.manageFallback);
    }
  }

  const greeting = f.name ? para(words.hello(f.name)) : para(words.helloNoName);

  return `<!doctype html>
<html lang="${language}" dir="${dir}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${e(subject)}</title>
</head>
<body dir="${dir}" style="margin:0;padding:0;background:#f4f1f5;font-family:${font};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${e(template.heading)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="background:#f4f1f5;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;font-family:${font};">
<tr><td align="${align}" style="background:${BRAND};padding:20px 24px;color:#ffffff;font-size:22px;font-weight:bold;">${e(words.charityName)}</td></tr>
${banner}
<tr><td align="${align}" style="padding:28px 24px 12px;">
<h1 style="margin:0 0 20px;font-size:22px;line-height:1.35;color:${BRAND};">${e(template.heading)}</h1>
${greeting}
${template.intro.map((text) => para(text)).join("\n")}
${details}
${template.receipt ? para(words.receiptNote, "font-size:14px;color:#6b6b6b;") : ""}
${f.test ? para(words.testNote, "font-size:14px;color:#6b5200;") : ""}
${manage}
${para(words.questions, "font-size:14px;")}
${para(words.thanks)}
</td></tr>
<tr><td align="center" style="padding:16px 24px 24px;border-top:1px solid #ece4ee;font-size:12px;line-height:1.6;color:#8a8a8a;">${e(words.footer)}<br><a href="${EMAIL_SITE_URL}/${language}" style="color:${BRAND};text-decoration:underline;">eg.yallakafala.org</a></td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

/** Whether this kind of mail has a place for the private manage link. */
export function hasManageLink(kind: DonorEmailKind): boolean {
  return TEMPLATES[kind].en.manage !== undefined;
}

/** The mail to a donor: subject, plain text and HTML, in their language. */
export function renderDonorEmail(facts: DonorEmailFacts): RenderedEmail {
  const f = gather(facts);
  const subject = (f.test ? "[TEST] " : "") + f.template.subject;
  return {
    subject,
    text: renderText(f),
    html: renderHtml(f, facts.language, subject),
  };
}

/**
 * Every template in both languages with made-up data, for the finance
 * preview. The name carries HTML so the preview shows it escaped.
 */
export function previewDonorEmails(
  mode: "test" | "live",
): ({ kind: DonorEmailKind; language: EmailLanguage } & RenderedEmail)[] {
  const amounts: Record<DonorEmailKind, bigint> = {
    receipt: 125_050n,
    monthly_started: 50_000n,
    renewal_receipt: 50_000n,
    renewal_failed: 50_000n,
    stopped: 50_000n,
    refund: 25_000n,
    manage_link: 50_000n,
  };
  const out: ({
    kind: DonorEmailKind;
    language: EmailLanguage;
  } & RenderedEmail)[] = [];
  for (const kind of DONOR_EMAIL_KINDS) {
    for (const language of ["en", "ar"] as const) {
      out.push({
        kind,
        language,
        ...renderDonorEmail({
          kind,
          language,
          mode,
          reference: "3f9a1c7e2b5d4a6081c2",
          amountPiastres: amounts[kind],
          eventAt: Date.UTC(2026, 11, 22, 9, 30),
          method: kind === "receipt" || kind === "refund" ? "wallet" : "card",
          donorName:
            language === "ar"
              ? 'سارة <b>"تجربة"</b> & شركاه'
              : 'Sara <b>"Test"</b> & Co',
          manageUrl:
            kind === "monthly_started" ||
            kind === "renewal_receipt" ||
            kind === "renewal_failed" ||
            kind === "manage_link"
              ? `${EMAIL_SITE_URL}/api/donate/manage?token=made-up-preview-token`
              : undefined,
        }),
      });
    }
  }
  return out;
}
