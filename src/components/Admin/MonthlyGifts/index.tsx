"use client";
import React, { useState } from "react";
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { MonthlyGiftState } from "../../../../convex/lib/monthlyGiftRules";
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
  errorText,
  Field,
  FilterSelect,
  FinanceOnly,
  GIFT_STATE_LABELS,
  KIND_LABELS,
  MODE_LABELS,
  ModeBanner,
  money,
  Personal,
  Section,
  when,
} from "../Donations/shared";
import { StopGiftButton } from "../Donations/RefundForm";

/**
 * /admin/monthly-gifts (YKPAY plan item 17): every monthly gift, paged and
 * filtered by date, state and mode, searched by email or by the reference
 * of any of its payments, with a CSV export and a detail view with its
 * payments and history. Monthly gifts are by card only, so there is no
 * kind or method filter. Finance users only; the server checks the role.
 */
export default function MonthlyGiftsAdmin() {
  return (
    <FinanceOnly what="Monthly gifts">
      <MonthlyGiftsPage />
    </FinanceOnly>
  );
}

function MonthlyGiftsPage() {
  const initial = defaultRange();
  const [fromDay, setFromDay] = useState(initial.from);
  const [toDay, setToDay] = useState(initial.to);
  const [state, setState] = useState("");
  const [mode, setMode] = useState("");
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<Id<"monthlyGifts"> | null>(null);
  const [exporting, setExporting] = useState(false);

  const from = dayStart(fromDay);
  const to = dayEnd(toDay);
  const giftState = (state || undefined) as MonthlyGiftState | undefined;
  const { results, status, loadMore } = usePaginatedQuery(
    api.finance.monthlyGifts.listMonthlyGifts,
    {
      from,
      to,
      state: giftState,
      mode: (mode || undefined) as PaymobMode | undefined,
      search: search || undefined,
    },
    { initialNumItems: 25 },
  );
  const exportGifts = useMutation(api.finance.exports.exportMonthlyGifts);

  const onExport = async () => {
    if (from === undefined || to === undefined) {
      toast.error("Pick a from and a to date to export.");
      return;
    }
    setExporting(true);
    try {
      const result = await collectExport((cursor) =>
        exportGifts({ from, to, state: giftState, cursor }),
      );
      downloadCsv(result.csv, `monthly-gifts-${fromDay}-to-${toDay}.csv`);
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
        <h2 className="text-xl font-semibold">Monthly gifts</h2>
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
        <DateInput label="Started from" value={fromDay} onChange={setFromDay} />
        <DateInput label="To" value={toDay} onChange={setToDay} />
        <FilterSelect
          label="State"
          value={state}
          onChange={setState}
          options={GIFT_STATE_LABELS}
        />
        <FilterSelect
          label="Mode"
          value={mode}
          onChange={setMode}
          options={MODE_LABELS}
        />
        <label className="flex flex-col gap-1 text-sm">
          Email or payment reference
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
        Monthly gifts are by card only. A reference finds its gift whatever the
        other filters say. The export uses the dates and state above.
      </p>

      <div className="rounded border bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Started</TableHead>
              <TableHead>Donor</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Next charge</TableHead>
              <TableHead>Card</TableHead>
              <TableHead>Mode</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((gift) => (
              <TableRow
                key={gift._id}
                className="cursor-pointer"
                onClick={() => setOpenId(gift._id)}
              >
                <TableCell>
                  <button
                    type="button"
                    className="underline"
                    onClick={(event) => {
                      event.stopPropagation();
                      setOpenId(gift._id);
                    }}
                  >
                    {when(gift.createdAt)}
                  </button>
                </TableCell>
                <TableCell>
                  <Personal>{gift.donorName}</Personal>
                  <span className="block text-xs text-gray-500">
                    <Personal>{gift.donorEmail}</Personal>
                  </span>
                </TableCell>
                <TableCell>{money(gift.amountPiastres)}</TableCell>
                <TableCell>{GIFT_STATE_LABELS[gift.state]}</TableCell>
                <TableCell>{when(gift.nextChargeAt)}</TableCell>
                <TableCell>
                  {gift.cardLastFour ? `•••• ${gift.cardLastFour}` : "—"}
                </TableCell>
                <TableCell>{MODE_LABELS[gift.mode]}</TableCell>
              </TableRow>
            ))}
            {results.length === 0 &&
            (status === "Exhausted" || status === "CanLoadMore") ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center text-gray-500">
                  {status === "Exhausted"
                    ? "No monthly gifts match."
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
            <SheetTitle>Monthly gift</SheetTitle>
            <SheetDescription>Details, payments and history.</SheetDescription>
          </SheetHeader>
          {openId ? <MonthlyGiftDetail monthlyGiftId={openId} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function MonthlyGiftDetail({
  monthlyGiftId,
}: {
  monthlyGiftId: Id<"monthlyGifts">;
}) {
  const detail = useQuery(api.finance.monthlyGifts.monthlyGiftDetail, {
    monthlyGiftId,
  });
  if (detail === undefined) return <p className="p-4">Loading…</p>;
  if (detail === null) return <p className="p-4">Monthly gift not found.</p>;
  const { gift } = detail;
  return (
    <div className="flex flex-col gap-6 p-4">
      <dl className="flex flex-col gap-1">
        <Field label="Amount">{money(gift.amountPiastres)} a month</Field>
        <Field label="State">{GIFT_STATE_LABELS[gift.state]}</Field>
        <Field label="Mode">{MODE_LABELS[gift.mode]}</Field>
        <Field label="Name">
          <Personal>{gift.donorName}</Personal>
        </Field>
        <Field label="Email">
          <Personal>{gift.donorEmail}</Personal>
        </Field>
        <Field label="Phone">
          <Personal>{gift.donorPhone}</Personal>
        </Field>
        <Field label="Language">
          {gift.language === "ar" ? "Arabic" : "English"}
        </Field>
        <Field label="Card">
          {gift.cardLastFour ? `•••• ${gift.cardLastFour}` : undefined}
        </Field>
        <Field label="Started">{when(gift.createdAt)}</Field>
        <Field label="Next charge">{when(gift.nextChargeAt)}</Field>
        <Field label="Last paid">{when(gift.lastPaidAt)}</Field>
        <Field label="Last failed">{when(gift.lastFailedAt)}</Field>
        <Field label="Stop asked">{when(gift.stopRequestedAt)}</Field>
        <Field label="Stopped by">{gift.stopReason}</Field>
        <Field label="Ended">{when(gift.endedAt)}</Field>
        <Field label="Paymob subscription">{gift.paymobSubscriptionId}</Field>
        <Field label="Replaces gift">{gift.replacesGiftId}</Field>
      </dl>
      <StopGiftButton monthlyGiftId={gift._id} state={gift.state} />

      <Section title="Payments">
        {detail.payments.length === 0 ? (
          <p className="text-sm text-gray-500">No payments yet.</p>
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {detail.payments.map((payment) => (
              <li key={payment._id} className="border-b pb-1">
                {when(payment.createdAt)} ·{" "}
                <span className="font-mono text-xs">{payment.reference}</span> ·{" "}
                {KIND_LABELS[payment.kind]} · {money(payment.amountPiastres)} ·{" "}
                {DONATION_STATE_LABELS[payment.state]}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-gray-500">
          Search a reference on the Donations page for a payment&apos;s full
          history, or to refund it.
        </p>
      </Section>

      <Section title="History">
        <AuditList entries={detail.audit} />
      </Section>

      <Section title="Alerts">
        <AlertList alerts={detail.alerts} />
      </Section>
    </div>
  );
}
