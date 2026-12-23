/**
 * The donor's way back from Paymob (YKPAY plan item 11, R1, R6).
 *
 * `/api/donate/return` keeps the donation's reference in an HTTP-only
 * cookie and sends the donor to a clean `/{locale}/donate/thank-you`, so no
 * reference reaches a page address that PostHog, the Meta pixel, Tag
 * Manager or Vercel Analytics record. The page then asks
 * `/api/donate/status`, which reads the cookie and our own backend: Paymob's
 * "success" in the return address is never believed.
 */
import { ROOT_DOMAIN } from "@/lib/region";
import type {
  DonationKind,
  DonationState,
} from "../../../convex/lib/donationRules";

/** Holds the reference of the donation this browser just paid for. */
export const DONATION_RETURN_COOKIE = "yk_donation";

/**
 * Holds the reference whose donation event was already sent, so a reload
 * of the result page doesn't send it again.
 */
export const DONATION_TRACKED_COOKIE = "yk_donation_tracked";

/** The donor comes back within minutes; a day covers a slow confirmation. */
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24;

/** Both cookies are only ever read by `/api/donate/status`. */
const COOKIE_PATH = "/api/donate";

/**
 * Secure and HTTP-only. Shared across yallakafala.org and its eg./us. hosts
 * (like the region cookie), so a return that lands on the apex still finds
 * it after the region redirect; host-only elsewhere (previews, localhost).
 */
export function donationCookieOptions(url: URL) {
  const host = url.hostname;
  const onSite = host === ROOT_DOMAIN || host.endsWith(`.${ROOT_DOMAIN}`);
  return {
    httpOnly: true,
    // A local site runs on plain http, where a Secure cookie isn't kept.
    secure: url.protocol === "https:",
    sameSite: "lax" as const,
    path: COOKIE_PATH,
    maxAge: COOKIE_MAX_AGE_SECONDS,
    ...(onSite ? { domain: `.${ROOT_DOMAIN}` } : {}),
  };
}

/** What the result page shows. */
export type DonationResult =
  /** Our backend has the payment. */
  | "received"
  /** Paymob hasn't confirmed it to us yet: keep checking. */
  | "confirming"
  /**
   * Declined, abandoned or expired. It can still turn into "received" when a
   * second try or a late confirmation reaches us, so the page asks a few
   * more times before it says so.
   */
  | "not_completed"
  /** Paid, then the money was given back (refunded or cancelled). */
  | "returned"
  /** No cookie, or a reference we don't know. */
  | "none";

/** One-time or monthly, for analytics. Never a donor detail. */
export type DonationResultKind = "one_time" | "monthly";

/** The JSON `/api/donate/status` answers with. */
export type DonationStatusResponse =
  | { result: "none" | "not_completed" | "returned" | "confirming" }
  | {
      result: "received";
      amountPiastres: number;
      kind: DonationResultKind;
      /** True the first time this browser sees this live donation received. */
      track: boolean;
    };

/** The page's result for a donation row's state. */
export function resultForState(state: DonationState): DonationResult {
  switch (state) {
    case "paid":
    case "partly_refunded":
      return "received";
    case "pending":
      return "confirming";
    case "failed":
    case "expired":
      return "not_completed";
    case "refunded":
    case "voided":
      return "returned";
  }
}

export function resultKind(kind: DonationKind): DonationResultKind {
  return kind === "one_time" ? "one_time" : "monthly";
}
