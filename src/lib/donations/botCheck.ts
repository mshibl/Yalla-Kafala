/**
 * Vercel BotID on `POST /api/donate/start`: stops scripts from using the
 * form to try stolen cards or to fill the donations table. The per-IP and
 * per-email limits still apply behind it.
 *
 * The browser part (`src/instrumentation-client.ts`) and the server part
 * (the route) must agree on the routes, the level and whether the check is
 * on, so all three are here. "basic" is free on every Vercel plan.
 */

/**
 * On for Vercel builds only (`next.config.js` sets it from `VERCEL`): the
 * check's script and its verification don't exist anywhere else.
 */
export const BOT_CHECK_ON = process.env.NEXT_PUBLIC_BOT_CHECK === "1";

export const BOT_CHECK_LEVEL = "basic" as const;

export const BOT_CHECK_ROUTES = [
  {
    path: "/api/donate/start",
    method: "POST",
    advancedOptions: { checkLevel: BOT_CHECK_LEVEL },
  },
];
