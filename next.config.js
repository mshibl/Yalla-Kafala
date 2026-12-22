/**
 * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially useful
 * for Docker builds.
 */
import "./src/env.js";

/** @type {import("next").NextConfig} */
const config = {
  // `next lint` covers only src by default; convex and scripts are linted
  // too, so the Paymob address rule (eslint.config.js) reaches them.
  eslint: {
    dirs: ["src", "convex", "scripts"],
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

export default config;
