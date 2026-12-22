import { fetchAction } from "convex/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";
import {
  DONOR_MANAGE_COOKIE,
  isSameOriginRequest,
  type DonorChangeResponse,
} from "@/lib/donations/donorManage";
import {
  DONATION_CHANGE_MESSAGES,
  DONATION_START_MESSAGES,
} from "@/lib/donations/startMessages";
import { api } from "../../../../../../convex/_generated/api";
import {
  DONATION_CHANGE_STATUS,
  DONATION_START_STATUS,
  type DonationChangeCode,
  type DonationStartCode,
} from "../../../../../../convex/lib/donationStart";
import { isManageToken } from "../../../../../../convex/lib/manageLink";

/**
 * POST /api/donate/manage/change (YKPAY plan item 13, YKPAY-18): changing
 * the amount or the card of the donor page's gift. Body (JSON):
 * `{ amountPounds, key, language }`; a new card is the same amount.
 *
 * `donations/start:startChange` starts a new monthly gift that replaces
 * the session's gift: its first payment is taken now on Paymob's checkout,
 * and the old gift is stopped only once that payment is paid. Answers
 * `{ ok: true, checkoutUrl }` or `{ ok: false, code, message: { en, ar } }`
 * with the code's status. Nothing is logged: the checkout address holds
 * Paymob's client secret.
 */

const MAX_BODY_BYTES = 1024;

const HEADERS = {
  "cache-control": "no-store",
  "x-robots-tag": "noindex, nofollow",
} as const;

type Code = DonationStartCode | DonationChangeCode;

function isChangeCode(code: Code): code is DonationChangeCode {
  return code in DONATION_CHANGE_STATUS;
}

function refuse(code: Code) {
  const body: DonorChangeResponse = {
    ok: false,
    code,
    message: isChangeCode(code)
      ? DONATION_CHANGE_MESSAGES[code]
      : DONATION_START_MESSAGES[code],
  };
  return NextResponse.json(body, {
    status: isChangeCode(code)
      ? DONATION_CHANGE_STATUS[code]
      : DONATION_START_STATUS[code],
    headers: HEADERS,
  });
}

/** The donor's IP as Vercel's proxy reports it (first hop). */
function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0];
  const ip = forwarded?.trim() || request.headers.get("x-real-ip")?.trim();
  return ip ? ip.slice(0, 64) : undefined;
}

export async function POST(request: NextRequest) {
  if (!isSameOriginRequest(request)) return refuse("SESSION_EXPIRED");
  const session = request.cookies.get(DONOR_MANAGE_COOKIE)?.value;
  if (!isManageToken(session)) return refuse("SESSION_EXPIRED");

  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return refuse("INVALID_FORM");
  let body: { amountPounds?: unknown; key?: unknown; language?: unknown };
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return refuse("INVALID_FORM");
    body = (JSON.parse(text) as typeof body | null) ?? {};
  } catch {
    return refuse("INVALID_FORM");
  }
  const { amountPounds, key } = body;
  if (typeof amountPounds !== "number" || typeof key !== "string") {
    return refuse("INVALID_FORM");
  }
  // Only for the return page's language; the gift keeps its own.
  const language = body.language === "ar" ? "ar" : "en";

  const secret = env.DONATION_START_SECRET;
  if (!secret) return refuse("UNAVAILABLE");

  try {
    const result = await fetchAction(api.donations.start.startChange, {
      secret,
      sessionToken: session,
      amountPounds,
      key,
      clientIp: clientIp(request),
      redirectionUrl: new URL(
        `/api/donate/return/${language}`,
        request.url,
      ).toString(),
    });
    if (!result.ok) return refuse(result.code);
    const ok: DonorChangeResponse = {
      ok: true,
      checkoutUrl: result.checkoutUrl,
    };
    return NextResponse.json(ok, { headers: HEADERS });
  } catch {
    return refuse("UNAVAILABLE");
  }
}
