# The finance role and donation settings

## Finance role

Being signed in to `/admin` is not enough to see donors or refund money. The
donation admin needs the **finance** role on the user's `userProfiles` row
(`convex/schema.ts`). Every donation admin function starts with
`await requireFinance(ctx)` (`convex/lib/finance.ts`), which throws for a
signed-out user and for a signed-in user without the role. The admin menu asks
`finance/queries:isFinance` to show or hide the donation pages; that is only a
convenience, the server check is what protects the data.

No public function can grant the role. It is set by internal mutations, run
from the command line with the deployment's admin key:

```sh
# Grant (the Clerk user ID, "user_…", from the Clerk dashboard)
npx convex run finance/roles:grantFinance '{"userId":"user_..."}'

# Remove
npx convex run finance/roles:revokeFinance '{"userId":"user_..."}'

# Who has it
npx convex run finance/roles:listFinance
```

Each command acts on the deployment `npx convex` points at (`.env.local`).
To act on another one, add `--deployment-name <name>`. The live site's backend
is the deployment Convex calls "dev"; only the owner runs commands against it.

In council test mode the test admin is a finance user: the council seed gives
its profile the role (`src/lib/councilTestMode.ts`, `scripts/council/seedData.ts`).

## Donation settings

`convex/donations/settings.ts` reads these from the Convex deployment's
environment (`npx convex env set NAME value`):

| Variable                       | Meaning                                                                                                                                                                                             |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PAYMOB_MODE`                  | `fake`, `test` or `live`. Missing or unknown: donations are unavailable, never fake.                                                                                                                |
| `PAYMOB_SECRET_KEY`            | Paymob secret key (`test`, `live`)                                                                                                                                                                  |
| `PAYMOB_PUBLIC_KEY`            | Paymob public key (`test`, `live`)                                                                                                                                                                  |
| `PAYMOB_API_KEY`               | Paymob API key, shared by test and live: a live secret                                                                                                                                              |
| `PAYMOB_HMAC_SECRET`           | Callback signing secret                                                                                                                                                                             |
| `PAYMOB_CARD_INTEGRATION_ID`   | Online card integration                                                                                                                                                                             |
| `PAYMOB_WALLET_INTEGRATION_ID` | Mobile wallet integration (optional: without it checkout is by card only)                                                                                                                           |
| `PAYMOB_MOTO_INTEGRATION_ID`   | MOTO integration for monthly gifts (optional for now)                                                                                                                                               |
| `DONATIONS_OPEN`               | `true` or `1` opens new gifts; missing or anything else keeps them closed                                                                                                                           |
| `DONATIONS_MONTHLY`            | `on` offers new monthly gifts (in `test` and `live` it also needs the MOTO ID); missing or anything else: off in every mode. Existing gifts are unaffected                                          |
| `DONATION_START_SECRET`        | Shared secret (32+ characters) that lets `POST /api/donate/start` call `donations/start:startDonation`. Set the same value on the Next site; missing on either side means donations are unavailable |

While donations are closed, only a signed-in finance user can start one: the
form sends their Convex token to `/api/donate/start`, and the action checks
the role (`convex/donations/start.ts`).

On the Next site, a `DONATION_START_SECRET` shorter than 32 characters fails
the build, and a changed value takes effect only after a redeploy.

On Vercel, starting a donation also goes through Vercel BotID's free "basic"
check (`src/lib/donations/botCheck.ts`): a script gets `403 BOT_CHECK`. It
needs OIDC on in the Vercel project (Settings, Security). If Vercel can't
answer, the donation goes ahead under the rate limits and the log says
`BOT_CHECK_UNAVAILABLE`. Off Vercel there is no bot check.

The live deployment (listed in `LIVE_CONVEX_DEPLOYMENTS`, or any deployment
with `DONATIONS_LIVE_DEPLOYMENT=1`) refuses `fake` and `test`. Closing
donations stops new gifts only: callbacks, renewals, stops and refunds keep
working.

`fake` needs none of the Paymob variables: the fake Paymob signs its
callbacks with its own random secret, kept in the `paymobFakeState` table.
See `convex/paymob/README.md`.

In `test` and `live`, the secret and public keys are checked together: both
must carry that mode in their prefix (`sk_test_…`, `egy_pk_live_…`; the
region prefix is optional) and come from the same region. A mix of test and
live keys, or a key in neither shape, makes donations unavailable, and the
reason names the variable, never its value (`paymobKeyProblems` in
`convex/paymob/config.ts`).
