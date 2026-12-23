import { fetchMutation } from "convex/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";
import {
  DONOR_MANAGE_COOKIE,
  isSameOriginRequest,
  type DonorStopResponse,
} from "@/lib/donations/donorManage";
import { api } from "../../../../../../convex/_generated/api";
import { isManageToken } from "../../../../../../convex/lib/manageLink";

/**
 * POST /api/donate/manage/stop (YKPAY plan item 13, YKPAY-18): the donor
 * page's stop button, sent only after the donor confirmed it. No body: the
 * gift is the session's (HTTP-only cookie).
 *
 * `donations/manage:stop` runs the shared stop (convex/donations/stop.ts).
 * Answers `stopping` until Paymob confirms (the page keeps saying so), then
 * `stopped`; pressing again answers the same. `refused` when the gift
 * can't be stopped from the page, `none` for no or an expired session,
 * `unavailable` when the backend can't be reached. Nothing is logged.
 */

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
} as const;

const STATUS: Record<DonorStopResponse["result"], number> = {
  stopping: 202,
  stopped: 200,
  refused: 409,
  none: 401,
  unavailable: 503,
};

function answer(result: DonorStopResponse["result"]) {
  return NextResponse.json({ result } satisfies DonorStopResponse, {
    status: STATUS[result],
    headers: HEADERS,
  });
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return answer("none");
  const session = request.cookies.get(DONOR_MANAGE_COOKIE)?.value;
  if (!isManageToken(session)) return answer("none");

  const secret = env.DONATION_START_SECRET;
  if (!secret) return answer("unavailable");

  try {
    const stopped = await fetchMutation(api.donations.manage.stop, {
      secret,
      sessionToken: session,
    });
    if (!stopped || stopped.result === "not_found") return answer("none");
    return answer(stopped.result);
  } catch {
    return answer("unavailable");
  }
}
