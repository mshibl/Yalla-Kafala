import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { formatPounds } from "../lib/money";
import {
  FAKE_CHECKOUT_PATH,
  type FakeTransactionFields,
  fakeTransactionObject,
} from "./fakeCallbacks";
import { isFakeMode } from "./fakeState";
import { transactionHmac } from "./signature";

// The fake checkout page (YKPAY-8): what the donor sees instead of Paymob's
// Unified Checkout when PAYMOB_MODE is `fake`. Served from the Convex site
// (convex/http.ts), like Paymob's checkout is served from Paymob's, so no
// analytics on our pages sees it. In any other mode both routes answer 404
// and do nothing.
//
//   GET  /paymob/fake-checkout?intention=…&secret=…[&lang=ar]
//   POST /paymob/fake-checkout   (the page's form: pay, decline or leave,
//                                 by card or wallet)
//
// Pay or decline makes the fake transaction and queues its signed callback
// (fake.ts playCheckout), then sends the donor to the redirection URL our
// start action gave, with the transaction in the query string and an HMAC,
// as Paymob's redirect does (field names unchecked; the return route never
// trusts them, R1). Leave sends nothing: Paymob is silent when a donor
// abandons a checkout (plan item 9).

type Lang = "en" | "ar";
type Method = "card" | "wallet";

const STRINGS = {
  en: {
    title: "Test checkout",
    banner: "Fake Paymob: a test page. No money moves and no card is needed.",
    amount: "Amount",
    item: "For",
    monthly: "Monthly, by card",
    method: "Pay by",
    card: "Card",
    wallet: "Mobile wallet",
    pay: "Pay",
    decline: "Decline the payment",
    leave: "Leave without paying",
    closed: "This checkout is closed.",
    closedState: {
      open: "",
      paid: "It was paid.",
      declined: "It was declined.",
      left: "The donor left it.",
    },
    notFound: "No such checkout. The address may be incomplete.",
    left: "You left the checkout. Nothing was charged, and no callback is sent.",
    back: "Back to the site",
    otherLang: "العربية",
  },
  ar: {
    title: "صفحة دفع تجريبية",
    banner:
      "Paymob تجريبي: صفحة للاختبار. لا تُنقل أي أموال ولا حاجة إلى بطاقة.",
    amount: "المبلغ",
    item: "مقابل",
    monthly: "شهريًا، بالبطاقة",
    method: "الدفع عن طريق",
    card: "البطاقة",
    wallet: "المحفظة الإلكترونية",
    pay: "ادفع",
    decline: "ارفض الدفع",
    leave: "اخرج دون دفع",
    closed: "صفحة الدفع هذه مغلقة.",
    closedState: {
      open: "",
      paid: "تم الدفع.",
      declined: "تم رفض الدفع.",
      left: "خرج المتبرع منها.",
    },
    notFound: "لا توجد صفحة دفع بهذا العنوان. ربما العنوان ناقص.",
    left: "خرجت من صفحة الدفع. لم يُخصم أي مبلغ، ولن يُرسل أي إشعار.",
    back: "العودة إلى الموقع",
    otherLang: "English",
  },
} as const;

const PAGE_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  // The address holds the checkout's secret: never send it on.
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pickLang(raw: string | null, acceptLanguage: string | null): Lang {
  if (raw === "ar" || raw === "en") return raw;
  return /^\s*ar\b/i.test(acceptLanguage ?? "") ? "ar" : "en";
}

function page(lang: Lang, body: string, status = 200): Response {
  const t = STRINGS[lang];
  const html = `<!doctype html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(t.title)}</title>
<style>
  :root { color-scheme: light dark; --bg: #f6f4ef; --card: #fff; --text: #1d1d1b; --muted: #5c5c57; --accent: #1f6f5c; --warn: #fff3cd; --warn-text: #5a4500; }
  @media (prefers-color-scheme: dark) { :root { --bg: #161615; --card: #22221f; --text: #f1f0ec; --muted: #b2b1aa; --accent: #5cc3a6; --warn: #3b3210; --warn-text: #f5e3a0; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; }
  main { max-inline-size: 28rem; margin-inline: auto; padding-block: 2rem; padding-inline: 1rem; }
  .banner { background: var(--warn); color: var(--warn-text); padding-block: 0.75rem; padding-inline: 1rem; border-radius: 0.5rem; margin-block-end: 1rem; }
  .card { background: var(--card); border-radius: 0.75rem; padding-block: 1.25rem; padding-inline: 1.25rem; }
  h1 { font-size: 1.25rem; margin-block: 0 1rem; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 0.25rem 1rem; margin-block: 0 1rem; }
  dt { color: var(--muted); }
  dd { margin-inline-start: 0; text-align: start; }
  fieldset { border: 0; padding: 0; margin-block: 0 1rem; }
  legend { color: var(--muted); margin-block-end: 0.25rem; }
  label { display: flex; gap: 0.5rem; align-items: center; padding-block: 0.25rem; }
  button { display: block; inline-size: 100%; margin-block-start: 0.5rem; padding-block: 0.75rem; padding-inline: 1rem; border-radius: 0.5rem; font: inherit; cursor: pointer; border: 1px solid var(--accent); background: transparent; color: var(--text); }
  button[value="paid"] { background: var(--accent); color: var(--card); }
  a { color: var(--accent); }
  .lang { display: block; text-align: end; margin-block-end: 0.5rem; }
</style>
</head>
<body><main>
<p class="banner">${escapeHtml(t.banner)}</p>
${body}
</main></body>
</html>`;
  return new Response(html, { status, headers: PAGE_HEADERS });
}

const notFound = () =>
  new Response("Not found", {
    status: 404,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });

/** The checkout page: amount, method, and pay, decline or leave. */
export const showFakeCheckout = httpAction(async (ctx, request) => {
  if (!isFakeMode()) return notFound();
  const url = new URL(request.url);
  const lang = pickLang(
    url.searchParams.get("lang"),
    request.headers.get("accept-language"),
  );
  const t = STRINGS[lang];
  const intentionId = url.searchParams.get("intention") ?? "";
  const clientSecret = url.searchParams.get("secret") ?? "";
  const intention =
    intentionId && clientSecret
      ? await ctx.runQuery(internal.paymob.fake.checkoutIntention, {
          intentionId,
          clientSecret,
        })
      : null;
  if (!intention) {
    return page(
      lang,
      `<div class="card"><p>${escapeHtml(t.notFound)}</p></div>`,
      404,
    );
  }

  const other: Lang = lang === "ar" ? "en" : "ar";
  const otherUrl = new URL(url);
  otherUrl.searchParams.set("lang", other);
  const langLink = `<a class="lang" lang="${other}" href="${escapeHtml(
    otherUrl.pathname + otherUrl.search,
  )}">${escapeHtml(t.otherLang)}</a>`;

  const summary = `<dl>
<dt>${escapeHtml(t.item)}</dt><dd>${escapeHtml(intention.itemName)}${
    intention.kind === "subscription"
      ? ` <small>(${escapeHtml(t.monthly)})</small>`
      : ""
  }</dd>
<dt>${escapeHtml(t.amount)}</dt><dd>${escapeHtml(
    formatPounds(intention.amountPiastres, lang),
  )}</dd>
</dl>`;

  if (intention.state !== "open") {
    return page(
      lang,
      `${langLink}<div class="card"><h1>${escapeHtml(t.title)}</h1>${summary}<p>${escapeHtml(
        t.closed,
      )} ${escapeHtml(t.closedState[intention.state])}</p></div>`,
    );
  }

  const methods = intention.methods as Method[];
  const radios = methods
    .map(
      (method, i) =>
        `<label><input type="radio" name="method" value="${method}"${
          i === 0 ? " checked" : ""
        }> ${escapeHtml(t[method])}</label>`,
    )
    .join("\n");
  const form = `<form method="post" action="${FAKE_CHECKOUT_PATH}">
<input type="hidden" name="intention" value="${escapeHtml(intentionId)}">
<input type="hidden" name="secret" value="${escapeHtml(clientSecret)}">
<input type="hidden" name="lang" value="${lang}">
<fieldset><legend>${escapeHtml(t.method)}</legend>
${radios}
</fieldset>
<button type="submit" name="outcome" value="paid">${escapeHtml(t.pay)}</button>
<button type="submit" name="outcome" value="declined">${escapeHtml(t.decline)}</button>
<button type="submit" name="outcome" value="left">${escapeHtml(t.leave)}</button>
</form>`;
  return page(
    lang,
    `${langLink}<div class="card"><h1>${escapeHtml(t.title)}</h1>${summary}${form}</div>`,
  );
});

/** Paymob-style redirect query: the transaction's values and their HMAC. */
async function redirectWithTransaction(
  redirectionUrl: string,
  tx: FakeTransactionFields,
  secret: string,
): Promise<string> {
  const obj = fakeTransactionObject(tx);
  const url = new URL(redirectionUrl);
  const order = obj.order as { id: unknown; merchant_order_id: unknown };
  const source = obj.source_data as Record<string, unknown>;
  const flat: Record<string, unknown> = {
    id: obj.id,
    pending: obj.pending,
    amount_cents: obj.amount_cents,
    success: obj.success,
    is_auth: obj.is_auth,
    is_capture: obj.is_capture,
    is_standalone_payment: obj.is_standalone_payment,
    is_voided: obj.is_voided,
    is_refunded: obj.is_refunded,
    is_3d_secure: obj.is_3d_secure,
    integration_id: obj.integration_id,
    has_parent_transaction: obj.has_parent_transaction,
    order: order.id,
    created_at: obj.created_at,
    currency: obj.currency,
    is_void: obj.is_void,
    is_refund: obj.is_refund,
    error_occured: obj.error_occured,
    refunded_amount_cents: obj.refunded_amount_cents,
    owner: obj.owner,
    merchant_order_id: order.merchant_order_id,
    "source_data.type": source.type,
    "source_data.pan": source.pan,
    "source_data.sub_type": source.sub_type,
  };
  for (const [key, value] of Object.entries(flat)) {
    url.searchParams.set(key, value === null ? "" : String(value));
  }
  url.searchParams.set("hmac", await transactionHmac(obj, secret));
  return url.toString();
}

/** The page's form: plays the outcome, then redirects like Paymob. */
export const submitFakeCheckout = httpAction(async (ctx, request) => {
  if (!isFakeMode()) return notFound();
  const raw = await request.text();
  if (raw.length > 4096) return new Response("Too large", { status: 413 });
  const form = new URLSearchParams(raw);
  const lang = pickLang(
    form.get("lang"),
    request.headers.get("accept-language"),
  );
  const t = STRINGS[lang];
  const outcome = form.get("outcome");
  const method = form.get("method");
  if (
    (outcome !== "paid" && outcome !== "declined" && outcome !== "left") ||
    (method !== "card" && method !== "wallet")
  ) {
    return page(
      lang,
      `<div class="card"><p>${escapeHtml(t.notFound)}</p></div>`,
      400,
    );
  }
  const intentionId = form.get("intention") ?? "";
  const clientSecret = form.get("secret") ?? "";
  const played = await ctx.runMutation(internal.paymob.fake.playCheckout, {
    intentionId,
    clientSecret,
    outcome,
    method,
  });
  if (!played) {
    // Not open any more (a second press) or not this checkout: show it.
    const back = new URL(FAKE_CHECKOUT_PATH, request.url);
    back.searchParams.set("intention", intentionId);
    back.searchParams.set("secret", clientSecret);
    back.searchParams.set("lang", lang);
    return new Response(null, {
      status: 303,
      headers: { Location: back.toString(), "Referrer-Policy": "no-referrer" },
    });
  }
  if (outcome === "left" || !played.transaction) {
    let origin = "";
    try {
      origin = new URL(played.redirectionUrl).origin;
    } catch {
      origin = "";
    }
    return page(
      lang,
      `<div class="card"><p>${escapeHtml(t.left)}</p>${
        origin
          ? `<p><a href="${escapeHtml(origin)}">${escapeHtml(t.back)}</a></p>`
          : ""
      }</div>`,
    );
  }
  const secret = await ctx.runMutation(
    internal.paymob.fakeState.hmacSecret,
    {},
  );
  let location: string;
  try {
    location = await redirectWithTransaction(
      played.redirectionUrl,
      played.transaction,
      secret,
    );
  } catch {
    return page(
      lang,
      `<div class="card"><p>${escapeHtml(t.closed)}</p></div>`,
      500,
    );
  }
  return new Response(null, {
    status: 303,
    headers: { Location: location, "Referrer-Policy": "no-referrer" },
  });
});
