"use client";
import React, { useState } from "react";
import { useMutation } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  piastresToPounds,
  poundsToPiastres,
} from "../../../../convex/lib/money";
import { Button } from "@/components/ui/button";
import { errorText, money } from "./shared";

/** convex/lib/refundRules.ts MAX_REFUND_REASON. */
const MAX_REASON = 500;

/** Gift states a stop can still change (convex/donations/stop.ts). */
const STOPPABLE_GIFT_STATES = new Set(["pending", "active", "payment_failed"]);

/** Why a donation can't be refunded here, as the detail query says. */
const BLOCK_TEXT: Record<string, string> = {
  UNAVAILABLE: "Donations are unavailable on this backend, so it can't refund.",
  WRONG_MODE:
    "This donation was made in another Paymob mode than this backend uses.",
  NOT_REFUNDABLE: "Only a paid or partly refunded donation can be refunded.",
  NO_TRANSACTION: "This donation has no Paymob payment to refund.",
};

/** Typed pounds as piastres, or null for anything that isn't an amount. */
function parsePounds(text: string): bigint | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  try {
    return poundsToPiastres(Number(trimmed));
  } catch {
    return null;
  }
}

/** What a stop asked with a refund did, as a sentence. */
function stopText(stop: { result: string } | undefined): string {
  if (!stop) return "";
  switch (stop.result) {
    case "stopping":
      return " The monthly gift is stopping until Paymob confirms.";
    case "stopped":
      return " The monthly gift is stopped.";
    default:
      return " The monthly gift could not be stopped from here.";
  }
}

/**
 * Refunds part or all of a paid donation (YKPAY plan item 18): an amount
 * typed twice, a reason, and for a monthly payment whether to stop the gift
 * too. The server reserves the amount before calling Paymob, so two staff
 * refunding at once can't exceed the payment.
 */
export function RefundForm({
  donationId,
  leftPiastres,
  block,
  gift,
}: {
  donationId: Id<"donations">;
  leftPiastres: bigint;
  block?: string;
  gift: { state: string } | null;
}) {
  const requestRefund = useMutation(api.finance.refunds.requestRefund);
  const [amount, setAmount] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState("");
  const [stopGift, setStopGift] = useState<"" | "yes" | "no">("");
  const [saving, setSaving] = useState(false);

  if (block) {
    return (
      <p className="text-sm text-gray-500">{BLOCK_TEXT[block] ?? block}</p>
    );
  }
  if (leftPiastres <= 0n) {
    return (
      <p className="text-sm text-gray-500">
        Nothing is left to refund, or a refund is still being checked.
      </p>
    );
  }

  const askStop = gift !== null && STOPPABLE_GIFT_STATES.has(gift.state);
  const amountPiastres = parsePounds(amount);
  const confirmPiastres = parsePounds(confirm);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (amountPiastres === null || amountPiastres <= 0n) {
      toast.error("Type the amount in pounds, for example 250 or 99.50.");
      return;
    }
    if (confirmPiastres !== amountPiastres) {
      toast.error(errorText({ data: { code: "AMOUNT_NOT_CONFIRMED" } }));
      return;
    }
    if (amountPiastres > leftPiastres) {
      toast.error(errorText({ data: { code: "AMOUNT_TOO_LARGE" } }));
      return;
    }
    if (!reason.trim()) {
      toast.error(errorText({ data: { code: "REASON_REQUIRED" } }));
      return;
    }
    if (askStop && stopGift === "") {
      toast.error("Choose whether to stop the monthly gift too.");
      return;
    }
    setSaving(true);
    try {
      const result = await requestRefund({
        donationId,
        amountPiastres,
        confirmPiastres,
        reason,
        stopGift: askStop && stopGift === "yes",
      });
      toast.success(
        `Refund of ${money(amountPiastres)} sent to Paymob. Its state shows in the list below.${stopText(result.stop)}`,
      );
      setAmount("");
      setConfirm("");
      setReason("");
      setStopGift("");
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="flex flex-col gap-3 text-sm" onSubmit={onSubmit}>
      <p>
        Left to refund: <strong>{money(leftPiastres)}</strong>
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">
          Amount (EGP)
          <input
            inputMode="decimal"
            className="w-36 rounded border bg-white px-2 py-1"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setAmount(String(piastresToPounds(leftPiastres)))}
        >
          Full amount
        </Button>
      </div>
      <label className="flex flex-col gap-1">
        Type the amount again to confirm
        <input
          inputMode="decimal"
          autoComplete="off"
          className="w-36 rounded border bg-white px-2 py-1"
          value={confirm}
          onChange={(event) => setConfirm(event.target.value)}
          onPaste={(event) => event.preventDefault()}
        />
      </label>
      <label className="flex flex-col gap-1">
        Reason (kept with the refund, not sent to the donor)
        <textarea
          className="min-h-20 w-full rounded border bg-white px-2 py-1"
          maxLength={MAX_REASON}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {askStop ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1">
            This is a monthly payment. Stop the monthly gift too?
          </legend>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="stop-gift"
              checked={stopGift === "yes"}
              onChange={() => setStopGift("yes")}
            />
            Yes, stop the gift: no more monthly charges
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              name="stop-gift"
              checked={stopGift === "no"}
              onChange={() => setStopGift("no")}
            />
            No, keep the gift going
          </label>
        </fieldset>
      ) : null}
      <div>
        <Button type="submit" variant="destructive" disabled={saving}>
          {saving
            ? "Sending…"
            : amountPiastres !== null && amountPiastres > 0n
              ? `Refund ${money(amountPiastres)}`
              : "Refund"}
        </Button>
      </div>
      <p className="text-xs text-gray-500">
        Paymob is asked once. If its answer is lost, we check the refunded
        amount with Paymob and never send the refund again. The donor gets the
        refund email once Paymob shows the money returned.
      </p>
    </form>
  );
}

/**
 * Stops a monthly gift from the admin (the donor page's own stop): the
 * gift is "stopping" until Paymob confirms the cancel. Asks twice.
 */
export function StopGiftButton({
  monthlyGiftId,
  state,
}: {
  monthlyGiftId: Id<"monthlyGifts">;
  state: string;
}) {
  const stopMonthlyGift = useMutation(api.finance.refunds.stopMonthlyGift);
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  if (!STOPPABLE_GIFT_STATES.has(state)) return null;

  const onStop = async () => {
    setSaving(true);
    try {
      const result = await stopMonthlyGift({ monthlyGiftId });
      if (result.result === "stopping") {
        toast.success("Stopping: the gift ends once Paymob confirms.");
      } else if (result.result === "stopped") {
        toast.success("The gift is stopped.");
      } else {
        toast.error("This gift can't be stopped from here.");
      }
      setAsking(false);
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  if (!asking) {
    return (
      <Button variant="outline" onClick={() => setAsking(true)}>
        Stop this gift
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>No more monthly charges. Stop it?</span>
      <Button variant="destructive" onClick={onStop} disabled={saving}>
        {saving ? "Stopping…" : "Yes, stop the gift"}
      </Button>
      <Button variant="outline" onClick={() => setAsking(false)}>
        Keep it
      </Button>
    </div>
  );
}
