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
never copied onto the row. Bodies hold no donor name, email or phone. Logs
(`EMAIL_FAILED`) carry the row ID, kind and a short code only.

The wording in `convex/email/content.ts` is a working version; YKPAY-15 brings
the real English and Arabic templates.
