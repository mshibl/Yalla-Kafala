import { initBotId } from "botid/client/core";
import { BOT_CHECK_ON, BOT_CHECK_ROUTES } from "@/lib/donations/botCheck";

// Vercel's invisible bot check on starting a donation. It wraps
// `window.fetch` for the listed routes only, and only on a Vercel build: its
// script is served by Vercel, so elsewhere the call would never be sent.
if (BOT_CHECK_ON) initBotId({ protect: BOT_CHECK_ROUTES });
