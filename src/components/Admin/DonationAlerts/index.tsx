"use client";
import React, { useState } from "react";
import { useMutation, usePaginatedQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  ALERT_KIND_LABELS,
  EMAIL_KIND_LABELS,
  FinanceOnly,
  MODE_LABELS,
  ModeBanner,
  Personal,
  when,
} from "../Donations/shared";

/** Longest note, as the server allows (convex/lib/adminExport.ts). */
const MAX_NOTE = 1000;

const NOTE_ERRORS: Record<string, string> = {
  NOTE_REQUIRED: "Write a note saying what you did.",
  NOTE_TOO_LONG: `Keep the note under ${MAX_NOTE} characters.`,
  ALREADY_RESOLVED: "Someone already marked this alert handled.",
  NOT_FOUND: "This alert no longer exists.",
};

/**
 * A charge taken after the donor asked to stop, or on an old gift after its
 * replacement was paid (R5): recorded as a payment, and offered to staff as
 * a refund of that donation (refunds: YKPAY-22).
 */
const CHARGE_AFTER_STOP_OFFER =
  "Refund offered: this charge came after the gift was stopped or replaced. Refund this donation in full.";

/**
 * /admin/donation-alerts (YKPAY plan item 17): staff alerts (unmatched
 * payments, wrong amounts, overdue stops, refund problems…), open or
 * handled, each marked handled with a note; and the emails the sender gave
 * up on. Finance users only; the server checks the role.
 */
export default function DonationAlertsAdmin() {
  return (
    <FinanceOnly what="Donation alerts">
      <AlertsPage />
    </FinanceOnly>
  );
}

function AlertsPage() {
  const [state, setState] = useState<"open" | "resolved">("open");
  return (
    <div className="flex flex-col gap-6">
      <ModeBanner />
      <h2 className="text-xl font-semibold">Donation alerts</h2>
      <div className="flex gap-2" role="tablist">
        <Button
          role="tab"
          aria-selected={state === "open"}
          variant={state === "open" ? "default" : "outline"}
          onClick={() => setState("open")}
        >
          Open
        </Button>
        <Button
          role="tab"
          aria-selected={state === "resolved"}
          variant={state === "resolved" ? "default" : "outline"}
          onClick={() => setState("resolved")}
        >
          Handled
        </Button>
      </div>
      <AlertTable key={state} state={state} />
      <h2 className="text-xl font-semibold">Failed emails</h2>
      <FailedEmails />
    </div>
  );
}

function AlertTable({ state }: { state: "open" | "resolved" }) {
  const { results, status, loadMore } = usePaginatedQuery(
    api.finance.alerts.listAlerts,
    { state },
    { initialNumItems: 25 },
  );
  const [resolving, setResolving] = useState<Id<"staffAlerts"> | null>(null);
  return (
    <>
      <div className="rounded border bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Raised</TableHead>
              <TableHead>What</TableHead>
              <TableHead>Donation</TableHead>
              <TableHead>Paymob IDs</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead>{state === "open" ? "" : "Handled"}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((alert) => (
              <TableRow key={alert._id}>
                <TableCell>{when(alert.createdAt)}</TableCell>
                <TableCell>
                  {ALERT_KIND_LABELS[alert.kind]}
                  {alert.detail ? (
                    <span className="block text-xs text-gray-500">
                      {alert.detail}
                    </span>
                  ) : null}
                  {alert.kind === "charge_after_stop" ? (
                    <span className="block text-xs font-medium text-amber-800">
                      {CHARGE_AFTER_STOP_OFFER}
                    </span>
                  ) : null}
                  {alert.kind === "email_failed" && alert.state === "open" ? (
                    <span className="block text-xs font-medium text-amber-800">
                      Send it again from Failed emails below.
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {alert.reference ?? "—"}
                </TableCell>
                <TableCell className="text-xs">
                  {alert.paymobTransactionId
                    ? `Transaction ${alert.paymobTransactionId}`
                    : null}
                  {alert.paymobSubscriptionId ? (
                    <span className="block">
                      Subscription {alert.paymobSubscriptionId}
                    </span>
                  ) : null}
                  {!alert.paymobTransactionId && !alert.paymobSubscriptionId
                    ? "—"
                    : null}
                </TableCell>
                <TableCell>{MODE_LABELS[alert.mode]}</TableCell>
                <TableCell>
                  {alert.state === "open" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setResolving(alert._id)}
                    >
                      Mark handled
                    </Button>
                  ) : (
                    <span className="text-sm">
                      {when(alert.resolvedAt)}
                      {alert.resolvedNote ? (
                        <span className="block text-xs text-gray-600">
                          <Personal>{alert.resolvedNote}</Personal>
                        </span>
                      ) : null}
                    </span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {results.length === 0 && status !== "LoadingFirstPage" ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center text-gray-500">
                  {state === "open" ? "No open alerts." : "No handled alerts."}
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <LoadMore status={status} loadMore={loadMore} />
      <ResolveDialog alertId={resolving} onClose={() => setResolving(null)} />
    </>
  );
}

function ResolveDialog({
  alertId,
  onClose,
}: {
  alertId: Id<"staffAlerts"> | null;
  onClose: () => void;
}) {
  const resolveAlert = useMutation(api.finance.alerts.resolveAlert);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const close = () => {
    setNote("");
    onClose();
  };
  const onSave = async () => {
    if (!alertId) return;
    if (!note.trim()) {
      toast.error(NOTE_ERRORS.NOTE_REQUIRED);
      return;
    }
    setSaving(true);
    try {
      await resolveAlert({ alertId, note });
      toast.success("Alert marked handled.");
      close();
    } catch (error) {
      const code = (error as { data?: { code?: string } }).data?.code;
      toast.error(
        (code && NOTE_ERRORS[code]) ?? "Couldn't save. Try again in a moment.",
      );
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      open={alertId !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark alert handled</DialogTitle>
          <DialogDescription>
            Say what you checked or did. The note stays with the alert, and the
            audit log records who handled it.
          </DialogDescription>
        </DialogHeader>
        <textarea
          className="min-h-28 w-full rounded border px-2 py-1 text-sm"
          maxLength={MAX_NOTE}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          aria-label="Note"
        />
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={onSave} disabled={saving}>
            {saving ? "Saving…" : "Mark handled"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const RESEND_ERRORS: Record<string, string> = {
  NOT_FAILED: "This email is already being sent again.",
  NOT_FOUND: "This email no longer exists.",
  EMAIL_OFF: "Email isn't set up on this site yet, so it can't be sent.",
};

function FailedEmails() {
  const { results, status, loadMore } = usePaginatedQuery(
    api.finance.alerts.listFailedEmails,
    {},
    { initialNumItems: 25 },
  );
  const resendFailedEmail = useMutation(api.finance.alerts.resendFailedEmail);
  const [sending, setSending] = useState<Id<"emailOutbox"> | null>(null);
  const onResend = async (outboxId: Id<"emailOutbox">) => {
    setSending(outboxId);
    try {
      await resendFailedEmail({ outboxId });
      toast.success("Email queued. It shows here again if it fails.");
    } catch (error) {
      const code = (error as { data?: { code?: string } }).data?.code;
      toast.error(
        (code && RESEND_ERRORS[code]) ??
          "Couldn't send it again. Try again in a moment.",
      );
    } finally {
      setSending(null);
    }
  };
  return (
    <>
      <p className="text-sm text-gray-500">
        Emails the sender gave up on. The address and text aren&apos;t shown
        here. Fix the cause first (see the last error), then send it again.
      </p>
      <div className="rounded border bg-white">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Queued</TableHead>
              <TableHead>Email</TableHead>
              <TableHead>To</TableHead>
              <TableHead>Donation</TableHead>
              <TableHead>Tries</TableHead>
              <TableHead>Last error</TableHead>
              <TableHead>Mode</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {results.map((email) => (
              <TableRow key={email._id}>
                <TableCell>{when(email.createdAt)}</TableCell>
                <TableCell>{EMAIL_KIND_LABELS[email.kind]}</TableCell>
                <TableCell>
                  {email.to === "donor" ? "Donor" : "Staff"}
                </TableCell>
                <TableCell className="font-mono text-xs">
                  {email.reference ?? "—"}
                </TableCell>
                <TableCell>{email.attempts}</TableCell>
                <TableCell className="text-xs">
                  {email.lastError ?? "—"}
                </TableCell>
                <TableCell>{MODE_LABELS[email.mode]}</TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={sending !== null}
                    onClick={() => onResend(email._id)}
                  >
                    {sending === email._id ? "Sending…" : "Send again"}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {results.length === 0 && status !== "LoadingFirstPage" ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center text-gray-500">
                  No failed emails.
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      </div>
      <LoadMore status={status} loadMore={loadMore} />
    </>
  );
}

function LoadMore({
  status,
  loadMore,
}: {
  status: string;
  loadMore: (count: number) => void;
}) {
  if (status === "CanLoadMore") {
    return (
      <div className="flex justify-center">
        <Button variant="outline" onClick={() => loadMore(25)}>
          Load more
        </Button>
      </div>
    );
  }
  if (status === "LoadingFirstPage" || status === "LoadingMore") {
    return <p className="text-center text-sm text-gray-500">Loading…</p>;
  }
  return null;
}
