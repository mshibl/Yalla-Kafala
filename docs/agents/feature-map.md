# Feature map

What a person can do on Yallakafala, as the flows the bug sweep walks
(`pnpm bug-sweep`, `docs/bug-council.md`). Each `###` heading is one flow; the
`Route` line is the path after the language prefix (every public flow is walked
in English `/en/…` and in Arabic `/ar/…`; `/admin` has no prefix). The agent
gives each flow one result: `pass`, `fail`, `blocked` or `not reached`.

How the council copy of the site differs from the real one (see
`docs/design-council.md`, "The test-only login and the demo data"): it runs on a
throwaway local backend with invented rows, the admin area opens through a
test-only login instead of Clerk, and nothing reaches UploadThing, Facebook,
EmailOctopus or Google. Flows that need one of those are listed under "Not
covered" at the end, not as flows, so they don't count as failures.

Keep this file current: a new page or form is a new flow. The groups of the
sweep take their flows from the `##` heading (`scripts/lib/browserHunt.ts`
`GROUP_FLOWS`); a unit test fails when a flow fits no group.

## Public visitor: learn

### Home page

- **Route**: `/`
- The hero (headline, "Start your kafala journey" and "What is kafala?" buttons, the trust
  list with the GuideStar badge, the picture carousel), the impact numbers, the
  featured blogs (up to three cards and a "see all" link), the mission, the FAQ
  list and the Facebook posts all show content (the demo has 3 carousel
  pictures, 4 posts). The home page has no donate band and no "make a
  difference" cards any more.
- The header's links and the footer's links go to the pages below. On a laptop
  the header also has a "Start kafala" link to the steps.

### What is Kafala

- **Route**: `/what-is-kafala`
- The explanation page shows; its links to the steps and the donate page work.

### Kafala steps

- **Route**: `/kafala-steps`
- Every step is shown in order, with the list of required documents; the page
  reads correctly at 360 px. Its "meeting" button opens an email (checked, not
  followed) and its FAQs link works.

### Our team

- **Route**: `/who-we-are`
- The founder, the team and the board members show, with pictures. The demo has published
  board members and advisors for Egypt and the USA, and one unpublished member
  that must not show.

### Our story, vision, mission and values

- **Route**: `/vision-mission`
- Our Story comes first, then the vision, the mission and the values.

### Beit Sagheer

- **Route**: `/beit-sagheer`
- The sections show; "back to top" works.

### Activities and milestones

- **Route**: `/activities-and-milestones`

### Fatwa

- **Route**: `/fatwa`
- The page shows; its document link is present (the PDF itself is on another
  site and is not followed).

### YK Gala

- **Route**: `/yk-gala`

## Public visitor: stories

### Blog list

- **Route**: `/kafala-blogs`
- The published blogs show as cards (4 in the demo are published and 1 is a
  draft that must not show). Which blogs are featured is not marked here: it
  decides which ones the home page shows.

### Read a blog

- **Route**: `/kafala-blogs/{id}`
- Opened from a card: the title, picture and text show, in the page's language.

### Article list

- **Route**: `/kafala-articles`
- The published articles show as cards.

### Read an article

- **Route**: `/kafala-articles/{id}`

### FAQs

- **Route**: `/faqs`
- Only published questions show; each opens and closes. A search box filters
  them (and says how many match, or that none do); a long list starts with the
  first twelve and a "show all" button.

### Resources list

- **Route**: `/resources`
- The demo has two resources, as cards. Each card opens the resource's own
  link (a PDF under `/docs/`) in a new tab; there is no "copy link" button any
  more.

### Open a resource

- **Route**: `/resources/annual-report-2024-25`
- A resource's address does not show a page: it sends the visitor on to the
  resource's link (the PDF opens). An unknown slug shows the "not found" page.
  The demo's slugs are `annual-report-2024-25` and `dar-ifta-fatwa-source`.

## Public visitor: support

### Donate page

- **Route**: `/donate`
- The two ways to donate show (online, and in Egypt: the "jump to Egypt" link
  scrolls to its section); the online donate button opens the donation page of another site (the
  link is checked, not followed); the link to the resources page works.
- On the Egypt site, while online donations are open (Convex
  `donations/status:publicStatus`, read in the browser: `PAYMOB_MODE` set and
  `DONATIONS_OPEN` on), the "Donate in Egypt" block starts with the donate form:
  a "One time" / "Monthly" choice, amount buttons (100, 250, 500, 1,000 EGP)
  or a typed amount, name, email, mobile number and a consent box, then
  "Other ways to give" above the three account numbers. Choosing Monthly shows
  a note: card only, the amount charged today and every 30 days, stop any
  time from the link in the receipt email, and "choose One time" to give by
  wallet; the button reads "Donate 250 EGP monthly". Each wrong field shows its own message
  beside it and keeps what was typed (no amount, under 5 EGP, not whole pounds,
  name, email, phone, consent unticked); refusals from the server (closed, too
  many attempts, unavailable, being prepared, already paid, monthly by card
  only) show beside the
  button. A valid form goes to the checkout (the fake Paymob page with
  `PAYMOB_MODE=fake`). The US site's "Donate in Egypt" block shows a "Donate in
  EGP" link to the Egypt form instead.
- While donations are closed (the council copy, which sets no `PAYMOB_MODE`),
  neither shows and the page looks as it did before online donations.

### Donation result

- **Route**: `/donate/thank-you` (reached from Paymob's checkout through
  `/api/donate/return`, which keeps the donation's reference in an HTTP-only
  cookie and redirects here with a clean address)
- Shows what our backend says, never what is in the address: "Thank you"
  with the amount once the payment is received; "Confirming your payment"
  while it isn't yet, then "still being confirmed" with a receipt to follow;
  "wasn't completed" with a "Try again" link to the donate form, only after
  several checks in a row say so; that the money was returned, for a refunded
  or voided donation; and, with no donation cookie, "We couldn't find a recent donation". Adding
  `?success=true` or anything else to the address changes nothing.
- Not indexed and not in the sitemap. One `donation_completed` event
  (PostHog) and one `Donate` event (Meta pixel), with amount and kind only,
  the first time a received donation shows; a reload sends none.

### Donor page (monthly gift)

- **Route**: `/donate/manage` (reached from the private link in a monthly
  gift email, `/api/donate/manage?token=…`, which swaps the link for an
  HTTP-only cookie and redirects here with a clean address, in the gift's
  language). Locally, with `EMAIL_MODE=fake` the kept mail hides the link;
  `npx convex run donations/manage:fakeLink '{"outboxId":"…"}'` gives it.
- With a link that opened: "Your monthly gift" with its state (Starting,
  Active, Last payment didn't go through, Stopping, Stopped), the amount a
  month, the next payment date (a date, no time), the card's last four
  digits, the start date, up to six last payments (date, amount, status),
  the donor's name, email and mobile number (masked in bug reports), and a
  contact note. A test gift says so. Opening the link or the page changes
  nothing; the page closes after two hours.
- An Active or Last-payment-didn't-go-through gift shows "Change your gift"
  and "Stop your gift". Change: "New monthly amount (EGP)" with "Change
  amount", and "Use a new card"; the text says the first payment on the
  new gift is taken now and the current gift stops once it goes through.
  Either opens Paymob's checkout (fake locally) for a new monthly gift; the
  same amount says "That's your current amount". A second change while one
  waits for payment is refused ("already waiting for payment"). After the
  new gift is paid, the same link shows the new gift; unpaid, the old gift
  is unchanged. Stop: "Stop my monthly gift", then "Are you sure…" with
  "Yes, stop it" / "Keep my gift". The badge turns "Stopping" with "We're
  stopping your gift…" until Paymob confirms, then "Stopped" with "Your
  monthly gift has stopped…" and a "stopped" email (the page looks again
  every 10 seconds for two minutes). A stop not confirmed after an hour
  raises a "Stop overdue" alert.
- An expired, wrong or malformed link: "This link has expired or isn't
  valid" with "Email me a new link". With no link at all: "Open your
  monthly gift" with the same form. The form answers the same for any valid
  address ("If this address has a monthly gift, we've emailed a new
  link…", the link lasts 24 hours), says "Enter a valid email address" for
  a wrong one, and "Too many requests" past 3 requests per email or 10 per
  connection in an hour.
- One gift's page never shows another gift. Not indexed and not in the
  sitemap; no analytics event.

### Donate now dialog

- **Route**: `/`
- The header's "Donate Now" button (on a phone, "Donate") opens a dialog with
  three options (card or bank, stock, in Egypt) and closes it. The hero has no
  donate button any more.

### Stock donation

- **Route**: `/stock-donation`

### Partnerships

- **Route**: `/partnerships`

### Newsletter sign-up

- **Route**: `/`
- The newsletter pop-over opens, rejects an empty or invalid email with a
  message, and accepts a valid one. In the council copy EmailOctopus is not
  reachable, so an error toast after a valid email is expected and is not a bug;
  a crash, a frozen button or no message at all is.

### Volunteer and brochure links

- **Route**: `/`
- The volunteer-form and brochure links in the footer and header are present
  with a real address (they leave the site and are not followed).

## Public visitor: language and layout

### Switch to Arabic and back

- **Route**: `/`
- The language switcher changes the page to Arabic (right to left) and back to
  English, staying on the same page.

### Arabic page keeps its place

- **Route**: `/kafala-steps`
- Switching language on an inner page opens the same page in the other
  language; the header, footer and cards line up right to left.

### Mobile menu

- **Route**: `/`
- At 360 px the menu button opens the navigation, every link works, and the
  menu closes after a choice. No horizontal scroll on any page.

### Footer links

- **Route**: `/`
- Quick links, contact details and social links are present and the quick
  links open the right pages.

### Old links redirect

- **Route**: `/about-us`
- `/about-us`, `/adoption-steps` and `/kafala-stories` end on the page that
  replaced them.

### Unknown page

- **Route**: `/no-such-page`
- A page that doesn't exist shows a "not found" page, not a blank or error
  screen. (The app has no page of its own for it: it is the framework's plain 404. A missing link back is a design finding, not a failure.)

## Admin: stories and FAQs

### Admin sign-in

- **Route**: `/admin/login`
- A visitor who isn't signed in who opens `/admin/blogs` is sent to the login
  page. In the council copy the login page has one link, "Sign in as the test
  admin", which opens the dashboard.

### Dashboard

- **Route**: `/admin`
- The dashboard shows its welcome text and the side menu with every section.
  (The "Sync Facebook posts" button needs Facebook: see "Not covered".)

### Blog list

- **Route**: `/admin/blogs`
- Blogs and articles show with their published and featured state, including
  the draft.

### Edit a blog

- **Route**: `/admin/blogs`
- Open a blog, change its title and text (the rich-text editor), save: the
  public blog page shows the change. Don't replace the picture.

### Publish and feature a blog

- **Route**: `/admin/blogs`
- Switch a blog's published or featured state: the public list follows.

### Delete a blog

- **Route**: `/admin/blogs`
- Delete a blog after confirming: it leaves the admin and the public list.

### FAQ list

- **Route**: `/admin/faqs`
- All questions show, with their published and featured state, including the
  draft.

### Add an FAQ

- **Route**: `/admin/faqs`
- A new question with its English and Arabic text appears in the admin; when
  published it appears on the public FAQ page. An empty form is refused with a
  message.

### Edit an FAQ

- **Route**: `/admin/faqs`

### Delete an FAQ

- **Route**: `/admin/faqs`

### Sign out

- **Route**: `/admin`
- "Sign out" returns to the login page; `/admin/blogs` is closed again.

## Admin: site content

### Board member list

- **Route**: `/admin/board-members`
- Members and advisors show with their country and published state.

### Edit a board member

- **Route**: `/admin/board-members`
- Change a name or biography (English and Arabic) and save: the Who we are page
  shows the change. Don't replace the picture.

### Delete a board member

- **Route**: `/admin/board-members`

### Carousel list

- **Route**: `/admin/carousel`
- The three demo pictures show in their order with their captions.

### Edit a carousel caption

- **Route**: `/admin/carousel`
- Change a caption or the order and save: the home page carousel follows. Don't
  replace the picture.

### Resource list

- **Route**: `/admin/resources`
- The two demo resources show with their links.

### Edit a resource

- **Route**: `/admin/resources`
- Change a resource's name and save: the public Resources page follows. Don't
  replace the file.

### Donation list (finance only)

- **Route**: `/admin/donations`
- The test admin has the finance role, so "Donations", "Monthly gifts",
  "Donation alerts" and "Email preview" show in the menu (an account without
  the role sees none of them, and the server refuses it anyway). The council
  copy sets no `PAYMOB_MODE`, so a banner says donations are unavailable on
  this backend, and the list says "No donations match".
- The date, state, kind, method and mode filters and the email or reference
  search change the list without an error. "Export CSV" downloads a file with
  only the header row. Don't judge the totals: there are no donation rows.
- A donation's detail holds the "Refund" form (amount typed twice, a reason,
  and for a monthly payment "Stop the monthly gift too?") and, for a monthly
  payment, "Stop monthly gift". With no donation rows neither can be reached.

### Monthly gift list (finance only)

- **Route**: `/admin/monthly-gifts`
- The same banner; the date, state and mode filters and the search work and
  the list says "No monthly gifts match". "Export CSV" downloads a header row.
  A gift's detail holds "Stop monthly gift" (asks to confirm first).

### Donation alerts (finance only)

- **Route**: `/admin/donation-alerts`
- "Open" and "Handled" switch the alert list ("No open alerts", "No handled
  alerts"); the failed-email list says "No failed emails", and each row has
  "Send again". With an alert,
  "Mark handled" asks for a note, refuses an empty one, and moves the alert
  to "Handled" with the note.

## Not covered by the sweep

Known gaps of the council copy. Agents don't walk these, and the score doesn't
count them:

- Clerk sign-in, sign-up and the Clerk user menu (the test login replaces them).
- Every upload (the pictures and files of blogs, board members, the carousel
  and resources): UploadThing is not reachable, so the "add" forms that need a
  file can't be completed.
- "Sync Facebook posts" on the dashboard and the live Facebook feed.
- A successful newsletter sign-up (EmailOctopus), the donation sites, the
  volunteer form, the social pages and the Google Maps and Meet links.
- Sending anything by email, and the sitemap and robots files.
- The fake Paymob checkout page (`/paymob/fake-checkout` on the Convex site,
  not the Next site): it answers only with `PAYMOB_MODE=fake` and is driven
  by `pnpm paymob:simulate` (`convex/paymob/README.md`).
