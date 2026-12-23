# Paymob

Every call to Paymob goes through `getPaymobClient` (`client.ts`). Which
client answers depends on `PAYMOB_MODE` (`convex/donations/settings.ts`):

| Mode            | Client    | Network                               |
| --------------- | --------- | ------------------------------------- |
| missing/unknown | none      | donations unavailable, never the fake |
| `fake`          | `fake.ts` | none: state in Convex tables          |
| `test`, `live`  | `real.ts` | Paymob, with that mode's keys         |

The live deployment (`LIVE_CONVEX_DEPLOYMENTS` or
`DONATIONS_LIVE_DEPLOYMENT=1`) refuses `fake` and `test`, so donations are
unavailable there in those modes. A cloud deployment we don't know counts as
live: a new test backend is added to `TEST_CONVEX_DEPLOYMENTS` or gets
`DONATIONS_TEST_DEPLOYMENT=1`.

## The fake Paymob (YKPAY-8)

Use it on the local anonymous backend only:

```sh
npx convex env set PAYMOB_MODE fake
npx convex env set DONATIONS_OPEN true
```

No Paymob key is needed or read in fake mode.

- **Mode guard** (`fakeState.ts`): every fake function, the checkout page and
  every simulate command starts with `assertFakeMode` / `isFakeMode`. Outside
  fake mode they throw `PAYMOB_FAKE_ONLY` (the page answers 404).
- **Client** (`fake.ts`): the same `PaymobClient` interface as `real.ts`.
  It makes no network call. It keeps no donor detail: the donor passed in is
  dropped. IDs are integers from 100000001; the integrations are 9000001
  (card), 9000002 (wallet) and 9000003 (MOTO); the plan is 9000000.
- **Tables** (`schema.ts`, `paymobFake*`): the state row (with the
  callback secret), intentions, transactions, subscriptions, queued callbacks,
  client calls and queued failures. They hold IDs, states and amounts only.
- **Checkout page** (`fakeCheckout.ts`, routed in `convex/http.ts`):
  `GET /paymob/fake-checkout` on the Convex site, where `checkoutUrl`
  points. English and Arabic (`?lang=ar`). Pay or decline by card or
  wallet, or leave. Pay and decline send the donor back to the
  `redirectionUrl` with a signed, Paymob-like query. Leave sends nothing to
  our site, like an abandoned checkout. A second press charges nothing.
- **Callbacks** (`fakeCallbacks.ts`, `fakeDelivery.ts`): each event queues
  a callback holding a snapshot (no body, no HMAC). It is signed when sent
  and posted to this deployment's own routes (`/paymob/transaction`,
  `/paymob/subscription`), so the real route checks it. The callback
  secret is random per deployment and kept in `paymobFakeState`, never in
  the source. `callbackSecret.ts` hands the routes the secret to check with.
  A delivery the route doesn't answer with 200 is marked `failed`.

## Callbacks (YKPAY-10)

`webhook.ts`, routed in `convex/http.ts`: `POST /paymob/transaction` and
`POST /paymob/subscription` on the Convex site.

- Over 64 KB: 413. A missing or wrong HMAC, or donations unavailable: 403.
  Nothing is written in either case. Otherwise 200.
- Only the IDs the HMAC covers are stored, in `paymobEvents`: the
  transaction and order IDs, or the subscription ID and trigger. The body is
  never logged or stored, and its amount and success flag are never used.
- `process.ts` reads the transaction (or subscription) back from Paymob and
  hands what it read to `applyTransaction`
  (`convex/donations/applyTransaction.ts`), the only writer of a paid,
  refunded or voided donation. A refund or void callback reads the paid
  transaction and applies its totals.
- A failed read-back is tried again after 30 s, 2 min, 10 min, 1 h and 6 h,
  then given up with a `read_back_failed` alert.
- A wrong amount or currency, a second payment or a mode mismatch is
  recorded in `donationAudit`, flagged on the donation (`flag`) and alerted;
  a payment matching no donation stays `unmatched` and is alerted. Alerts are
  `staffAlerts` rows (YKPAY-14 emails them).
- A subscription callback reads the subscription back and hands it to
  `convex/donations/monthly.ts` (below).

## Monthly gifts (YKPAY-16)

- `/api/donate/start` with `frequency: "monthly"` (card only; `method:
"wallet"` is refused with `MONTHLY_CARD_ONLY`) saves a `monthlyGifts` row
  (`pending`) and its first donation (`monthly_first`), then calls
  `startSubscription` on this mode's one shared plan. `ensurePlan` finds or
  creates it; `plans.ts` `savePlan` keeps one row per mode in `paymobPlans`
  even when two starts race (it returns the row already saved). In real
  mode the losing start may leave a second, unused plan on Paymob.
- The first payment settles like any donation. Paid, it makes the gift
  `active`; if no subscription is linked 10 minutes later, `checkLink` asks
  Paymob for the subscription of the first payment's transaction ID (tries
  again after 30 min and 3 h), and alerts (`mismatch`) only if that fails.
- A subscription is linked to its gift by `initial_transaction`, else by
  the oldest transaction it lists (U3, unchecked against real Paymob).
  Every subscription callback then reads ALL its transactions and applies
  each through `applyTransaction` with the gift: one no donation has yet
  becomes a `monthly_renewal` donation at the gift's amount, so a different
  charge is flagged (R3, U2 unchecked). Callbacks in any order give the same
  result. A repeat subscription callback that comes while the first is being
  processed reads the subscription again a minute later.
- A renewal's transaction callback that comes before its subscription is
  read waits (`AWAITS_SUBSCRIPTION`, retried on the read-back timings) and
  is alerted as `unmatched_payment` only if no subscription read claims it.
- A subscription for an ended gift is cancelled at once and alerted
  (`subscription_for_stopped_gift`); its charges are still recorded (and
  alerted as `charge_after_stop`). An unconfirmed cancel is tried again
  after 5 min, 1 h and 6 h, then alerted (`stop_overdue`).
- A subscription for a gift that is `stopping` (the donor asked before it
  was linked) is linked and cancelled at once, with no alert: the stop's
  own tries carry on from there.
- A live subscription no gift knows is alerted once (`unknown_subscription`).

## Stopping and changing a gift (YKPAY-18)

- One function stops a gift: `requestGiftStop` in
  `convex/donations/stop.ts`, used by the donor page
  (`donations/manage:stop`) and, from YKPAY-22, the admin. The gift is
  `stopping` until Paymob confirms; only then `ended`, with the donor's
  `stopped` email (none for a replaced gift). Pressing twice changes
  nothing more.
- Each try calls `cancel` (which reads the subscription first, so it is
  never resent once cancelled). A gift paid but not linked yet is looked up
  by its first payment. Unconfirmed tries repeat after 1, 4, 10, 15 and
  30 min, 1 h and 3 h, then every 6 h until confirmed; after an hour one
  `stop_overdue` alert (`stop_not_confirmed`) is raised.
- Change amount or card (`donations/start:startChange`): U12 is unproved
  (YKPAY-3), so it starts a new monthly gift (`replacesGiftId`) whose first
  payment is taken now. Only when that payment is paid is the old gift
  stopped (reason `replaced`); unpaid, the old gift is untouched. A charge
  on the old gift after that is recorded and alerted as
  `charge_after_stop`, offered for refund on the alerts page. A second paid
  replacement of the same gift is alerted (`other`,
  `second_replacement_paid`).

## Failed renewals and the daily monthly check (YKPAY-19)

- A declined renewal makes the gift `payment_failed` and queues the donor's
  `renewal_failed` email (`enqueueRenewalFailedEmail`), one per failure
  period: the outbox key holds the gift's last successful payment time, so
  Paymob's retries before the next success send nothing more. The email
  promises no retry date (U6). A later successful renewal makes the gift
  `active` again. The email's private link comes from YKPAY-17; until then
  the template tells the donor how to reach us.
- Reading a subscription (its callback, or the daily check) also fixes
  differences: cancelled on Paymob and live here ends the gift (stop reason
  `paymob`, alert `mismatch` `canceled_on_paymob`); suspended on Paymob and
  active here makes it `payment_failed` (alert `suspended_on_paymob`; a later
  payment restores it, since Paymob can resume a suspended subscription);
  active or suspended on Paymob and ended here is cancelled again and alerted
  (`subscription_for_stopped_gift`).
- **Daily at 02:00 UTC** (`subscriptionCheck.ts`, `dailySubscriptionCheck`):
  lists every subscription on this mode's saved plans (`paymobPlans` rows on
  this mode's MOTO integration), keeps only those with this mode's
  integration ID (R7), and reads again each one that is live there or
  cancelled there but not ended here, plus every gift live here the listing
  didn't show. Each is synced on its own in batches of 10: payments we
  missed are applied, a stranger is linked by its first payment or alerted.
  One that fails to load is logged and tried on the next run; one Paymob says
  is missing or not ours is alerted (`subscription_unreadable:<code>`).
  A second run changes nothing.

## Expiry, lookups and the daily re-read (YKPAY-11)

Paymob calls back only on success or decline, so an abandoned checkout is
silent, and so is a lost callback. `reconcile.ts` (timings and pure rules in
`convex/lib/reconcile.ts`, scheduled in `convex/crons.ts`):

- **Every 15 minutes** (`expireDue`): each pending donation of this mode
  whose checkout expired (one hour) is looked up with Paymob, by our
  reference and then Paymob's order ID (U11). Nothing found: `expired`
  (`expireAfterLookup`, the only code that expires a donation, called only
  after a lookup that succeeded). A settled transaction goes through
  `applyTransaction`. One still in progress waits. A failed lookup never
  expires anything: it is counted on the row, tried again after 50 minutes,
  and alerted (`read_back_failed`) after 6 failures in a row. A flagged row
  waits for staff.
- **24 hours after an expiry** (`lateLookup`): looked up again; a late
  success turns it `paid` (R2).
- **Daily at 01:30 UTC** (`dailyReread`): every donation of the last 48
  hours that isn't pending or final (paid, partly refunded, failed, expired)
  is read back, then the donations of open refunds (`claimed`,
  `uncertain`). Paid rows read their own transaction (refunds made in
  Paymob's dashboard show in its totals); failed and expired ones are looked
  up. Differences are applied through `applyTransaction`.
- **Fridays at 03:00 UTC** (`dailyReread` with `paidOnly`): the paid and
  partly refunded donations of the last 30 days, so a later refund made in
  Paymob's dashboard is found even when its callback was lost. One made more
  than 30 days after the donation is found only by its callback.
- "Nothing found" is only Paymob's own 404 (`Order Not Found`,
  `Transaction Not Found`). Any other 404 is a failed lookup and expires
  nothing.

## Refunds (YKPAY-22)

`convex/finance/refunds.ts`, rules in `convex/lib/refundRules.ts`.

- `requestRefund` (finance only) checks the reason and the amount typed
  twice, then inserts a `claimed` `refunds` row in the same mutation, so
  open claims count against what is left and two refunds at once can't
  exceed the payment. Only then is `sendRefund` scheduled; it sends the
  refund once.
- Refunded: `succeeded`. Declined or a client error before sending:
  `failed`. A timeout, an unknown answer or a refund Paymob accepted but
  still calls pending: `uncertain`, never sent again. A claim with no answer
  after 10 minutes also turns `uncertain`.
- An uncertain refund is settled by reading the paid transaction's refunded
  total (`checkRefund`, after 1 min, 5 min, 15 min, 1 h, 3 h, then every
  6 h). Uncertain rows are covered oldest first by the total; 5 reads that
  don't cover it mark it `failed` with a `refund_not_seen_at_paymob` alert,
  and 3 failed reads in a row alert `refund_unsettled`. A refund accepted as
  pending has its own transaction, read too: it is `failed` only when that
  one was refused (`refund_declined_later`); after 5 reads it alerts
  `refund_still_pending` and stays open, so it can't be refunded twice.
- A total that covers more than our rows (and no claim is open) is a refund
  made in Paymob's dashboard: a `paymob_dashboard` row is recorded
  (`convex/donations/refundLedger.ts`, called by `applyTransaction`), from
  callbacks and the daily reread alike.
- When the money shows up after we gave up on a refund (`failed`, not seen)
  and the amounts are equal, that refund becomes `succeeded` and
  `refund_taken_after_failed` is alerted, instead of a second dashboard row.
- The donation's refunded amount and the refund email come only from
  `applyTransaction`. Every step goes in `donationAudit` with the staff
  member. Refunding a monthly payment can stop the gift too; staff can also
  stop a gift on its own (`stopMonthlyGift`, `requestGiftStop`).

Every job works in batches of 20, one action each, chaining the next batch;
a failure on one donation is logged (a code only) and the batch carries on.
They check that donations are available, never that they are open, so they
run while donations are closed (R8).

**Paymob's report** (`convex/finance/paymobReport.ts`,
`compareWithPaymobReport`, finance only): given the transactions report
exported from Paymob's dashboard (CSV text) and a date range, lists the
payments we have no row for and our paid rows the report doesn't have, with
counts and totals in piastres, plus matched rows whose amounts differ. Paymob
documents no API listing every payment, so this is the only way to find a
payment with no row. The report's column names, amount unit and date format
are **unchecked** until a real export exists: the mapping is
`REPORT_COLUMNS` in `convex/lib/paymobReport.ts`, and only there. The admin
screen for it comes with the admin pages (plan item 17).

## `pnpm paymob:simulate`

`scripts/paymob-simulate.ts` runs `npx convex run paymob/…` against the
local backend. It refuses a `CONVEX_DEPLOYMENT` that isn't `local:` or
`anonymous:`. `--dry-run` prints the function and arguments and runs
nothing. Amounts are in pounds (at most two decimals) and become whole
piastres before they reach Convex.

| Behaviour                            | Command                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Start a one-time checkout            | `checkout --amount 100` (prints the reference and the fake checkout page to open)                            |
| Start a monthly gift                 | `checkout --amount 100 --monthly`                                                                            |
| Pay, decline or leave, no browser    | `pay --reference <ref> [--declined \| --left] [--wallet]`                                                    |
| Renew a monthly gift                 | `renew --reference <ref>` or `--subscription <id>`                                                           |
| Fail a renewal                       | `renew-fails --reference <ref>`                                                                              |
| Renewal, subscription callback only  | add `--subscription-only` to `renew` or `renew-fails` (U4)                                                   |
| Refund from Paymob's dashboard       | `refund --reference <ref> [--amount <EGP>]` or `--transaction <id>` (default: all that is left)              |
| Cancel from Paymob's dashboard       | `cancel --reference <ref>` or `--subscription <id>`                                                          |
| Suspend or resume from the dashboard | `suspend --reference <ref>` or `resume --reference <ref>` (`--subscription <id>` works too)                  |
| A subscription no gift knows         | `stranger [--amount <EGP>]` (no callback: only the daily check finds it)                                     |
| Run the daily monthly check now      | `check-subscriptions`                                                                                        |
| Lose callbacks                       | `lose [--count <n>]`: the next n are never sent                                                              |
| Delay callbacks                      | `delay --seconds <s> [--count <n>]`                                                                          |
| Reorder callbacks                    | `hold --count <n>`, play the events, then `release --reverse` (newest first)                                 |
| Send held callbacks in order         | `release`                                                                                                    |
| Repeat a callback                    | `repeat --callback <id> [--times <n>]` (IDs from `callbacks`; a lost or held one is sent for the first time) |
| Back to normal delivery              | `send`                                                                                                       |
| Fail the client's next call          | `fail-next-call --code TEMPORARY [--method refund] [--after-effect]`                                         |
| Wrongly signed callback              | `bad-signature --reference <ref>` (prints the route's status; it must be 403)                                |
| Look at the fake                     | `state`, `callbacks`, `calls` (each takes `--limit <n>`)                                                     |

`--after-effect` makes the call act first and then lose its answer, like a
timeout after Paymob acted (R4). Starting a payment or subscription then
leaves an open intention. A refund is made, and the client answers
`uncertain`. A cancel is made, and the client answers `uncertain`.

`checkout` prints the fake checkout address, which holds the fake
intention's one-time secret. It is a fake value on the local backend only.

## Unchecked against Paymob

Shapes follow Vergelo's fake, which was never run against Paymob either:

- The query Paymob adds to the redirection URL (field names).
- The refund callback's shape (`is_refund`, `parent_transaction`).
- The subscription callback trigger names, and whether a renewal also sends a
  transaction callback (U4). The fake sends both unless `--subscription-only`.
- Whether a subscription callback carries the transaction ID (U3, U7).
- The time zone of subscription dates (U13). The fake gives UTC days.
