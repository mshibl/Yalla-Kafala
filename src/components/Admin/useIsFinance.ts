"use client";

import { useQueries } from "convex/react";
import { api } from "../../../convex/_generated/api";

const QUERY = { isFinance: { query: api.finance.queries.isFinance, args: {} } };

/**
 * Whether the signed-in user is a finance user: `undefined` while asking.
 *
 * `useQueries` hands an error back where `useQuery` would throw it. The menu
 * asks this on every admin page, and the site can be deployed before the
 * backend has the function: that must hide the donation pages, not break
 * the whole admin.
 */
export function useIsFinance(): boolean | undefined {
  const { isFinance } = useQueries(QUERY) as { isFinance: unknown };
  return isFinance === undefined ? undefined : isFinance === true;
}
