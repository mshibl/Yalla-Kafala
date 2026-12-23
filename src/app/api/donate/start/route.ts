import { checkBotId } from "botid/server";
import { fetchAction } from "convex/nextjs";
import { NextResponse } from "next/server";
import { env } from "@/env";
import { BOT_CHECK_LEVEL, BOT_CHECK_ON } from "@/lib/donations/botCheck";
import { DONATION_START_MESSAGES } from "@/lib/donations/startMessages";
import { api } from "../../../../../convex/_generated/api";
import {
  DONATION_START_STATUS,
  checkDonationForm,
  type DonationStartCode,
} from "../../../../../convex/lib/donationStart";

/**
 * POST /api/donate/start (YKPAY plan item 7): the donate form's only way to
 * start a payment. Checks the form, then asks the Convex action
 * `donations/start:startDonation` (shared secret DONATION_START_SECRET),
 * which applies the per-IP and per-email limits, saves the donation and only
 * then asks Paymob for the hosted checkout.
 *
 * Body (JSON): { amountPounds, name, email, phone, language, consent, key,
 * frequency?, method? }. `frequency` is "once" (the default) or "monthly";
 * monthly is by card only, and `method: "wallet"` with it is refused
 * (MONTHLY_CARD_ONLY).
 * `key` is the form's one-time key: sending it again returns the same
 * checkout. A signed-in finance user may send their Convex token as
 * `Authorization: Bearer …` to start one while donations are closed.
 *
 * Answers `{ ok: true, checkoutUrl, reference }`, or `{ ok: false, code,
 * message: { en, ar } }` with the code's status. Nothing about the request is
 * logged: the body holds donor details and the checkout address holds
 * Paymob's client secret. On Vercel a script is refused (BOT_CHECK, see
 * `src/lib/donations/botCheck.ts`).
 *
 * The middleware skips /api, so this route sees no region or locale rewrite.
 */

const MAX_BODY_BYTES = 8 * 1024;

const NO_STORE = { "cache-control": "no-store" } as const;

function refuse(code: DonationStartCode) {
  return NextResponse.json(
    { ok: false, code, message: DONATION_START_MESSAGES[code] },
    { status: DONATION_START_STATUS[code], headers: NO_STORE },
  );
}

/** The donor's IP as Vercel's proxy reports it (first hop). */
function clientIp(request: Request): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0];
  const ip = forwarded?.trim() || request.headers.get("x-real-ip")?.trim();
  return ip ? ip.slice(0, 64) : undefined;
}

function bearerToken(request: Request): string | undefined {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1];
}

/**
 * Whether Vercel says this request came from a script, not a browser. When
 * the check itself fails (Vercel's service down, or OIDC off in the project)
 * the donor goes through: the rate limits still hold.
 */
async function isBot(): Promise<boolean> {
  if (!BOT_CHECK_ON) return false;
  try {
    const result = await checkBotId({
      advancedOptions: { checkLevel: BOT_CHECK_LEVEL },
    });
    return result.isBot;
  } catch {
    console.warn("donate/start: BOT_CHECK_UNAVAILABLE");
    return false;
  }
}

export async function POST(request: Request) {
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return refuse("INVALID_FORM");

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return refuse("INVALID_FORM");
    body = JSON.parse(text);
  } catch {
    return refuse("INVALID_FORM");
  }

  const checked = checkDonationForm(body);
  if (!checked.ok) return refuse(checked.code);

  if (await isBot()) return refuse("BOT_CHECK");

  const secret = env.DONATION_START_SECRET;
  if (!secret) return refuse("UNAVAILABLE");

  const token = bearerToken(request);
  try {
    const result = await fetchAction(
      api.donations.start.startDonation,
      {
        secret,
        form: checked.form,
        clientIp: clientIp(request),
        // The language is in the path, not the query, so it survives
        // whatever Paymob adds to the query string.
        redirectionUrl: new URL(
          `/api/donate/return/${checked.form.language}`,
          request.url,
        ).toString(),
      },
      token ? { token } : {},
    );
    if (!result.ok) return refuse(result.code);
    return NextResponse.json(
      {
        ok: true,
        checkoutUrl: result.checkoutUrl,
        reference: result.reference,
      },
      { headers: NO_STORE },
    );
  } catch {
    // Convex unreachable, a wrong secret or an expired token: the donor
    // can only try later. No detail is logged (R6).
    return refuse("UNAVAILABLE");
  }
}
