"use client";

import {
  CheckCircle2,
  Clock,
  Heart,
  Loader2,
  Undo2,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { usePostHog } from "posthog-js/react";
import React, { useEffect, useRef, useState } from "react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type {
  DonationResultKind,
  DonationStatusResponse,
} from "@/lib/donations/donationResult";
import { formatPounds } from "../../../convex/lib/money";

/**
 * The result page after Paymob's checkout (YKPAY plan item 11, R1, R6).
 *
 * Shows only what `/api/donate/status` says, from our own backend: the
 * address has no reference and Paymob's "success" never reaches it, so
 * changing the address can't produce a thank-you. While the payment is
 * still being confirmed it keeps checking, then says a receipt will follow.
 *
 * The donation event goes to PostHog and the Meta pixel once, when the
 * backend first says "received" to this browser (`track`), with the amount
 * and kind only: no reference, name, email or phone.
 */

/** How often, and how many times, to ask again while confirming. */
const POLL_INTERVAL_MS = 3000;
const POLL_ATTEMPTS = 20;
/**
 * "Not completed" answers in a row before the page says so (about 12
 * seconds). A donor who was declined and then paid can arrive while the
 * decline is all we have: telling them to try again would charge them twice.
 */
const NOT_COMPLETED_ATTEMPTS = 5;

type View =
  | { state: "loading" }
  | { state: "received"; amountPiastres: number; kind: DonationResultKind }
  | { state: "confirming" }
  | { state: "slow" }
  | { state: "not_completed" }
  | { state: "returned" }
  | { state: "none" };

const copy = {
  en: {
    eyebrow: "Donate",
    loading: "Checking your donation…",
    receivedTitle: "Thank you for your donation",
    receivedOnce: (amount: string) =>
      `We've received your donation of ${amount}. A receipt is on its way to your email.`,
    receivedMonthly: (amount: string) =>
      `We've received the first ${amount} of your monthly gift. A receipt is on its way to your email.`,
    receivedNote:
      "Your gift helps children without parental care grow up in loving families.",
    confirmingTitle: "Confirming your payment",
    confirmingBody:
      "This usually takes a few seconds. Please keep this page open.",
    slowTitle: "Your payment is still being confirmed",
    slowBody:
      "It's taking longer than usual. You don't need to pay again: we'll email you a receipt as soon as your payment is confirmed.",
    notCompletedTitle: "Your donation wasn't completed",
    notCompletedBody:
      "We haven't received a payment, so you can try again. If your bank shows a charge, please don't pay again: we'll email you a receipt once the payment is confirmed.",
    tryAgain: "Try again",
    returnedTitle: "This donation was returned",
    returnedBody:
      "The payment was cancelled or refunded, and the money goes back to the card or wallet you paid with. Your bank may take some days to show it.",
    noneTitle: "We couldn't find a recent donation",
    noneBody:
      "If you've just paid, check your email for a receipt. You can also make a donation from the donate page.",
    toDonate: "Go to the donate page",
    home: "Back to the home page",
  },
  ar: {
    eyebrow: "تبرّع",
    loading: "جارٍ التحقق من تبرعك…",
    receivedTitle: "شكرًا لتبرعك",
    receivedOnce: (amount: string) =>
      `وصلنا تبرعك بمبلغ ${amount}. سيصلك الإيصال على بريدك الإلكتروني.`,
    receivedMonthly: (amount: string) =>
      `وصلنا أول ${amount} من تبرعك الشهري. سيصلك الإيصال على بريدك الإلكتروني.`,
    receivedNote:
      "تبرعك يساعد الأطفال فاقدي الرعاية الوالدية على أن يكبروا في أسر محبة.",
    confirmingTitle: "جارٍ تأكيد الدفع",
    confirmingBody:
      "يستغرق هذا عادةً بضع ثوانٍ. من فضلك أبقِ هذه الصفحة مفتوحة.",
    slowTitle: "ما زال الدفع قيد التأكيد",
    slowBody:
      "يستغرق الأمر وقتًا أطول من المعتاد. لا داعي للدفع مرة أخرى: سنرسل لك الإيصال على بريدك الإلكتروني فور تأكيد الدفع.",
    notCompletedTitle: "لم يكتمل تبرعك",
    notCompletedBody:
      "لم يصلنا أي مبلغ، ويمكنك المحاولة مرة أخرى. إذا ظهر خصم في حسابك البنكي، فمن فضلك لا تدفع مرة أخرى: سنرسل لك الإيصال على بريدك الإلكتروني فور تأكيد الدفع.",
    tryAgain: "حاول مرة أخرى",
    returnedTitle: "تم رد هذا التبرع",
    returnedBody:
      "تم إلغاء الدفع أو رد المبلغ، ويعود المال إلى البطاقة أو المحفظة التي دفعت بها. قد يستغرق ظهوره في حسابك بضعة أيام.",
    noneTitle: "لم نجد تبرعًا حديثًا",
    noneBody:
      "إذا كنت قد دفعت للتو، فراجع بريدك الإلكتروني للإيصال. ويمكنك أيضًا التبرع من صفحة التبرع.",
    toDonate: "اذهب إلى صفحة التبرع",
    home: "العودة إلى الصفحة الرئيسية",
  },
} as const;

type Fbq = (...args: unknown[]) => void;

/** The Meta pixel loads after the page; wait a little for it. */
function whenFbq(send: (fbq: Fbq) => void, triesLeft = 20) {
  const fbq = (window as unknown as { fbq?: Fbq }).fbq;
  if (fbq) {
    send(fbq);
    return;
  }
  if (triesLeft > 0) {
    window.setTimeout(() => whenFbq(send, triesLeft - 1), 500);
  }
}

async function fetchStatus(): Promise<DonationStatusResponse | null> {
  try {
    const response = await fetch("/api/donate/status", {
      cache: "no-store",
      credentials: "same-origin",
    });
    if (!response.ok) return null;
    return (await response.json()) as DonationStatusResponse;
  } catch {
    return null;
  }
}

export default function DonationResult({ locale }: { locale: Locale }) {
  const t = copy[locale];
  const posthog = usePostHog();
  const [view, setView] = useState<View>({ state: "loading" });
  const tracked = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let attempts = 0;
    let notCompleted = 0;

    const sendDonationEvent = (
      amountPiastres: number,
      kind: DonationResultKind,
    ) => {
      if (tracked.current) return;
      tracked.current = true;
      // Amount and kind only: never a reference or donor detail (R6).
      posthog?.capture("donation_completed", {
        amount_piastres: amountPiastres,
        currency: "EGP",
        kind,
      });
      whenFbq((fbq) =>
        fbq("track", "Donate", {
          value: amountPiastres / 100,
          currency: "EGP",
          content_category: kind,
        }),
      );
    };

    const check = async () => {
      attempts += 1;
      const status = await fetchStatus();
      if (cancelled) return;
      if (status?.result === "received") {
        setView({
          state: "received",
          amountPiastres: status.amountPiastres,
          kind: status.kind,
        });
        if (status.track) sendDonationEvent(status.amountPiastres, status.kind);
        return;
      }
      if (status?.result === "returned" || status?.result === "none") {
        setView({ state: status.result });
        return;
      }
      notCompleted = status?.result === "not_completed" ? notCompleted + 1 : 0;
      if (
        notCompleted >= NOT_COMPLETED_ATTEMPTS ||
        (notCompleted > 0 && attempts >= POLL_ATTEMPTS)
      ) {
        setView({ state: "not_completed" });
        return;
      }
      // Confirming, not completed so far, or the check itself failed: ask again for a while.
      if (attempts >= POLL_ATTEMPTS) {
        setView({ state: "slow" });
        return;
      }
      setView({ state: "confirming" });
      timer = window.setTimeout(check, POLL_INTERVAL_MS);
    };

    void check();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [posthog]);

  const donateHref = `/${locale}/donate#egypt`;

  let icon: React.ReactNode;
  let title: string;
  let body: React.ReactNode;
  let action: React.ReactNode = null;

  switch (view.state) {
    case "loading":
    case "confirming":
      icon = (
        <Loader2
          className="h-7 w-7 animate-spin text-primary motion-reduce:animate-none"
          aria-hidden="true"
        />
      );
      title = view.state === "loading" ? t.loading : t.confirmingTitle;
      body = view.state === "loading" ? null : t.confirmingBody;
      break;
    case "slow":
      icon = <Clock className="h-7 w-7 text-primary" aria-hidden="true" />;
      title = t.slowTitle;
      body = t.slowBody;
      break;
    case "received": {
      const amount = formatPounds(BigInt(view.amountPiastres), locale);
      icon = (
        <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
      );
      title = t.receivedTitle;
      body = (
        <>
          {view.kind === "monthly"
            ? t.receivedMonthly(amount)
            : t.receivedOnce(amount)}
          <span className="mt-3 flex items-start gap-2 text-gray-600">
            <Heart
              className="mt-1 h-4 w-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>{t.receivedNote}</span>
          </span>
        </>
      );
      action = (
        <Link href={`/${locale}`} className="primary-button">
          {t.home}
        </Link>
      );
      break;
    }
    case "not_completed":
      icon = <XCircle className="h-7 w-7 text-red-600" aria-hidden="true" />;
      title = t.notCompletedTitle;
      body = t.notCompletedBody;
      action = (
        <Link href={donateHref} className="primary-button">
          {t.tryAgain}
        </Link>
      );
      break;
    case "returned":
      icon = <Undo2 className="h-7 w-7 text-primary" aria-hidden="true" />;
      title = t.returnedTitle;
      body = t.returnedBody;
      action = (
        <Link href={`/${locale}`} className="primary-button">
          {t.home}
        </Link>
      );
      break;
    case "none":
      icon = <Heart className="h-7 w-7 text-primary" aria-hidden="true" />;
      title = t.noneTitle;
      body = t.noneBody;
      action = (
        <Link href={donateHref} className="primary-button">
          {t.toDonate}
        </Link>
      );
      break;
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-primary/[0.06] to-white">
      <section className="px-4 pt-28 pb-20 sm:px-6 md:pt-36">
        <div className="mx-auto max-w-xl">
          <span className="eyebrow mb-4 block text-start">{t.eyebrow}</span>
          <div
            className="rounded-3xl bg-white p-6 text-start shadow-sm ring-1 ring-primary/10 md:p-10"
            aria-live="polite"
            aria-busy={view.state === "loading" || view.state === "confirming"}
          >
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
              {icon}
            </div>
            <h1 className="text-2xl font-semibold leading-tight text-gray-900 md:text-3xl">
              {title}
            </h1>
            {body && (
              <p className="mt-4 text-lg leading-relaxed text-gray-700">
                {body}
              </p>
            )}
            {action && <div className="mt-8">{action}</div>}
          </div>
        </div>
      </section>
    </div>
  );
}
