/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import "./src/env.js";
import { withBotId } from "botid/next/config";

/** @type {import("next").NextConfig} */
const config = {
  // `next lint` covers only src by default; convex and scripts are linted
  // too, so the Paymob address rule (eslint.config.js) reaches them.
  eslint: {
    dirs: ["src", "convex", "scripts"],
  },
  env: {
    // The donation bot check exists only on Vercel: on for its builds, off
    // everywhere else (src/lib/donations/botCheck.ts).
    NEXT_PUBLIC_BOT_CHECK: process.env.VERCEL ? "1" : "",
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.utfs.io",
      },
      {
        protocol: "https",
        hostname: "**.ufs.sh",
      },
    ],
  },
};

// Serves the bot check's script from our own address.
export default withBotId(config);
