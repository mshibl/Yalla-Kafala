import { NextResponse, type NextRequest } from "next/server";
import { isDonationReference } from "../../../../../../convex/lib/reference";
import {
  DONATION_RETURN_COOKIE,
  donationCookieOptions,
} from "@/lib/donations/donationResult";

/**
 * GET /api/donate/return[/en|/ar] (YKPAY plan item 11, R1, R6): where
 * Paymob sends the donor after the checkout (the start route gives this
 * address, with the form's language).
 *
 * Paymob adds the transaction to the query string, "success" included.
 * None of it is believed: only our reference (`merchant_order_id`, hex, so
 * the middleware's `_` to `-` rewrite can't touch it) is kept, in a secure,
 * HTTP-only cookie, and the donor goes to a clean
 * `/{locale}/donate/thank-you` that asks our backend. The query string never
 * reaches a page, so analytics sees no reference. Nothing is logged.
 *
 * The middleware skips /api, so this route sees no region or locale rewrite.
 */

const NO_STORE = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
} as const;

function pickLocale(request: NextRequest, segment: string | undefined) {
  if (segment === "en" || segment === "ar") return segment;
  const accept = request.headers.get("accept-language") ?? "";
  return accept.trim().toLowerCase().startsWith("ar") ? "ar" : "en";
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ locale?: string[] }> },
) {
  const { locale: segments } = await params;
  const locale = pickLocale(request, segments?.[0]);

  const query = request.nextUrl.searchParams;
  // Paymob's redirect names our reference `merchant_order_id` (unchecked on
  // Paymob's test system; the fake uses the same name). Anything that isn't
  // a reference's shape is dropped.
  const reference =
    query.get("merchant_order_id") ?? query.get("special_reference");

  const target = new URL(`/${locale}/donate/thank-you`, request.url);
  const response = NextResponse.redirect(target, { status: 303 });
  for (const [name, value] of Object.entries(NO_STORE)) {
    response.headers.set(name, value);
  }
  if (isDonationReference(reference)) {
    response.cookies.set(
      DONATION_RETURN_COOKIE,
      reference,
      donationCookieOptions(request.nextUrl),
    );
  }
  return response;
}
