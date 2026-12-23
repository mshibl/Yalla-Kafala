"use client";
import { useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { useIsFinance } from "../useIsFinance";

/**
 * The finance-only email preview (YKPAY plan item 16): every donor template
 * in English and Arabic with made-up data, at phone and desktop width, plus
 * the plain-text version. The server refuses anyone without the finance
 * role, and the live deployment answers "not available".
 */

const KIND_TITLES: Record<string, string> = {
  receipt: "Receipt",
  monthly_started: "Monthly started",
  renewal_receipt: "Renewal receipt",
  renewal_failed: "Renewal failed",
  stopped: "Stopped",
  refund: "Refund",
  manage_link: "Manage link",
};

const WIDTHS = [
  { label: "Phone (375 px)", width: 375 },
  { label: "Desktop (720 px)", width: 720 },
];

export default function EmailPreview() {
  const isFinance = useIsFinance();
  const [mode, setMode] = useState<"live" | "test">("live");
  const [kind, setKind] = useState("receipt");
  const [language, setLanguage] = useState<"en" | "ar">("en");
  const result = useQuery(
    api.email.preview.templates,
    isFinance === true ? { mode } : "skip",
  );

  if (isFinance === undefined) return <p className="p-6">Loading…</p>;
  if (!isFinance) {
    return <p className="p-6">The email preview is for finance users only.</p>;
  }
  if (result === undefined) return <p className="p-6">Loading…</p>;
  if (!result.available) {
    return (
      <p className="p-6">
        The email preview isn&apos;t available on the live deployment. Open it
        on a local or test backend.
      </p>
    );
  }

  const email = result.emails.find(
    (item) => item.kind === kind && item.language === language,
  );

  return (
    <div className="flex flex-col gap-6 p-6">
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex flex-col gap-1 text-sm">
          Template
          <select
            className="rounded border px-2 py-1"
            value={kind}
            onChange={(event) => setKind(event.target.value)}
          >
            {Object.entries(KIND_TITLES).map(([value, title]) => (
              <option key={value} value={value}>
                {title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Language
          <select
            className="rounded border px-2 py-1"
            value={language}
            onChange={(event) =>
              setLanguage(event.target.value === "ar" ? "ar" : "en")
            }
          >
            <option value="en">English</option>
            <option value="ar">Arabic</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          Payment mode
          <select
            className="rounded border px-2 py-1"
            value={mode}
            onChange={(event) =>
              setMode(event.target.value === "test" ? "test" : "live")
            }
          >
            <option value="live">Live</option>
            <option value="test">Test (shows the test note)</option>
          </select>
        </label>
      </div>
      <p className="text-sm text-gray-600">
        Made-up data only. The name contains HTML on purpose: it must show as
        typed, never as formatting.
      </p>
      {email ? (
        <>
          <p className="text-sm">
            <span className="font-semibold">Subject:</span>{" "}
            <span dir="auto">{email.subject}</span>
          </p>
          <div className="flex flex-wrap items-start gap-6">
            {WIDTHS.map(({ label, width }) => (
              <figure key={width} className="flex flex-col gap-2">
                <figcaption className="text-sm font-semibold">
                  {label}
                </figcaption>
                <iframe
                  title={`${KIND_TITLES[kind]} (${language}), ${label}`}
                  srcDoc={email.html}
                  sandbox=""
                  className="h-[900px] rounded border bg-white"
                  style={{ inlineSize: width }}
                />
              </figure>
            ))}
          </div>
          <section className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold">Plain-text version</h2>
            <pre
              dir={language === "ar" ? "rtl" : "ltr"}
              className="max-w-3xl whitespace-pre-wrap rounded border bg-white p-4 text-sm"
            >
              {email.text}
            </pre>
          </section>
        </>
      ) : null}
    </div>
  );
}
