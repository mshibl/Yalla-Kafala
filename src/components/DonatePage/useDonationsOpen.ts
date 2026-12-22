"use client";

import { useConvex } from "convex/react";
import { useEffect, useState } from "react";
import { api } from "../../../convex/_generated/api";

/**
 * Whether online donations are open (YKPAY plan item 10). The donate page is
 * pre-rendered, so this is asked from the browser after it loads, once.
 * `undefined` while asking. Any failure (the backend unreachable, or a
 * backend without this function yet) counts as closed, so the page stays as
 * it was before online donations.
 */
export function useDonationsOpen(): boolean | undefined {
  const convex = useConvex();
  const [open, setOpen] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    convex
      .query(api.donations.status.publicStatus, {})
      .then((status) => {
        if (!cancelled) setOpen(status.open === true);
      })
      .catch(() => {
        if (!cancelled) setOpen(false);
      });
    return () => {
      cancelled = true;
    };
  }, [convex]);

  return open;
}
