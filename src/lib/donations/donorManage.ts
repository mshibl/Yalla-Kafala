/**
 * The donor page for a monthly gift (YKPAY plan item 13, YKPAY-17, R6).
 *
 * The private link in a monthly email opens `/api/donate/manage?token=…`,
 * which swaps it for a session kept in an HTTP-only cookie and sends the
 * donor to a clean `/{locale}/donate/manage`. The page is a static shell
 * that asks `/api/donate/manage/view`; no token ever reaches a page address
 * that PostHog, the Meta pixel, Tag Manager or Vercel Analytics record.
 */
import { ROOT_DOMAIN } from "@/lib/region";
import type { DonationState } from "../../../convex/lib/donationRules";
import { SESSION_TTL_MS } from "../../../convex/lib/manageLink";

/** Holds the donor's session for one gift. */
export const DONOR_MANAGE_COOKIE = "yk_manage";

/** Only the routes under `/api/donate/manage` ever read it. */
const COOKIE_PATH = "/api/donate/manage";

/**
 * Secure and HTTP-only, lasting as long as the session. Shared across
 * yallakafala.org and its eg./us. hosts (like the donation cookie), so the
 * region redirect keeps it; host-only elsewhere (previews, localhost).
 */
export function donorManageCookieOptions(url: URL) {
  const host = url.hostname;
  const onSite = host === ROOT_DOMAIN || host.endsWith(`.${ROOT_DOMAIN}`);
  return {
    httpOnly: true,
    // A local site runs on plain http, where a Secure cookie isn't kept.
    secure: url.protocol === "https:",
    sameSite: "lax" as const,
    path: COOKIE_PATH,
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    ...(onSite ? { domain: `.${ROOT_DOMAIN}` } : {}),
  };
}

export type MonthlyGiftState =
  | "pending"
  | "active"
  | "payment_failed"
  | "stopping"
  | "ended";

/** The JSON `/api/donate/manage/view` answers with. */
export type DonorManageResponse =
  | { result: "none" | "unavailable" }
  | {
      result: "gift";
      gift: {
        state: MonthlyGiftState;
        amountPiastres: number;
        test: boolean;
        nextChargeAt?: number;
        cardLastFour?: string;
        startedAt: number;
        donorName: string;
        donorEmail: string;
        donorPhone: string;
        payments: {
          amountPiastres: number;
          state: DonationState;
          at: number;
        }[];
      };
    };

/** The JSON `/api/donate/manage/new-link` answers with. */
export type DonorNewLinkResponse = {
  result: "sent" | "too_many" | "invalid" | "unavailable";
};
