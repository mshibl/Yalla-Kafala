import { fetchMutation } from "convex/nextjs";
import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/env";
import {
  DONOR_MANAGE_COOKIE,
  donorManageCookieOptions,
} from "@/lib/donations/donorManage";
import { isApexHost, regionOrigin } from "@/lib/region";
import { api } from "../../../../../convex/_generated/api";
import { isManageToken } from "../../../../../convex/lib/manageLink";

/**
 * GET /api/donate/manage?token=… (YKPAY plan item 13, YKPAY-17, R6): the
 * private link in a monthly email.
 *
 * Swaps the link for a session: a new random token, kept only in a secure,
 * HTTP-only cookie read by `/api/donate/manage/*`, whose hash
 * `donations/manage:openLink` saves for the link's gift. Then sends the
 * donor to a clean `/{locale}/donate/manage` in the gift's language, so the
 * link never reaches a page that loads analytics. Opening a link changes
 * nothing about the gift and can be repeated until the link expires.
 *
 * An unknown, expired or malformed link clears the cookie and goes to the
 * page with `?link=invalid` (one answer for all three), where the donor can
 * ask for a new link. Nothing is logged, and the answer is never cached or
 * sent on as a referrer.
 *
 * The middleware skips /api, so this route sees no region or locale rewrite.
 */

const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
} as const;

function pickLocale(request: NextRequest): "en" | "ar" {
  const accept = request.headers.get("accept-language") ?? "";
  return accept.trim().toLowerCase().startsWith("ar") ? "ar" : "en";
}

function newSessionToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function redirect(request: NextRequest, path: string) {
  const response = NextResponse.redirect(new URL(path, request.url), {
    status: 303,
  });
  for (const [name, value] of Object.entries(HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

export async function GET(request: NextRequest) {
  // The cookie belongs to one host, and pages on the bare domain redirect to
  // eg. or us.: go to the Egypt site first, then swap the link there.
  // The Host header, as in the middleware: `nextUrl` can hold the server's own.
  const { nextUrl } = request;
  const host = (request.headers.get("host") ?? "").split(":")[0] ?? "";
  if (isApexHost(host)) {
    return redirect(
      request,
      `${regionOrigin("eg")}${nextUrl.pathname}${nextUrl.search}`,
    );
  }
  const token = nextUrl.searchParams.get("token");
  const secret = env.DONATION_START_SECRET;

  let opened: { language: "en" | "ar" } | null = null;
  const sessionToken = newSessionToken();
  if (secret && isManageToken(token)) {
    try {
      opened = await fetchMutation(api.donations.manage.openLink, {
        secret,
        token,
        sessionToken,
      });
    } catch {
      // Convex unreachable or a wrong secret: the donor can ask for a new
      // link or try again. No detail is logged (R6).
      opened = null;
    }
  }

  if (!opened) {
    const response = redirect(
      request,
      `/${pickLocale(request)}/donate/manage?link=invalid`,
    );
    response.cookies.set(DONOR_MANAGE_COOKIE, "", {
      ...donorManageCookieOptions(request.nextUrl),
      maxAge: 0,
    });
    return response;
  }

  const response = redirect(request, `/${opened.language}/donate/manage`);
  response.cookies.set(
    DONOR_MANAGE_COOKIE,
    sessionToken,
    donorManageCookieOptions(request.nextUrl),
  );
  return response;
}
