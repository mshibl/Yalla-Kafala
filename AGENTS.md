## Bug reporter

The shared bug reporter (Cmd/Ctrl+B on every page, except while typing, plus a button on `/admin`) sends masked reports to the bug tracker in the client portal; its public key and endpoint are in `src/lib/bug-reporter/settings.ts`. A screen that shows a person's name, email, phone or address outside an input gets `data-bug-mask`. Details: `docs/bug-reporter.md`.

## Councils (design council, bug sweep, bug council)

Three tools drive a browser against a throwaway local copy of the site: `pnpm design-council` (screenshots scored by a panel of models), `pnpm bug-sweep` (browser agents walk the flows in `docs/agents/feature-map.md`) and `pnpm bug-council` (fix-and-sweep loop on top of the sweep). Details: `docs/design-council.md`, `docs/bug-council.md` and the skills in `.claude/skills/`.

- Start them **only when the owner asks**, in that session. Never during feature work, and never to verify a change you made.
- Feature work runs the fast checks only, with no browser: `pnpm check:ticket` (format, lint, typecheck). `pnpm check:dev` adds the build, `pnpm check:main` the tests; when to run each is in the owner's `~/.claude/CLAUDE.md`.
- Never point them at production. They start their own local Convex backend and a build in council test mode (`NEXT_PUBLIC_COUNCIL_TEST_MODE`, refused on any non-local Convex URL); never set that flag in a deploy.
- `--dry-run` on `pnpm design-council` and `pnpm bug-sweep` prints the plan and starts nothing.
- Bugs the sweep files live in `reports/bugs/bugs.json` (`pnpm -s bug-tracker …`, keys `YKBUGS-n`), git-ignored.

## Donations: settings and the finance role

Donation settings (`PAYMOB_MODE`, keys, `DONATIONS_OPEN`) live in `convex/donations/settings.ts`; every donation admin function calls `requireFinance` (`convex/lib/finance.ts`). Granting the role and the settings table: `docs/finance-role.md`.

The finance admin pages are `/admin/donations`, `/admin/monthly-gifts` and `/admin/donation-alerts` (`src/components/Admin/Donations/`, `MonthlyGifts/`, `DonationAlerts/`), backed by `convex/finance/` (`donations.ts`, `monthlyGifts.ts`, `alerts.ts`, `exports.ts`; shared indexed queries in `adminRows.ts`). Lists are paged through an index, never a whole table. Totals and CSV exports count only `countedMode` rows (`convex/lib/adminExport.ts`: `live` on the live deployment, else the backend's own mode), every CSV cell goes through `csvCell` (formulas neutralised), and each export and each alert marked handled is written to `donationAudit`.

Donation tables are in `convex/schema.ts`. Amounts are whole piastres stored as `bigint` (`v.int64()`, helpers in `convex/lib/money.ts`); pounds only on screen. Every state change goes through the pure rules in `convex/lib/donationRules.ts` and `convex/lib/monthlyGiftRules.ts`.

Every call to Paymob goes through `getPaymobClient` in `convex/paymob/` (`client.ts`); only that folder may name a Paymob address (lint rule `paymob/only-in-paymob-folder`, `pnpm lint` covers `src`, `convex` and `scripts`). Every call has a timeout; reads are retried, while the POSTs that start a payment or subscription, refund, cancel or create the plan are sent once and read back after a timeout, never resent (R4). Monthly gifts use one shared 30-day plan per mode (`paymobPlans`, the mode in its name); a plan, subscription or transaction without this mode's integration ID, or a plan or subscription we didn't create, is refused with `NOT_OURS` (R7). Errors carry a code only.

A donation starts only through `POST /api/donate/start` (`src/app/api/donate/start/route.ts`), which calls `donations/start:startDonation` with the shared secret `DONATION_START_SECRET`. The action saves the `pending` row before it calls Paymob; the form's one-time key returns the same checkout, and a row whose checkout timed out is closed to new use (still looked up). Form rules, message codes and limits: `convex/lib/donationStart.ts`; the English and Arabic messages: `src/lib/donations/startMessages.ts`. The form is `src/components/DonatePage/DonateForm.tsx` (Egypt site; the US site links to it); the pre-rendered page asks `donations/status:publicStatus` from the browser and shows nothing new while donations are closed.

Paymob's callbacks (`convex/paymob/webhook.ts`, routes in `convex/http.ts`) are hints (R1): a bad HMAC gets 403 with nothing written; a verified one stores only its IDs in `paymobEvents`, and `convex/paymob/process.ts` reads the transaction back from Paymob. Only `applyTransaction` (`convex/donations/applyTransaction.ts`) may write a paid, refunded or voided donation; never log or store a callback body. Details: `convex/paymob/README.md`.

With `PAYMOB_MODE=fake` (local backend only; live refuses it), `getPaymobClient` returns the fake Paymob (`convex/paymob/fake.ts`): no network call, state in the `paymobFake*` tables, a fake checkout page on the Convex site, and signed callbacks to our own routes. `pnpm paymob:simulate` plays renewals, dashboard refunds and lost, repeated, delayed or reordered callbacks. Every command: `convex/paymob/README.md`.

Transactional email goes through the `emailOutbox` table and Resend (`convex/email/`). A row is inserted in the same mutation as the payment change or staff alert that causes it (`enqueueEmail`, `enqueueDonationEmail`, `insertStaffAlert`; raise every staff alert through `insertStaffAlert`), with a key that allows one mail per event; `convex/email/send.ts` sends it later with a timeout, retries and Resend's idempotency key, so email never blocks a payment. `EMAIL_MODE`: `fake` keeps mail on the row, `test` sends only to `EMAIL_ALLOWED_TO`, `live` sends, missing sends nothing and rows wait. Staff alerts go to `EMAIL_STAFF_ADDRESS`. Never log an address or a body; never set the Resend key. Donor mail comes from the English and Arabic templates in `convex/email/templates.ts` (HTML and plain text, every value escaped with `escapeHtml`); finance users preview them at `/admin/email-preview` (refused on the live deployment). Details: `convex/email/README.md`.

Donors have no account: monthly mails carry a private link to the donor page (`/api/donate/manage?token=…`, swapped for an HTTP-only session cookie, then a clean `/{locale}/donate/manage` that reads `/api/donate/manage/view`). Links and sessions are stored only as SHA-256 hashes (`donorManageTokens`), each reads one gift, and a token never goes in a log, a page address or a kept fake mail. Functions: `convex/donations/manage.ts`; rules: `convex/lib/manageLink.ts`.
