import { fetchMutation } from "convex/nextjs";
import { NextResponse } from "next/server";
import { env } from "@/env";
import type { DonorNewLinkResponse } from "@/lib/donations/donorManage";
import { api } from "../../../../../../convex/_generated/api";

/**
 * POST /api/donate/manage/new-link (YKPAY plan item 13, YKPAY-17, R6):
 * "Email me a new link". Body (JSON): `{ email }`.
 *
 * `donations/manage:requestLink` counts the request per IP and per email
 * and mails a new private link for each of the address's monthly gifts.
 * The answer is the same whether or not the address has a gift: `sent`
 * for any valid address within the limits, `too_many` past them, `invalid`
 * for something that isn't an email address, `unavailable` when the
 * backend can't be reached. Nothing is logged: the body is an address.
 *
 * The middleware skips /api, so this route sees no region or locale rewrite.
 */

const MAX_BODY_BYTES = 1024;

const HEADERS = { "cache-control": "no-store" } as const;

const STATUS: Record<DonorNewLinkResponse["result"], number> = {
  sent: 200,
  too_many: 429,
  invalid: 400,
  unavailable: 503,
};

function answer(result: DonorNewLinkResponse["result"]) {
  return NextResponse.json({ result } satisfies DonorNewLinkResponse, {
    status: STATUS[result],
    headers: HEADERS,
  });
}

/** The donor's IP as Vercel's proxy reports it (first hop). */
function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0];
  const ip = forwarded?.trim() || request.headers.get("x-real-ip")?.trim();
  return ip ? ip.slice(0, 64) : undefined;
}

export async function POST(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return answer("invalid");

  let email: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return answer("invalid");
    email = (JSON.parse(text) as { email?: unknown } | null)?.email;
  } catch {
    return answer("invalid");
  }
  if (typeof email !== "string") return answer("invalid");

  const secret = env.DONATION_START_SECRET;
  if (!secret) return answer("unavailable");

  try {
    const result = await fetchMutation(api.donations.manage.requestLink, {
      secret,
      email,
      clientIp: clientIp(request),
    });
    return answer(result);
  } catch {
    return answer("unavailable");
  }
}
