import { fetchQuery } from "convex/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";
import {
  DONATION_RETURN_COOKIE,
  DONATION_TRACKED_COOKIE,
  donationCookieOptions,
  resultForState,
  resultKind,
  type DonationStatusResponse,
} from "@/lib/donations/donationResult";
import { api } from "../../../../../convex/_generated/api";
import { isDonationReference } from "../../../../../convex/lib/reference";

/**
 * GET /api/donate/status (YKPAY plan item 11, R1, R6): what the result page
 * at `/{locale}/donate/thank-you` shows. Reads the reference from the
 * HTTP-only cookie `/api/donate/return` set and asks our backend
 * (`donations/status:returnPageStatus`), never Paymob's return values.
 *
 * Answers `{ result }`: `received` (with the amount in piastres, one-time or
 * monthly, and `track` the first time this browser sees it received, so the
 * page sends its donation event once; live payments only), `confirming`,
 * `not_completed`, `returned` (refunded or cancelled) or `none`. No
 * reference, name, email or phone is in the answer, and nothing is logged.
 */

const NO_STORE = { "cache-control": "no-store" } as const;

function answer(body: DonationStatusResponse) {
  return NextResponse.json(body, { headers: NO_STORE });
}

export async function GET(request: NextRequest) {
  const reference = request.cookies.get(DONATION_RETURN_COOKIE)?.value;
  if (!isDonationReference(reference)) return answer({ result: "none" });

  const secret = env.DONATION_START_SECRET;
  // Donations unavailable: we can't say anything about a payment.
  if (!secret) return answer({ result: "none" });

  let row;
  try {
    row = await fetchQuery(api.donations.status.returnPageStatus, {
      secret,
      reference,
    });
  } catch {
    // Convex unreachable or a wrong secret: let the page keep checking.
    return answer({ result: "confirming" });
  }
  if (!row) return answer({ result: "none" });

  const result = resultForState(row.state);
  if (result !== "received") return answer({ result });

  const amountPiastres = Number(row.amountPiastres);
  if (!Number.isSafeInteger(amountPiastres)) return answer({ result: "none" });

  // The ad pixel and PostHog count real money only, never a test payment.
  const track =
    row.mode === "live" &&
    request.cookies.get(DONATION_TRACKED_COOKIE)?.value !== reference;
  const response = answer({
    result,
    amountPiastres,
    kind: resultKind(row.kind),
    track,
  });
  if (track) {
    response.cookies.set(
      DONATION_TRACKED_COOKIE,
      reference,
      donationCookieOptions(request.nextUrl),
    );
  }
  return response;
}
