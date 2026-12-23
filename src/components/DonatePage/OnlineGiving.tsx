"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import React from "react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import {
  REGION_QUERY_PARAM,
  isProductionHost,
  regionOrigin,
  type Region,
} from "@/lib/region";
import DonateForm, { OtherWaysHeading } from "./DonateForm";
import { useDonationsStatus } from "./useDonationsOpen";

/** The donate form's anchor on the Egypt site's donate page. */
export const DONATE_FORM_ANCHOR = "donate-form";

const copy = {
  en: {
    usTitle: "Giving in Egyptian pounds?",
    usText: "Donate online by card or mobile wallet on our Egypt site.",
    usTextCard: "Donate online by card on our Egypt site.",
    usLink: "Donate in EGP",
  },
  ar: {
    usTitle: "تتبرع بالجنيه المصري؟",
    usText:
      "تبرّع إلكترونياً بالبطاقة أو بالمحفظة الإلكترونية من موقعنا في مصر.",
    usTextCard: "تبرّع إلكترونياً بالبطاقة من موقعنا في مصر.",
    usLink: "تبرّع بالجنيه",
  },
};

/** The Egypt site's donate form, on this host (eg. in production). */
function egyptFormHref(locale: Locale): string {
  const path = `/${locale}/donate`;
  const hash = `#${DONATE_FORM_ANCHOR}`;
  if (isProductionHost(window.location.hostname)) {
    return `${regionOrigin("eg")}${path}${hash}`;
  }
  return `${path}?${REGION_QUERY_PARAM}=eg${hash}`;
}

function EgyptFormLink({
  locale,
  wallet,
}: {
  locale: Locale;
  wallet: boolean;
}) {
  const t = copy[locale];
  const Arrow = locale === "ar" ? ArrowLeft : ArrowRight;
  return (
    <div className="mb-6 flex flex-col gap-4 rounded-2xl border border-[#EDE4EF] bg-[#FBF8F4] p-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h3 className="mb-1 font-sans text-base font-semibold text-gray-900">
          {t.usTitle}
        </h3>
        <p className="text-gray-700">{wallet ? t.usText : t.usTextCard}</p>
      </div>
      <a href={egyptFormHref(locale)} className="outline-button shrink-0 gap-2">
        {t.usLink}
        <Arrow className="h-4 w-4" aria-hidden="true" />
      </a>
    </div>
  );
}

/**
 * Online giving inside the Egypt block (YKPAY plan item 10): the form on the
 * Egypt site, a link to it on the US site. The page is pre-rendered, so the
 * open or closed state is read in the browser. Until it is known, and
 * whenever donations are closed, this renders an empty block of no height,
 * so the page looks exactly as it did before online donations. When open,
 * the block grows smoothly instead of jumping (instantly with reduced motion).
 */
export default function OnlineGiving({
  locale,
  region,
}: {
  locale: Locale;
  region: Region;
}) {
  const status = useDonationsStatus();
  const open = status?.open === true;
  const monthly = status?.monthly === true;
  const wallet = status?.wallet === true;
  return (
    <div
      id={region === "eg" ? DONATE_FORM_ANCHOR : undefined}
      className="grid scroll-mt-28 transition-[grid-template-rows] duration-500 ease-out motion-reduce:transition-none"
      style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
    >
      <div className="min-h-0 overflow-hidden">
        {open &&
          (region === "eg" ? (
            <div className="mb-6">
              <DonateForm locale={locale} monthly={monthly} wallet={wallet} />
              <OtherWaysHeading locale={locale} />
            </div>
          ) : (
            <EgyptFormLink locale={locale} wallet={wallet} />
          ))}
      </div>
    </div>
  );
}
