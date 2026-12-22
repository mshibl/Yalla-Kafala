# Bug reporter

Every page carries the shared bug reporter, which sends a masked screenshot and the technical context to the bug tracker:

- **Admin pages** (`/admin`): a compact "Report a bug" button, and the shortcut.
- **Public site** (every region and language): no button, so visitors never see it. The shortcut opens it, for the team checking the live site.

The shortcut is **Cmd+B** on a Mac and **Ctrl+B** elsewhere. It does nothing while the cursor is in a text field or the rich-text editor, where Cmd/Ctrl+B stays bold. The SDK's own shortcut can't skip text fields, so it is turned off (`shortcut={false}`) and `ReporterShortcut` in `BugReporter.tsx` handles the key. It matches the physical key, so it works on Arabic keyboard layouts too. Outside text fields it replaces the browser's own Cmd/Ctrl+B (in Firefox, the bookmarks sidebar).

The tracker and the reporter SDK are built in `mohamedar97/personal-portfolio` (the client portal, and its `packages/bug-reporter`). Hakimy, In Light and the tennis app use the same SDK.

Not to be confused with the bug sweep's local tracker (`pnpm bug-tracker`, `reports/bugs/bugs.json`, `docs/bug-council.md`): that one is git-ignored and only the councils use it.

## How the package gets here

The SDK isn't on npm yet, so it is vendored: `vendor/bug-reporter-0.1.0.tgz` is `npm pack` of `packages/bug-reporter`, the same file Hakimy and In Light ship, and `package.json` depends on it as a `file:` tarball. Vercel installs it like any package. To update it, in the portfolio repo:

```sh
cd packages/bug-reporter && npm run build && npm pack   # → bug-reporter-<version>.tgz
```

copy the tarball to `vendor/`, update the `file:` specifier, then `pnpm install`. Once it is published, replace the specifier with the package's name and version and delete `vendor/`.

## Settings

The key and the endpoint are in the code (`src/lib/bug-reporter/settings.ts`), not in environment variables:

| Setting                 | Value                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `BUG_REPORTER_KEY`      | The app's public key (`pk_live_…`, app "Yalla Kafala", prefix YK, on the portal's production tracker). It can only create reports, and only from an allowed origin |
| `BUG_REPORTER_ENDPOINT` | `https://clients.itsraafat.com/api/bugs`, the client portal's ingest URL                                                                                           |

The key is public by design (it ships in the browser bundle). To rotate it, rotate it in the portal's `/admin/settings/bug-tracker` and update `BUG_REPORTER_KEY`.

`LazyBugReporter` loads the reporter after hydration, outside every route's first-load JS. The environment comes from `VERCEL_ENV` (else `NODE_ENV`), the commit from `VERCEL_GIT_COMMIT_SHA`. It follows `<html lang dir>`, so it speaks Arabic right to left on `/ar` pages.

Code: `src/lib/bug-reporter/settings.ts`, `src/lib/bug-reporter/scrub.ts`, `src/components/BugReporter/`; rendered in `src/app/[region]/[locale]/layout.tsx` (no button) and `src/app/admin/layout.tsx` (button).

## Privacy

Visitors' names, emails, phones and addresses (contact, newsletter, volunteer and donation forms) may not reach a report. In layers:

1. **Masks.** Every input, textarea and select is masked (`privacy.maskAllInputs`), and so is the Clerk account button and everything with `data-bug-mask` (painted black, never cloned).
2. **`scrubBugReport`** (the `beforeSend`): denied fields (`DENIED_FIELDS`: email, phone, first, last and full name, address…) become `[Filtered]` at any depth; URLs and navigation breadcrumbs lose their query and fragment; a click breadcrumb keeps the element but never its text.
3. The SDK's own redaction (tokens, card numbers, emails) in the browser, and the tracker's again on the server.

**Masking checklist for a new screen:** does it show a person's name, email, phone or address outside an input (an admin list of subscribers or applicants, a thank-you screen echoing the form)? Then `data-bug-mask` on the element.

**The donation admin** (finance users only: `/admin/donations`, `/admin/monthly-gifts`, `/admin/donation-alerts`) shows donors' names, emails and phones in its lists and detail panels. Each one is wrapped in `Personal` (`src/components/Admin/Donations/shared.tsx`), which adds `data-bug-mask`; so is the note staff write when they mark an alert handled, since it may name a donor. References, amounts, states and Paymob IDs are not masked. A new donor field on these pages goes through `Personal` too. The CSV export is a download, never on screen, so the reporter can't see it.

The donor page for a monthly gift (`/donate/manage`, `src/components/DonorManage`) shows the donor's name, email and phone: each carries `data-bug-mask` (and `ph-no-capture`, which keeps them out of PostHog's autocapture and recordings).

**Privacy review** (still to do on the live site): fill the contact, newsletter and donation forms, open the reporter, and check the preview _and the stored screenshot in the tracker_ show black where the data was; check the report's console, breadcrumbs, URL and metadata in the tracker hold no name, phone or email.

## Registration

The app was registered on the portal's production tracker (Convex `astute-kiwi-914`) on 14 Dec 2026, from the portfolio repo:

```sh
npx convex run --prod bugs/admin:registerAppInternal '{"name":"Yalla Kafala","slug":"yalla-kafala","keyPrefix":"YK",
  "surfaces":["web"],"repos":[{"surface":"web","owner":"mshibl","repo":"Yalla-Kafala"}],
  "allowedOrigins":["https://yallakafala.org","https://www.yallakafala.org","https://eg.yallakafala.org","https://us.yallakafala.org","http://localhost:3000"]}'
```

Vercel preview URLs are not allowed origins, so the reporter on a preview is refused. Add them in the portal's `/admin/settings/bug-tracker` if previews should report too. A new domain for the site needs adding there as well.
