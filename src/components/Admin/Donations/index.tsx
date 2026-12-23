"use client";
import React, { useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type {
  DonationKind,
  DonationMethod,
  DonationState,
} from "../../../../convex/lib/donationRules";
import type { PaymobMode } from "../../../../convex/donations/settings";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  AlertList,
  AuditList,
  collectExport,
  DateInput,
  dayEnd,
  dayStart,
  defaultRange,
  DONATION_STATE_LABELS,
  downloadCsv,
  EMAIL_KIND_LABELS,
  errorText,
  Field,
  FilterSelect,
  FinanceOnly,
  KIND_LABELS,
  METHOD_LABELS,
  MODE_LABELS,
  ModeBanner,
  money,
  Personal,
  REFUND_SOURCE_LABELS,
  REFUND_STATE_LABELS,
  Section,
  when,
} from "./shared";
import { RefundForm, StopGiftButton } from "./RefundForm";

/**
 * /admin/donations (YKPAY plan item 17): every payment attempt, paged and
 * filtered by date, state, kind, method and mode, searched by email or
 * reference, with totals, a CSV export and a detail view with history.
 * Finance users only; every query and the export check the role on the
 * server.
 */
export default function DonationsAdmin() {
  return (
    <FinanceOnly what="Donations">
      <DonationsPage />
    </FinanceOnly>
  );
}

/** convex/lib/adminExport.ts MAX_EXPORT_RANGE_MS: 366 days. */
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

function DonationsPage() {
  const initial = defaultRange();
  const [fromDay, setFromDay] = useState(initial.from);
  const [toDay, setToDay] = useState(initial.to);
  const [state, setState] = useState("");
  const [kind, setKind] = useState("");
  const [method, setMethod] = useState("");
  const [mode, setMode] = useState("");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<Id<"donations"> | null>(null);
  const [exporting, setExporting] = useState(false);

  const from = dayStart(fromDay);
  const to = dayEnd(toDay);
  const filters = {
    from,
    to,
    state: (state || undefined) as DonationState | undefined,
    kind: (kind || undefined) as DonationKind | undefined,
    method: (method || undefined) as DonationMethod | undefined,
  };
  const { results, status, loadMore } = usePaginatedQuery(
    api.finance.donations.listDonations,
    {
      ...filters,
      mode: (mode || undefined) as PaymobMode | undefined,
      search: search || undefined,
    },
    { initialNumItems: 25 },
  );
  // The server refuses a range over a year (MAX_EXPORT_RANGE_MS), so the
  // totals aren't asked for one; the export shows the refusal.
  const rangeOk =
    from !== undefined &&
    to !== undefined &&
    from < to &&
    to - from <= MAX_RANGE_MS;
  const totals = useQuery(
    api.finance.donations.donationTotals,
    rangeOk ? { from, to } : "skip",
  );
  const exportDonations = useMutation(api.finance.exports.exportDonations);

  const onExport = async () => {
    if (!rangeOk) {
      toast.error("Pick a from and a to date to export.");
      return;
    }
    setExporting(true);
    try {
      const result = await collectExport((cursor) =>
        exportDonations({ ...filters, from, to, cursor }),
      );
      downloadCsv(result.csv, `donations-${fromDay}-to-${toDay}.csv`);
      toast.success(`Exported ${result.rows} rows.`);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <ModeBanner />
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="text-xl font-semibold">Donations</h2>
        <Button onClick={onExport} disabled={exporting}>
          {exporting ? "Exporting…" : "Export CSV"}
        </Button>
      </div>

      <form
        className="flex flex-wrap items-end gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(searchText.trim());
        }}
      >
        <DateInput label="From" value={fromDay} onChange={setFromDay} />
        <DateInput label="To" value={toDay} onChange={setToDay} />
        <FilterSelect
          label="State"
          value={state}
          onChange={setState}
          options={DONATION_STATE_LABELS}
        />
        <FilterSelect
          label="Kind"
          value={kind}
          onChange={setKind}
          options={KIND_LABELS}
        />
        <FilterSelect
          label="Method"
          value={method}
          onChange={setMethod}
          options={METHOD_LABELS}
        />
        <FilterSelect
          label="Mode"
          value={mode}
          onChange={setMode}
          options={MODE_LABELS}
        />
        <label className="flex flex-col gap-1 text-sm">
          Email or reference
          <input
            type="search"
            className="w-64 rounded border bg-white px-2 py-1"
            value={searchText}
            onChange={(event) => setSearchText(event.target.value)}
          />
        </label>
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      <p className="text-xs text-gray-500">
        A reference finds that donation whatever the other filters say. An email
        must match in full. The export uses the dates, state, kind and method
        above. The totals go by the day a donation was paid, the list and the
        export by the day it was created. Voided payments aren&apos;t in the
        totals: the money never arrived.
      </p>

      {totals ? (
        <div className="flex flex-wrap gap-6 rounded border bg-white p-4 text-sm">
          <span>
            Received ({MODE_LABELS[totals.mode]}, {totals.count} payments):{" "}
            <strong>{money(totals.receivedPiastres)}</strong>
          </span>
          <span>
            Returned: <strong>{money(totals.refundedPiastres)}</strong>
          </span>
          {totals.truncated ? (
            <span className="text-amber-700">
              Too many rows: pick a shorter range for exact totals.
            </span>
          ) : null}
        </div>
      ) : null}

      <div className="rounded border bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Created</TableHead>
              <TableHead>Reference</TableHead>
              <TableHead>Donor</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Kind</TableHead>
              <TableHead>Method</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Mode</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((row) => (
              <TableRow
                key={row._id}
                className="cursor-pointer"
                onClick={() => setOpenId(row._id)}
              >
                <TableCell>{when(row.createdAt)}</TableCell>
                <TableCell className="font-mono text-xs">
                  <button
                    type="button"
                    className="underline"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenId(row._id);
                    }}
                  >
                    {row.reference}
                  </button>
                </TableCell>
                <TableCell>
                  <Personal>{row.donorName}</Personal>
                  <span className="block text-xs text-gray-500">
                    <Personal>{row.donorEmail}</Personal>
                  </span>
                </TableCell>
                <TableCell>{money(row.amountPiastres)}</TableCell>
                <TableCell>{KIND_LABELS[row.kind]}</TableCell>
                <TableCell>
                  {row.method ? METHOD_LABELS[row.method] : "—"}
                </TableCell>
                <TableCell>
                  {DONATION_STATE_LABELS[row.state]}
                  {row.flag ? (
                    <span className="ms-1 text-xs text-red-700">flagged</span>
                  ) : null}
                </TableCell>
                <TableCell>{MODE_LABELS[row.mode]}</TableCell>
              </TableRow>
            ))}
            {results.length === 0 &&
            (status === "Exhausted" || status === "CanLoadMore") ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-gray-500">
                  {status === "Exhausted"
                    ? "No donations match."
                    : "None in the rows checked so far. Load more to keep looking."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <div className="flex justify-center">
        {status === "CanLoadMore" ? (
          <Button variant="outline" onClick={() => loadMore(25)}>
            Load more
          </Button>
        ) : status === "LoadingFirstPage" || status === "LoadingMore" ? (
          <p className="text-sm text-gray-500">Loading…</p>
        ) : null}
      </div>

      <Sheet
        open={openId !== null}
        onOpenChange={(open) => {
          if (!open) setOpenId(null);
        }}
      >
        <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Donation</SheetTitle>
            <SheetDescription>Details and history.</SheetDescription>
          </SheetHeader>
          {openId ? <DonationDetail donationId={openId} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function DonationDetail({ donationId }: { donationId: Id<"donations"> }) {
  const detail = useQuery(api.finance.donations.donationDetail, {
    donationId,
  });
  if (detail === undefined) return <p className="p-4">Loading…</p>;
  if (detail === null) return <p className="p-4">Donation not found.</p>;
  const { donation, monthlyGift } = detail;
  return (
    <div className="flex flex-col gap-6 p-4">
      <dl className="flex flex-col gap-1">
        <Field label="Reference">
          <span className="font-mono text-xs">{donation.reference}</span>
        </Field>
        <Field label="Amount">{money(donation.amountPiastres)}</Field>
        <Field label="Returned">{money(donation.refundedPiastres)}</Field>
        <Field label="State">{DONATION_STATE_LABELS[donation.state]}</Field>
        <Field label="Flag">{donation.flag}</Field>
        <Field label="Kind">{KIND_LABELS[donation.kind]}</Field>
        <Field label="Method">
          {donation.method ? METHOD_LABELS[donation.method] : undefined}
        </Field>
        <Field label="Mode">{MODE_LABELS[donation.mode]}</Field>
        <Field label="Name">
          <Personal>{donation.donorName}</Personal>
        </Field>
        <Field label="Email">
          <Personal>{donation.donorEmail}</Personal>
        </Field>
        <Field label="Phone">
          <Personal>{donation.donorPhone}</Personal>
        </Field>
        <Field label="Language">
          {donation.language === "ar" ? "Arabic" : "English"}
        </Field>
        <Field label="Created">{when(donation.createdAt)}</Field>
        <Field label="Consent">{when(donation.consentAt)}</Field>
        <Field label="Paid">{when(donation.paidAt)}</Field>
        <Field label="Failed">{when(donation.failedAt)}</Field>
        <Field label="Expired">{when(donation.expiredAt)}</Field>
        <Field label="Refunded">{when(donation.refundedAt)}</Field>
        <Field label="Voided">{when(donation.voidedAt)}</Field>
        <Field label="Paymob order">{donation.paymobOrderId}</Field>
        <Field label="Paymob transaction">{donation.paymobTransactionId}</Field>
        <Field label="Started by staff">{donation.startedBy}</Field>
        {monthlyGift ? (
          <Field label="Monthly gift">
            {money(monthlyGift.amountPiastres)} a month · {monthlyGift.state}
          </Field>
        ) : null}
      </dl>
      {monthlyGift ? (
        <StopGiftButton
          monthlyGiftId={monthlyGift._id}
          state={monthlyGift.state}
        />
      ) : null}

      <Section title="History">
        <AuditList entries={detail.audit} />
      </Section>

      <Section title="Refund">
        <RefundForm
          donationId={donation._id}
          leftPiastres={detail.refundable.leftPiastres}
          block={detail.refundable.block}
          gift={monthlyGift}
        />
      </Section>

      <Section title="Refunds">
        {detail.refunds.length === 0 ? (
          <p className="text-sm text-gray-500">No refunds.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {detail.refunds.map((refund) => (
              <li key={refund._id} className="border-b pb-1">
                {when(refund.createdAt)} · {money(refund.amountPiastres)} ·{" "}
                {REFUND_STATE_LABELS[refund.state]} ·{" "}
                {REFUND_SOURCE_LABELS[refund.source]}
                {refund.reason ? ` · ${refund.reason}` : ""}
                {refund.error ? ` · ${refund.error}` : ""}
                {refund.requestedBy ? ` · by ${refund.requestedBy}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Alerts">
        <AlertList alerts={detail.alerts} />
      </Section>

      <Section title="Emails">
        {detail.emails.length === 0 ? (
          <p className="text-sm text-gray-500">No emails.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {detail.emails.map((email) => (
              <li key={email._id} className="border-b pb-1">
                {when(email.createdAt)} · {EMAIL_KIND_LABELS[email.kind]} ·{" "}
                <Personal>{email.to}</Personal> · {email.state} ·{" "}
                {email.attempts} tries
                {email.lastError ? ` · ${email.lastError}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Paymob callbacks">
        {detail.events.length === 0 ? (
          <p className="text-sm text-gray-500">No callbacks.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {detail.events.map((event) => (
              <li key={event._id} className="border-b pb-1">
                {when(event.receivedAt)} · {event.kind} · {event.status}
                {event.trigger ? ` · ${event.trigger}` : ""}
                {event.detail ? ` · ${event.detail}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
