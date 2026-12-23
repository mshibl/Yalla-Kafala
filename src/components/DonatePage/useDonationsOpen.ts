"use client";

import { useConvex } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../../convex/_generated/api";

/** What the donate page needs to know, asked of the server at request time. */
export type DonationsStatus = {
  open: boolean;
  /** New monthly gifts are offered (DONATIONS_MONTHLY). */
  monthly: boolean;
  /** One-time gifts can be paid by mobile wallet, not only by card. */
  wallet: boolean;
};

/**
 * Whether online donations are open, and whether monthly is offered (YKPAY
 * plan item 10, YKPAY-45). The donate page is pre-rendered, so this is asked
 * from the browser after it loads, once. `undefined` while asking. Any
 * failure (the backend unreachable, or a backend without this function yet)
 * counts as closed with monthly off, so the page stays as it was before
 * online donations.
 */
export function useDonationsStatus(): DonationsStatus | undefined {
  const convex = useConvex();
  const [status, setStatus] = useState<DonationsStatus | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    convex
      .query(api.donations.status.publicStatus, {})
      .then((result) => {
        if (!cancelled) {
          setStatus({
            open: result.open === true,
            monthly: result.monthly === true,
            wallet: result.wallet === true,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ open: false, monthly: false, wallet: false });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [convex]);

  return status;
}

/** Whether online donations are open: `undefined` while asking. */
export function useDonationsOpen(): boolean | undefined {
  const status = useDonationsStatus();
  return status === undefined ? undefined : status.open;
}
