"use client";

import { CreditCard, Loader2, Lock, Mail } from "lucide-react";
import React, { useEffect, useId, useRef, useState } from "react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type {
  DonorChangeResponse,
  DonorManageResponse,
  DonorNewLinkResponse,
  DonorStopResponse,
  MonthlyGiftState,
} from "@/lib/donations/donorManage";
import type { DonationState } from "../../../convex/lib/donationRules";
import { DONOR_EMAIL_MAX } from "../../../convex/lib/donationStart";

/**
 * The donor page for a monthly gift (YKPAY plan item 13, YKPAY-17, R6).
 *
 * Shows only what `/api/donate/manage/view` says for the session in the
 * HTTP-only cookie: the amount, state, next date (date only: the time zone
 * of Paymob's dates is unproved, U13), the card's last four digits, the
 * last payments, and the donor's name, email and phone. Reading it changes
 * nothing. A charging gift can be stopped (a button, then a confirmation;
 * "Stopping" until Paymob confirms) or changed: a new amount or a new card
 * starts a new gift on Paymob's checkout, which replaces this one once its
 * first payment is paid (YKPAY-18). Without a session, or after a link that didn't open
 * (`?link=invalid`), it offers "Email me a new link", which answers the
 * same whether or not the address has a gift.
 *
 * Donor details carry `data-bug-mask` (bug reporter) and sit inside
 * `ph-no-capture` (PostHog leaves them out of autocapture and recordings).
 * No analytics event is sent from this page.
 */

type View =
  | { state: "loading" }
  | { state: "none" }
  | { state: "unavailable" }
  | {
      state: "gift";
      gift: Extract<DonorManageResponse, { result: "gift" }>["gift"];
    };

type Copy = {
  eyebrow: string;
  loading: string;
  title: string;
  test: string;
  monthly: (amount: string) => string;
  states: Record<MonthlyGiftState, string>;
  nextDate: string;
  noNextDate: string;
  card: string;
  cardEnding: (lastFour: string) => string;
  cardUnknown: string;
  started: string;
  yourDetails: string;
  name: string;
  email: string;
  phone: string;
  payments: string;
  noPayments: string;
  paymentStates: Partial<Record<DonationState, string>>;
  changeTitle: string;
  changeBody: string;
  newAmountLabel: string;
  changeAmount: string;
  newCard: string;
  changing: string;
  sameAmount: string;
  stopTitle: string;
  stopBody: string;
  stopButton: string;
  stopConfirmBody: string;
  stopConfirm: string;
  stopCancel: string;
  stoppingNow: string;
  stoppingNote: string;
  stoppedNote: string;
  stopResults: Record<"refused" | "none" | "unavailable", string>;
  contactNote: string;
  privateNote: string;
  noneTitle: string;
  noneBody: string;
  invalidTitle: string;
  invalidBody: string;
  unavailableTitle: string;
  unavailableBody: string;
  newLinkTitle: string;
  newLinkBody: string;
  emailLabel: string;
  send: string;
  sending: string;
  results: Record<DonorNewLinkResponse["result"], string>;
};

const CONTACT = "info@yallakafala.org";

const copy: Record<Locale, Copy> = {
  en: {
    eyebrow: "Monthly gift",
    loading: "Opening your monthly gift…",
    title: "Your monthly gift",
    test: "Test gift: no real money moves.",
    monthly: (amount) => `${amount} a month`,
    states: {
      pending: "Starting",
      active: "Active",
      payment_failed: "Last payment didn't go through",
      stopping: "Stopping",
      ended: "Stopped",
    },
    nextDate: "Next payment",
    noNextDate: "Not scheduled",
    card: "Card",
    cardEnding: (lastFour) => `Ending in ${lastFour}`,
    cardUnknown: "Not known yet",
    started: "Started",
    yourDetails: "Your details",
    name: "Name",
    email: "Email",
    phone: "Mobile number",
    payments: "Last payments",
    noPayments: "No payments yet.",
    paymentStates: {
      paid: "Received",
      partly_refunded: "Partly refunded",
      refunded: "Refunded",
      voided: "Cancelled",
      failed: "Didn't go through",
    },
    changeTitle: "Change your gift",
    changeBody:
      "A change starts a new monthly gift. Its first payment is taken now, on a secure payment page. Your current gift stops once that payment goes through; until then nothing changes.",
    newAmountLabel: "New monthly amount (EGP)",
    changeAmount: "Change amount",
    newCard: "Use a new card",
    changing: "Opening the payment page…",
    sameAmount:
      "That's your current amount. Enter a different one, or use a new card.",
    stopTitle: "Stop your gift",
    stopBody: "No more payments will be taken once your gift has stopped.",
    stopButton: "Stop my monthly gift",
    stopConfirmBody:
      "Are you sure you want to stop your monthly gift? You can start a new one any time.",
    stopConfirm: "Yes, stop it",
    stopCancel: "Keep my gift",
    stoppingNow: "Stopping…",
    stoppingNote:
      "We're stopping your gift with our payment provider. This page will show Stopped once they confirm, and we'll email you.",
    stoppedNote:
      "Your monthly gift has stopped. No more payments will be taken. Thank you for your support.",
    stopResults: {
      refused:
        "This gift can't be stopped from here right now. Please write to us.",
      none: "This page has expired. Open the link in your latest email again, or ask for a new link.",
      unavailable: "Something went wrong. Please try again in a few minutes.",
    },
    contactNote: `Questions about your gift? Reply to any receipt email or write to ${CONTACT}.`,
    privateNote:
      "This page is private to you. It closes after two hours; open the link in your email again, or ask for a new one.",
    noneTitle: "Open your monthly gift",
    noneBody:
      "Use the private link in your latest monthly gift email, or ask for a new link below.",
    invalidTitle: "This link has expired or isn't valid",
    invalidBody:
      "Links in our emails stop working after a while. Ask for a new link below and we'll email it to you.",
    unavailableTitle: "We can't show your gift right now",
    unavailableBody: "Please try again in a few minutes.",
    newLinkTitle: "Email me a new link",
    newLinkBody:
      "Enter the email address you gave when you started your monthly gift.",
    emailLabel: "Email",
    send: "Email me a new link",
    sending: "Sending…",
    results: {
      sent: "If this address has a monthly gift, we've emailed a new link to it. The link works for 24 hours.",
      too_many: "Too many requests. Please try again in an hour.",
      invalid: "Enter a valid email address, like name@example.com.",
      unavailable: "Something went wrong. Please try again in a few minutes.",
    },
  },
  ar: {
    eyebrow: "التبرع الشهري",
    loading: "جارٍ فتح تبرعك الشهري…",
    title: "تبرعك الشهري",
    test: "تبرع تجريبي: لا تُنقل أموال حقيقية.",
    monthly: (amount) => `${amount} شهريًا`,
    states: {
      pending: "قيد البدء",
      active: "نشط",
      payment_failed: "لم تتم آخر عملية دفع",
      stopping: "جارٍ الإيقاف",
      ended: "متوقف",
    },
    nextDate: "الدفعة التالية",
    noNextDate: "غير محددة",
    card: "البطاقة",
    cardEnding: (lastFour) => `تنتهي بـ ${lastFour}`,
    cardUnknown: "غير معروفة بعد",
    started: "تاريخ البدء",
    yourDetails: "بياناتك",
    name: "الاسم",
    email: "البريد الإلكتروني",
    phone: "رقم الموبايل",
    payments: "آخر الدفعات",
    noPayments: "لا توجد دفعات بعد.",
    paymentStates: {
      paid: "تم الاستلام",
      partly_refunded: "مسترد جزئيًا",
      refunded: "مسترد",
      voided: "ملغاة",
      failed: "لم تتم",
    },
    changeTitle: "تغيير تبرعك",
    changeBody:
      "التغيير يبدأ تبرعًا شهريًا جديدًا. تُخصم أول دفعة منه الآن، في صفحة دفع آمنة. يتوقف تبرعك الحالي بمجرد إتمام هذه الدفعة؛ وحتى ذلك الحين لا يتغير شيء.",
    newAmountLabel: "المبلغ الشهري الجديد (بالجنيه)",
    changeAmount: "تغيير المبلغ",
    newCard: "استخدام بطاقة جديدة",
    changing: "جارٍ فتح صفحة الدفع…",
    sameAmount:
      "هذا هو مبلغك الحالي. أدخل مبلغًا مختلفًا، أو استخدم بطاقة جديدة.",
    stopTitle: "إيقاف تبرعك",
    stopBody: "لن تُخصم أي دفعات أخرى بعد إيقاف تبرعك.",
    stopButton: "إيقاف تبرعي الشهري",
    stopConfirmBody:
      "هل أنت متأكد أنك تريد إيقاف تبرعك الشهري؟ يمكنك بدء تبرع جديد في أي وقت.",
    stopConfirm: "نعم، أوقفه",
    stopCancel: "الإبقاء على تبرعي",
    stoppingNow: "جارٍ الإيقاف…",
    stoppingNote:
      "نقوم بإيقاف تبرعك لدى مزود الدفع. ستعرض هذه الصفحة «متوقف» بمجرد تأكيده، وسنرسل لك رسالة.",
    stoppedNote: "تم إيقاف تبرعك الشهري. لن تُخصم أي دفعات أخرى. شكرًا لدعمك.",
    stopResults: {
      refused: "لا يمكن إيقاف هذا التبرع من هنا الآن. من فضلك راسلنا.",
      none: "انتهت صلاحية هذه الصفحة. افتح الرابط في أحدث رسالة وصلتك مرة أخرى، أو اطلب رابطًا جديدًا.",
      unavailable: "حدث خطأ. من فضلك حاول مرة أخرى بعد بضع دقائق.",
    },
    contactNote: `لديك سؤال عن تبرعك؟ رُدّ على أي رسالة إيصال أو راسلنا على ${CONTACT}.`,
    privateNote:
      "هذه الصفحة خاصة بك وتُغلق بعد ساعتين؛ افتح الرابط في بريدك مرة أخرى أو اطلب رابطًا جديدًا.",
    noneTitle: "افتح تبرعك الشهري",
    noneBody:
      "استخدم الرابط الخاص في آخر رسالة عن تبرعك الشهري، أو اطلب رابطًا جديدًا أدناه.",
    invalidTitle: "انتهت صلاحية هذا الرابط أو أنه غير صالح",
    invalidBody:
      "تتوقف الروابط في رسائلنا عن العمل بعد فترة. اطلب رابطًا جديدًا أدناه وسنرسله إلى بريدك.",
    unavailableTitle: "لا يمكننا عرض تبرعك الآن",
    unavailableBody: "من فضلك حاول مرة أخرى بعد بضع دقائق.",
    newLinkTitle: "أرسلوا لي رابطًا جديدًا",
    newLinkBody: "أدخل البريد الإلكتروني الذي استخدمته عند بدء تبرعك الشهري.",
    emailLabel: "البريد الإلكتروني",
    send: "أرسلوا لي رابطًا جديدًا",
    sending: "جارٍ الإرسال…",
    results: {
      sent: "إذا كان لهذا البريد تبرع شهري، فقد أرسلنا إليه رابطًا جديدًا. يعمل الرابط لمدة 24 ساعة.",
      too_many: "طلبات كثيرة. من فضلك حاول مرة أخرى بعد ساعة.",
      invalid: "أدخل بريدًا إلكترونيًا صحيحًا، مثل name@example.com.",
      unavailable: "حدث خطأ. من فضلك حاول مرة أخرى بعد بضع دقائق.",
    },
  },
};

const inputClass =
  "block min-h-12 w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-base text-gray-900 shadow-sm outline-none transition-colors placeholder:text-gray-400 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30";

/** Pounds, on screen only (R9): amounts are whole piastres everywhere else. */
function formatPounds(amountPiastres: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === "ar" ? "ar-EG" : "en-EG", {
    style: "currency",
    currency: "EGP",
    maximumFractionDigits: 0,
  }).format(amountPiastres / 100);
}

/** A date without a time, in Cairo (U13: Paymob's time zone is unproved). */
function formatDate(time: number, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "ar" ? "ar-EG" : "en-GB", {
    dateStyle: "long",
    timeZone: "Africa/Cairo",
  }).format(new Date(time));
}

async function fetchView(): Promise<DonorManageResponse | null> {
  try {
    const response = await fetch("/api/donate/manage/view", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return null;
    return (await response.json()) as DonorManageResponse;
  } catch {
    return null;
  }
}

function NewLinkForm({ t }: { t: Copy }) {
  const id = useId();
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<DonorNewLinkResponse["result"] | null>(
    null,
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setResult(null);
    let next: DonorNewLinkResponse["result"] = "unavailable";
    try {
      const response = await fetch("/api/donate/manage/new-link", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ email }),
      });
      const body = (await response.json()) as Partial<DonorNewLinkResponse>;
      if (body.result && body.result in t.results) next = body.result;
    } catch {
      next = "unavailable";
    }
    setResult(next);
    setSending(false);
  };

  return (
    <form
      onSubmit={submit}
      noValidate
      className="mt-8 border-t border-gray-100 pt-6"
    >
      <h2 className="text-lg font-semibold text-gray-900">{t.newLinkTitle}</h2>
      <p className="mt-1 text-gray-600">{t.newLinkBody}</p>
      <label
        htmlFor={`${id}-email`}
        className="mt-4 mb-1 block text-sm font-medium text-gray-900"
      >
        {t.emailLabel}
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          id={`${id}-email`}
          type="email"
          dir="ltr"
          autoComplete="email"
          maxLength={DONOR_EMAIL_MAX}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-describedby={result ? `${id}-result` : undefined}
          className={`${inputClass} ph-no-capture sm:flex-1`}
          data-bug-mask
        />
        <button
          type="submit"
          disabled={sending}
          className="primary-button inline-flex min-h-12 items-center justify-center gap-2 disabled:opacity-60"
        >
          {sending ? (
            <Loader2
              className="h-4 w-4 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : (
            <Mail className="h-4 w-4" aria-hidden="true" />
          )}
          {sending ? t.sending : t.send}
        </button>
      </div>
      <p
        id={`${id}-result`}
        role="status"
        className={
          result === "sent"
            ? "mt-3 text-emerald-700"
            : result
              ? "mt-3 text-red-700"
              : "sr-only"
        }
      >
        {result ? t.results[result] : ""}
      </p>
    </form>
  );
}

function Row({
  label,
  children,
  mask = false,
}: {
  label: string;
  children: React.ReactNode;
  mask?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:gap-4">
      <dt className="text-sm text-gray-600 sm:w-40 sm:shrink-0">{label}</dt>
      <dd
        className={`min-w-0 break-words font-medium text-gray-900 ${mask ? "ph-no-capture" : ""}`}
        {...(mask ? { "data-bug-mask": true } : {})}
      >
        {children}
      </dd>
    </div>
  );
}

/** How often, and how many times, a stopping gift is looked at again. */
const STOPPING_REFRESH_MS = 10_000;
const STOPPING_REFRESH_TRIES = 12;

/** A one-time key for a change: the same change gets the same checkout. */
function newChangeKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Arabic-Indic and Persian digits to 0-9, separators dropped. */
function westernAmount(text: string): string {
  return text
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s,\u066c]/g, "");
}

/**
 * Change amount or card (YKPAY-18): starts a new monthly gift on Paymob's
 * checkout, which replaces this one once its first payment is paid. A new
 * card is the same amount.
 */
function ChangeGift({
  t,
  locale,
  amountPiastres,
}: {
  t: Copy;
  locale: Locale;
  amountPiastres: number;
}) {
  const id = useId();
  const keyRef = useRef<string>("");
  const currentPounds = Math.round(amountPiastres / 100);
  const [amount, setAmount] = useState(String(currentPounds));
  const [busy, setBusy] = useState<"amount" | "card" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async (kind: "amount" | "card") => {
    if (busy) return;
    const pounds =
      kind === "card" ? currentPounds : Number(westernAmount(amount));
    if (kind === "amount" && pounds === currentPounds) {
      setError(t.sameAmount);
      return;
    }
    if (!keyRef.current) keyRef.current = newChangeKey();
    setBusy(kind);
    setError(null);
    let message: string = t.stopResults.unavailable;
    try {
      const response = await fetch("/api/donate/manage/change", {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          amountPounds: pounds,
          key: keyRef.current,
          language: locale,
        }),
      });
      const body = (await response.json()) as Partial<DonorChangeResponse>;
      if (body.ok === true && typeof body.checkoutUrl === "string") {
        const url = new URL(body.checkoutUrl);
        if (url.protocol === "https:" || url.protocol === "http:") {
          // Stay busy while the browser leaves for Paymob.
          window.location.assign(url.toString());
          return;
        }
      } else if (body.ok === false && body.message) {
        message = body.message[locale];
      }
    } catch {
      // Network down or an answer that isn't ours.
    }
    setError(message);
    setBusy(null);
  };

  return (
    <section className="mt-8 border-t border-gray-100 pt-6">
      <h2 className="text-lg font-semibold text-gray-900">{t.changeTitle}</h2>
      <p className="mt-1 text-gray-600">{t.changeBody}</p>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void start("amount");
        }}
      >
        <label
          htmlFor={`${id}-amount`}
          className="mt-4 mb-1 block text-sm font-medium text-gray-900"
        >
          {t.newAmountLabel}
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id={`${id}-amount`}
            type="text"
            inputMode="numeric"
            dir="ltr"
            autoComplete="off"
            maxLength={12}
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            aria-describedby={error ? `${id}-error` : undefined}
            className={`${inputClass} sm:flex-1`}
          />
          <button
            type="submit"
            disabled={busy !== null}
            className="primary-button inline-flex min-h-12 items-center justify-center gap-2 disabled:opacity-60"
          >
            {busy === "amount" && (
              <Loader2
                className="h-4 w-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            )}
            {busy === "amount" ? t.changing : t.changeAmount}
          </button>
        </div>
      </form>
      <button
        type="button"
        onClick={() => void start("card")}
        disabled={busy !== null}
        className="mt-3 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2 font-medium text-gray-900 shadow-sm transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60"
      >
        {busy === "card" ? (
          <Loader2
            className="h-4 w-4 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
        ) : (
          <CreditCard className="h-4 w-4" aria-hidden="true" />
        )}
        {busy === "card" ? t.changing : t.newCard}
      </button>
      <p
        id={`${id}-error`}
        role="status"
        className={error ? "mt-3 text-red-700" : "sr-only"}
      >
        {error ?? ""}
      </p>
    </section>
  );
}

/**
 * Stop (YKPAY-18): a button, then a confirmation. The page says "Stopping"
 * until Paymob confirms; the server never answers "stopped" before that.
 */
function StopGift({
  t,
  onState,
}: {
  t: Copy;
  onState: (state: MonthlyGiftState) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = async () => {
    if (sending) return;
    setSending(true);
    setError(null);
    let result: DonorStopResponse["result"] = "unavailable";
    try {
      const response = await fetch("/api/donate/manage/stop", {
        method: "POST",
        credentials: "same-origin",
      });
      const body = (await response.json()) as Partial<DonorStopResponse>;
      if (body.result) result = body.result;
    } catch {
      result = "unavailable";
    }
    setSending(false);
    if (result === "stopping") onState("stopping");
    else if (result === "stopped") onState("ended");
    else {
      setConfirming(false);
      setError(t.stopResults[result] ?? t.stopResults.unavailable);
    }
  };

  return (
    <section className="mt-8 border-t border-gray-100 pt-6">
      <h2 className="text-lg font-semibold text-gray-900">{t.stopTitle}</h2>
      <p className="mt-1 text-gray-600">{t.stopBody}</p>
      {confirming ? (
        <div className="mt-4 rounded-2xl bg-red-50 p-4" role="alertdialog">
          <p className="text-gray-900">{t.stopConfirmBody}</p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => void stop()}
              disabled={sending}
              className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-red-700 px-4 py-2 font-medium text-white shadow-sm transition-colors hover:bg-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300 disabled:opacity-60"
            >
              {sending && (
                <Loader2
                  className="h-4 w-4 animate-spin motion-reduce:animate-none"
                  aria-hidden="true"
                />
              )}
              {sending ? t.stoppingNow : t.stopConfirm}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={sending}
              className="inline-flex min-h-12 items-center justify-center rounded-xl border border-gray-200 bg-white px-4 py-2 font-medium text-gray-900 shadow-sm transition-colors hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:opacity-60"
            >
              {t.stopCancel}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
          className="mt-4 inline-flex min-h-12 items-center justify-center rounded-xl border border-red-200 bg-white px-4 py-2 font-medium text-red-700 shadow-sm transition-colors hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
        >
          {t.stopButton}
        </button>
      )}
      <p role="status" className={error ? "mt-3 text-red-700" : "sr-only"}>
        {error ?? ""}
      </p>
    </section>
  );
}

const STATE_STYLE: Record<MonthlyGiftState, string> = {
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  active: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  payment_failed: "bg-red-50 text-red-800 ring-red-200",
  stopping: "bg-amber-50 text-amber-800 ring-amber-200",
  ended: "bg-gray-100 text-gray-700 ring-gray-200",
};

export default function DonorManage({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const [view, setView] = useState<View>({ state: "loading" });
  const [invalidLink, setInvalidLink] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setInvalidLink(
      new URLSearchParams(window.location.search).get("link") === "invalid",
    );
    void fetchView().then((answer) => {
      if (cancelled) return;
      if (answer?.result === "gift") {
        setView({ state: "gift", gift: answer.gift });
      } else if (answer?.result === "none") {
        setView({ state: "none" });
      } else {
        setView({ state: "unavailable" });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // While stopping, look again a few times so the page turns to "Stopped"
  // once Paymob confirmed (the server never says so before).
  const stopping = view.state === "gift" && view.gift.state === "stopping";
  useEffect(() => {
    if (!stopping) return;
    let cancelled = false;
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (tries > STOPPING_REFRESH_TRIES) {
        window.clearInterval(timer);
        return;
      }
      void fetchView().then((answer) => {
        if (cancelled || answer?.result !== "gift") return;
        if (answer.gift.state !== "stopping") {
          window.clearInterval(timer);
          setView({ state: "gift", gift: answer.gift });
        }
      });
    }, STOPPING_REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [stopping]);

  let content: React.ReactNode;
  if (view.state === "loading") {
    content = (
      <div className="flex items-center gap-3 text-lg text-gray-700">
        <Loader2
          className="h-6 w-6 animate-spin text-primary motion-reduce:animate-none"
          aria-hidden="true"
        />
        {t.loading}
      </div>
    );
  } else if (view.state === "gift") {
    const { gift } = view;
    content = (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold leading-tight text-gray-900 md:text-3xl">
            {t.title}
          </h1>
          <span
            className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ${STATE_STYLE[gift.state]}`}
          >
            {t.states[gift.state]}
          </span>
        </div>
        {gift.test && (
          <p className="mt-3 rounded-xl bg-amber-50 px-4 py-2 text-sm font-medium text-amber-900">
            {t.test}
          </p>
        )}
        <p className="mt-4 text-3xl font-semibold text-primary">
          {t.monthly(formatPounds(gift.amountPiastres, locale))}
        </p>

        <dl className="mt-6 divide-y divide-gray-100">
          <Row label={t.nextDate}>
            {gift.nextChargeAt
              ? formatDate(gift.nextChargeAt, locale)
              : t.noNextDate}
          </Row>
          <Row label={t.card}>
            <span className="inline-flex items-center gap-2">
              <CreditCard
                className="h-4 w-4 text-gray-500"
                aria-hidden="true"
              />
              {gift.cardLastFour ? (
                <span dir="ltr">{t.cardEnding(gift.cardLastFour)}</span>
              ) : (
                t.cardUnknown
              )}
            </span>
          </Row>
          <Row label={t.started}>{formatDate(gift.startedAt, locale)}</Row>
        </dl>

        <h2 className="mt-8 text-lg font-semibold text-gray-900">
          {t.payments}
        </h2>
        {gift.payments.length === 0 ? (
          <p className="mt-2 text-gray-600">{t.noPayments}</p>
        ) : (
          <ul className="mt-2 divide-y divide-gray-100">
            {gift.payments.map((payment, index) => (
              <li
                key={`${payment.at}-${index}`}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3"
              >
                <span className="text-gray-700">
                  {formatDate(payment.at, locale)}
                </span>
                <span className="flex items-baseline gap-3">
                  <span className="font-medium text-gray-900">
                    {formatPounds(payment.amountPiastres, locale)}
                  </span>
                  <span
                    className={
                      payment.state === "paid"
                        ? "text-sm text-emerald-700"
                        : "text-sm text-gray-600"
                    }
                  >
                    {t.paymentStates[payment.state] ?? ""}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}

        <h2 className="mt-8 text-lg font-semibold text-gray-900">
          {t.yourDetails}
        </h2>
        <dl className="mt-2 divide-y divide-gray-100">
          <Row label={t.name} mask>
            {gift.donorName}
          </Row>
          <Row label={t.email} mask>
            <span dir="ltr">{gift.donorEmail}</span>
          </Row>
          <Row label={t.phone} mask>
            <span dir="ltr">{gift.donorPhone}</span>
          </Row>
        </dl>

        {gift.state === "stopping" && (
          <p
            role="status"
            className="mt-8 rounded-2xl bg-amber-50 p-4 text-amber-900"
          >
            {t.stoppingNote}
          </p>
        )}
        {gift.state === "ended" && (
          <p
            role="status"
            className="mt-8 rounded-2xl bg-gray-50 p-4 text-gray-700"
          >
            {t.stoppedNote}
          </p>
        )}
        {(gift.state === "active" || gift.state === "payment_failed") && (
          <>
            <ChangeGift
              t={t}
              locale={locale}
              amountPiastres={gift.amountPiastres}
            />
            <StopGift
              t={t}
              onState={(state) =>
                setView({ state: "gift", gift: { ...gift, state } })
              }
            />
          </>
        )}

        <p className="mt-8 rounded-2xl bg-primary/5 p-4 text-gray-700">
          {t.contactNote}
        </p>
        <p className="mt-4 flex items-start gap-2 text-sm text-gray-600">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t.privateNote}</span>
        </p>
      </>
    );
  } else {
    const title =
      view.state === "unavailable"
        ? t.unavailableTitle
        : invalidLink
          ? t.invalidTitle
          : t.noneTitle;
    const body =
      view.state === "unavailable"
        ? t.unavailableBody
        : invalidLink
          ? t.invalidBody
          : t.noneBody;
    content = (
      <>
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          <Lock className="h-6 w-6 text-primary" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold leading-tight text-gray-900 md:text-3xl">
          {title}
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-gray-700">{body}</p>
        <NewLinkForm t={t} />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-primary/[0.06] to-white">
      <section className="px-4 pt-28 pb-20 sm:px-6 md:pt-36">
        <div className="mx-auto max-w-2xl">
          <span className="eyebrow mb-4 block text-start">{t.eyebrow}</span>
          <div
            className="rounded-3xl bg-white p-6 text-start shadow-sm ring-1 ring-primary/10 md:p-10"
            aria-live="polite"
            aria-busy={view.state === "loading"}
          >
            {content}
          </div>
        </div>
      </section>
    </div>
  );
}
