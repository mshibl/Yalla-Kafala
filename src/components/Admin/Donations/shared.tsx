"use client";
import React from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { formatPounds } from "../../../../convex/lib/money";
import { useIsFinance } from "../useIsFinance";

/**
 * Pieces shared by the finance admin's donation pages (YKPAY plan item 17):
 * the test-mode banner, the finance-only gate, filters, dates and money.
 * The admin is English only, like the rest of /admin. Names, emails and
 * phones are wrapped in `data-bug-mask` (docs/bug-reporter.md).
 */

export const DONATION_STATE_LABELS: Record<string, string> = {
  pending: "Pending",
  paid: "Paid",
  failed: "Failed",
  expired: "Expired",
  partly_refunded: "Partly refunded",
  refunded: "Refunded",
  voided: "Voided",
};

export const GIFT_STATE_LABELS: Record<string, string> = {
  pending: "Pending",
  active: "Active",
  payment_failed: "Payment failed",
  stopping: "Stopping",
  ended: "Ended",
};

export const KIND_LABELS: Record<string, string> = {
  one_time: "One-time",
  monthly_first: "Monthly, first",
  monthly_renewal: "Monthly, renewal",
};

export const METHOD_LABELS: Record<string, string> = {
  card: "Card",
  wallet: "Wallet",
};

export const MODE_LABELS: Record<string, string> = {
  live: "Live",
  test: "Test",
  fake: "Fake",
};

export const ALERT_KIND_LABELS: Record<string, string> = {
  unmatched_payment: "Unmatched payment",
  amount_mismatch: "Wrong amount or currency",
  mode_mismatch: "Test and live mixed",
  paid_twice: "Paid twice",
  charge_after_stop: "Charge after a stop",
  subscription_for_stopped_gift: "Subscription for a stopped gift",
  unknown_subscription: "Unknown subscription",
  stop_overdue: "Stop not confirmed",
  read_back_failed: "Paymob read-back failed",
  refund_problem: "Refund problem",
  mismatch: "Paymob and our records differ",
  email_failed: "Donor email not sent",
  other: "Other",
};

export const EMAIL_KIND_LABELS: Record<string, string> = {
  receipt: "Receipt",
  monthly_started: "Monthly started",
  renewal_receipt: "Renewal receipt",
  renewal_failed: "Renewal failed",
  stopped: "Stopped",
  refund: "Refund",
  manage_link: "Manage link",
  staff_alert: "Staff alert",
};

/** Piastres as pounds, for the screen only. */
export function money(piastres: bigint): string {
  return formatPounds(piastres, "en");
}

/**
 * Donation dates are Cairo dates for everyone, wherever the browser is, so
 * two finance users see the same day and the same totals.
 */
const TIME_ZONE = "Africa/Cairo";
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** A time as a short Cairo date and time, or a dash. */
export function when(ms: number | undefined): string {
  if (ms === undefined) return "—";
  return new Date(ms).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: TIME_ZONE,
  });
}

/** The Cairo date at this time, as a date input's value ("YYYY-MM-DD"). */
export function dateValue(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** A date value moved by whole calendar days. */
function shiftDay(value: string, days: number): string {
  const utc = Date.parse(`${value}T00:00:00Z`) + days * DAY_MS;
  return new Date(utc).toISOString().slice(0, 10);
}

/**
 * A date input's value as the first moment of that Cairo day. Cairo is 3
 * hours ahead of UTC in summer and 2 in winter, so it is the earlier of the
 * two that already falls on that date.
 */
export function dayStart(value: string): number | undefined {
  const utcMidnight = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(utcMidnight)) return undefined;
  const summer = utcMidnight - 3 * HOUR_MS;
  return dateValue(new Date(summer)) === value
    ? summer
    : utcMidnight - 2 * HOUR_MS;
}

/** A date input's value as the start of the next Cairo day (exclusive). */
export function dayEnd(value: string): number | undefined {
  if (dayStart(value) === undefined) return undefined;
  return dayStart(shiftDay(value, 1));
}

/** The default range: the last 30 days, today included. */
export function defaultRange(): { from: string; to: string } {
  const today = dateValue(new Date());
  return { from: shiftDay(today, -29), to: today };
}

type ExportPage = {
  csv: string;
  rows: number;
  isDone: boolean;
  continueCursor: string;
};

/**
 * Runs an export (convex/finance/exports.ts) page by page until there are no
 * more rows. A failure part-way throws, so half a file is never saved.
 */
export async function collectExport(
  getPage: (cursor: string | null) => Promise<ExportPage>,
): Promise<{ csv: string; rows: number }> {
  const parts: string[] = [];
  let rows = 0;
  let cursor: string | null = null;
  for (;;) {
    const page: ExportPage = await getPage(cursor);
    parts.push(page.csv);
    rows += page.rows;
    if (page.isDone) return { csv: parts.join(""), rows };
    cursor = page.continueCursor;
  }
}

/** Saves CSV text as a file (with a BOM, so Excel reads Arabic names). */
export function downloadCsv(csv: string, name: string): void {
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

const ERROR_TEXT: Record<string, string> = {
  BAD_RANGE: "Pick a from date before the to date.",
  RANGE_TOO_LONG: "Pick a range of at most a year.",
  // Refunds (convex/finance/refunds.ts, convex/lib/refundRules.ts).
  REASON_REQUIRED: "Write why you are refunding.",
  REASON_TOO_LONG: "Keep the reason under 500 characters.",
  AMOUNT_NOT_POSITIVE: "Type an amount above zero.",
  AMOUNT_NOT_CONFIRMED: "The two amounts differ. Type the same amount twice.",
  AMOUNT_TOO_LARGE:
    "That is more than is left to refund (another refund may be in progress).",
  NOT_REFUNDABLE: "Only a paid donation can be refunded.",
  NO_TRANSACTION: "This donation has no Paymob payment to refund.",
  WRONG_MODE:
    "This donation was made in another Paymob mode than this backend uses.",
  UNAVAILABLE: "Donations are unavailable on this backend.",
  NOT_FOUND: "This donation no longer exists.",
};

/** What a refund's state means, for the refund list. */
export const REFUND_STATE_LABELS: Record<string, string> = {
  claimed: "Sending to Paymob",
  uncertain: "Checking with Paymob",
  succeeded: "Refunded",
  failed: "Failed",
};

export const REFUND_SOURCE_LABELS: Record<string, string> = {
  admin: "From this admin",
  paymob_dashboard: "From Paymob's dashboard",
};

/** A ConvexError's code as a sentence, or a general message. */
export function errorText(error: unknown): string {
  const code = (error as { data?: { code?: string } }).data?.code;
  return (
    (code && ERROR_TEXT[code]) ?? "Something went wrong. Try again in a moment."
  );
}

/** A labelled select with an "All" option. */
export function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Record<string, string>;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <select
        className="rounded border bg-white px-2 py-1"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">All</option>
        {Object.entries(options).map(([key, title]) => (
          <option key={key} value={key}>
            {title}
          </option>
        ))}
      </select>
    </label>
  );
}

/** A labelled date input. */
export function DateInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <input
        type="date"
        className="rounded border bg-white px-2 py-1"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  );
}

/** A donor's name, email or phone: always masked in bug reports. */
export function Personal({ children }: { children: React.ReactNode }) {
  return (
    <span data-bug-mask dir="auto">
      {children}
    </span>
  );
}

/**
 * The banner on every donation admin page when this backend isn't taking
 * real money: Paymob's test system, the fake, or donations unavailable.
 */
export function ModeBanner() {
  const status = useQuery(api.finance.donations.adminStatus);
  if (status === undefined) return null;
  if (status.mode === "live") return null;
  const text =
    status.mode === "test"
      ? "Test mode: payments here go to Paymob's test system. No real money moves."
      : status.mode === "fake"
        ? "Fake mode: payments here are simulated on this backend. No real money moves."
        : "Donations are unavailable on this backend (no valid payment mode is set).";
  return (
    <div
      role="status"
      className="rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900"
    >
      {text}{" "}
      <span className="font-normal">
        Totals and exports count {MODE_LABELS[status.countedMode]} rows only.
      </span>
    </div>
  );
}

/** Shows children only to finance users; the server checks again. */
export function FinanceOnly({
  what,
  children,
}: {
  what: string;
  children: React.ReactNode;
}) {
  const isFinance = useIsFinance();
  if (isFinance === undefined) return <p className="p-6">Loading…</p>;
  if (!isFinance) {
    return <p className="p-6">{what} are for finance users only.</p>;
  }
  return <>{children}</>;
}

/** A small titled block in a detail view. */
export function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-gray-800">{title}</h3>
      {children}
    </section>
  );
}

/** One label and value row in a detail view. */
export function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-2 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className="break-words">{children ?? "—"}</dd>
    </div>
  );
}

/** An audit history list. */
export function AuditList({
  entries,
}: {
  entries: {
    _id: string;
    action: string;
    fromState?: string;
    toState?: string;
    actor: string;
    detail?: string;
    time: number;
  }[];
}) {
  if (entries.length === 0) {
    return <p className="text-sm text-gray-500">No history yet.</p>;
  }
  return (
    <ol className="flex flex-col gap-1 text-sm">
      {entries.map((entry) => (
        <li key={entry._id} className="border-b pb-1">
          <span className="text-gray-500">{when(entry.time)}</span> ·{" "}
          <span className="font-medium">{entry.action}</span>
          {entry.fromState || entry.toState
            ? ` (${entry.fromState ?? "—"} → ${entry.toState ?? "—"})`
            : ""}{" "}
          · by {entry.actor}
          {entry.detail ? (
            <span className="block text-gray-600">{entry.detail}</span>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** An alert list inside a detail view. */
export function AlertList({
  alerts,
}: {
  alerts: {
    _id: string;
    kind: string;
    state: string;
    detail?: string;
    createdAt: number;
    resolvedNote?: string;
  }[];
}) {
  if (alerts.length === 0) {
    return <p className="text-sm text-gray-500">No alerts.</p>;
  }
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {alerts.map((alert) => (
        <li key={alert._id} className="border-b pb-1">
          {when(alert.createdAt)} · {ALERT_KIND_LABELS[alert.kind]} ·{" "}
          {alert.state === "open" ? "Open" : "Handled"}
          {alert.detail ? ` · ${alert.detail}` : ""}
          {alert.resolvedNote ? (
            <span className="block text-gray-600">
              Note: <Personal>{alert.resolvedNote}</Personal>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
