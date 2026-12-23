# Transactional email (YKPAY plan item 16)

Donation email goes through an outbox table (`emailOutbox`) and Resend.

## How a mail is made

1. The mutation that changes a payment (`applyTransaction`) or raises a staff
   alert (`insertStaffAlert`) inserts the outbox row **in the same step**
   (`enqueueEmail`, `convex/email/outbox.ts`). Its `dedupeKey`
   (`convex/lib/emailRules.ts`) allows one mail per event: `paid:<donation>`,
   `refund:<donation>:<refunded total>`, `void:<donation>`,
   `staff_alert:<alert>`. Applying the same payment twice makes one row.
2. `convex/email/send.ts` (`sendOne`) claims the row, sends it, and records the
   result. It runs in its own action, so a failed or slow mail never undoes or
   holds up the payment change.
3. A cron (`send queued email`, every 5 minutes) hands due rows to the sender:
   rows that waited for `EMAIL_MODE`, lost retries, and rows whose sender died
   while `sending`.

## Retries

Each try has a 10-second timeout. A timeout, network error, 429, 5xx or a
concurrent request with the same key is retried after 1 min, 5 min, 15 min,
1 h, 3 h and 6 h; after the seventh try the row is `failed` (staff see it on
the admin, plan item 17). Any other refusal fails at once. Every try of a row
sends the same mail under the same `Idempotency-Key` (`ykpay-outbox/<row id>`),
and all tries fall inside Resend's 24-hour key window, so a retry can't send
twice. (Resend's idempotency behaviour is as remembered, not re-checked
against its current docs.)

When a donor's email fails for good, staff get an `email_failed` alert (one
open per donation and cause). A failed staff email raises none. On
`/admin/donation-alerts`, "Send again" puts a failed row back in the queue
from its first try (`finance/alerts:resendFailedEmail`), under a new
`Idempotency-Key` (`…/<row id>/<n>`), so Resend sends it rather than
repeating its old answer.

## Rows that waited

Rows wait while `EMAIL_MODE` is missing. When it is set, a donor email about
something more than 7 days old is `skipped` (`too_old`), so turning email on
late doesn't send a pile of old receipts; one that staff send again goes
whatever its age. A staff email whose alert is already handled is `skipped`
(`alert_resolved`).

## Settings (`convex/email/settings.ts`)

| `EMAIL_MODE` | What happens                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------- |
| missing      | Nothing is sent; rows stay `queued` until a mode is set.                                                                |
| `fake`       | Nothing is sent; the mail is kept on the row (`keptSubject`, `keptText`, state `kept`). Refused on the live deployment. |
| `test`       | Sent only to `EMAIL_ALLOWED_TO`; anything else is `skipped`.                                                            |
| `live`       | Sent.                                                                                                                   |

`test` and `live` also need `RESEND_API_KEY` and `EMAIL_FROM`, or rows wait.
Staff alerts go to `EMAIL_STAFF_ADDRESS`; while it is missing they wait.
Never set the Resend key from an agent session.

## Privacy (R6)

The address is read at send time from the donation or the settings and is
never copied onto the row. Bodies greet the donor by name (escaped in the
HTML) but hold no email or phone; with `EMAIL_MODE=fake` the kept mail on the
row therefore holds the name, like the donation row it comes from (local
backend only). Logs (`EMAIL_FAILED`) carry the row ID, kind and a short code
only.

## Templates (`convex/email/templates.ts`)

Seven donor templates, each in English and Arabic, as HTML and plain text:
`receipt`, `monthly_started`, `renewal_receipt`, `renewal_failed`, `stopped`,
`refund` (also used for a voided payment) and `manage_link`. A mail goes in
the language the donor used on the form (`donations.language`).

- Receipts show the amount, date and time (Cairo), payment method, our
  reference and the charity's name, and say they are a donation receipt, not
  an official tax one.
- Arabic is right-to-left in the mail's own markup (`dir="rtl"`, `lang="ar"`
  on the document and every table, `align` from the direction).
- Every value in the HTML goes through `escapeHtml`; the donor's name is the
  only donor-typed text, and one that holds a link, an email address or more
  than 60 characters is left out of the greeting. A manage link is used only when it is http(s).
- The monthly templates (`monthly_started`, `renewal_receipt`,
  `renewal_failed`, `manage_link`) carry the gift's private link
  (`/api/donate/manage?token=…`, YKPAY-17). `claim` makes it when it builds
  the mail (`convex/donations/manageLinks.ts`): the token is an HMAC of the
  outbox row's ID under `DONATION_START_SECRET`, so every try sends the same
  mail, and only its SHA-256 is stored (`donorManageTokens`; 35 days for a
  receipt, 24 hours for a requested link). The link opens on
  `DONOR_SITE_URL` (optional, https or a local http address; default
  https://eg.yallakafala.org). A mail kept by `EMAIL_MODE=fake` has the
  token replaced with `hidden`; `donations/manage:fakeLink` makes it again
  for local testing. Without the secret the monthly mails tell the donor to
  reply or write to info@yallakafala.org, and a `manage_link` row fails
  with `no_manage_link`.
- A mail about a test or fake payment says so (subject, banner and note).

`renewal_failed` rows are queued by applyTransaction when a declined renewal
makes a gift `payment_failed` (YKPAY-19, `enqueueRenewalFailedEmail`): one
per failure period, keyed by the gift's last successful payment
(`renewalFailedEmailKey`). `manage_link` rows are queued by "Email me a new
link" on the donor page (`donations/manage:requestLink`, YKPAY-17), one per
monthly gift of the address. `stopped` rows are queued when Paymob has
confirmed a stop and the gift ends (`enqueueGiftStoppedEmail`, YKPAY-18),
once per gift (`stoppedEmailKey`); a gift replaced by a changed amount or
card gets none.

**Preview:** `/admin/email-preview` (finance only, `email/preview:templates`)
shows every template in both languages with made-up data, at phone and
desktop width, with the plain-text version. The live deployment answers "not
available".
