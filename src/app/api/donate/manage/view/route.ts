import { fetchQuery } from "convex/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";
import {
  DONOR_MANAGE_COOKIE,
  type DonorManageResponse,
} from "@/lib/donations/donorManage";
import { api } from "../../../../../../convex/_generated/api";
import { isManageToken } from "../../../../../../convex/lib/manageLink";

/**
 * GET /api/donate/manage/view (YKPAY plan item 13, YKPAY-17, R6): what the
 * donor page at `/{locale}/donate/manage` shows. Reads the session from the
 * HTTP-only cookie `/api/donate/manage` set and asks our backend
 * (`donations/manage:view`) for that session's gift only. Reading changes
 * nothing. Answers `{ result: "gift", gift }`, `none` (no or expired
 * session) or `unavailable`. Never cached, nothing logged.
 */

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
} as const;

function answer(body: DonorManageResponse) {
  return NextResponse.json(body, { headers: HEADERS });
}

export async function GET(request: NextRequest) {
  const session = request.cookies.get(DONOR_MANAGE_COOKIE)?.value;
  if (!isManageToken(session)) return answer({ result: "none" });

  const secret = env.DONATION_START_SECRET;
  if (!secret) return answer({ result: "unavailable" });

  let gift;
  try {
    gift = await fetchQuery(api.donations.manage.view, {
      secret,
      sessionToken: session,
    });
  } catch {
    return answer({ result: "unavailable" });
  }
  if (!gift) return answer({ result: "none" });

  const amountPiastres = Number(gift.amountPiastres);
  if (!Number.isSafeInteger(amountPiastres)) {
    return answer({ result: "unavailable" });
  }
  return answer({
    result: "gift",
    gift: {
      state: gift.state,
      amountPiastres,
      test: gift.test,
      nextChargeAt: gift.nextChargeAt,
      cardLastFour: gift.cardLastFour,
      startedAt: gift.startedAt,
      donorName: gift.donorName,
      donorEmail: gift.donorEmail,
      donorPhone: gift.donorPhone,
      payments: gift.payments
        .map((payment) => ({
          amountPiastres: Number(payment.amountPiastres),
          state: payment.state,
          at: payment.at,
        }))
        .filter((payment) => Number.isSafeInteger(payment.amountPiastres)),
    },
  });
}
