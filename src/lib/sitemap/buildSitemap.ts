/**
 * Builds the URL list served at `/sitemap.xml` for search engines (wired in `src/app/sitemap.ts`).
 * Static paths and dynamic route keys come from `locale-route-manifest.generated.ts`, produced at
 * build time (see `prebuild` / `pnpm run sitemap:manifest`) so this module does not read the disk
 * at request time — serverless runtimes (e.g. Vercel) often omit the `src/` tree from the bundle.
 * Values for dynamic segments (blog IDs, resource slugs) still load from Convex.
 * Canonical URLs use `NEXT_PUBLIC_URL` from env.
 */

import type { MetadataRoute } from "next";
import { fetchQuery } from "convex/nextjs";

import { env } from "@/env";
import type { Resource } from "@/lib/types";
import { regionFromHost, regionOrigin, type Region } from "@/lib/region";
import { api } from "../../../convex/_generated/api";
import {
  LOCALE_DYNAMIC_ROUTE_KEYS,
  LOCALE_STATIC_PATHS,
} from "@/lib/sitemap/locale-route-manifest.generated";

const LOCALES = ["ar", "en"] as const;

/** Relative path under `[locale]` (e.g. `kafala-blogs/[id]`). */
type DynamicRouteKey = string;

type DynamicSegmentResolver = () => Promise<string[]>;

/**
 * When you add a new dynamic route under `[locale]`, register it here once, then run
 * `pnpm run sitemap:manifest` so `LOCALE_DYNAMIC_ROUTE_KEYS` includes the new key.
 */
const DYNAMIC_SEGMENT_RESOLVERS: Record<
  DynamicRouteKey,
  DynamicSegmentResolver
> = {
  "kafala-blogs/[id]": async () => {
    const stories = await fetchQuery(api.stories.queries.getStories, {
      publishedOnly: true,
      category: "blog",
    });
    return stories.map((s) => s.id);
  },
  "kafala-articles/[id]": async () => {
    const stories = await fetchQuery(api.stories.queries.getStories, {
      publishedOnly: true,
      category: "article",
    });
    return stories.map((s) => s.id);
  },
  "resources/[slug]": async () => {
    const resources = await fetchQuery(api.resources.queries.getResources, {});
    return resources.map((r: Resource) => r.slug);
  },
};

/**
 * Returns the site origin for absolute sitemap URLs, normalizing `NEXT_PUBLIC_URL` (trim, no
 * trailing slash, default `https` if the env value has no scheme).
 */
function getSiteOrigin(): string {
  const raw = env.NEXT_PUBLIC_URL.trim().replace(/\/+$/, "");
  return raw.startsWith("http") ? raw : `https://${raw}`;
}

/** Static pages that only exist on one region's site (others redirect away). */
const REGION_ONLY_PATHS: Record<string, Region> = {
  "stock-donation": "us",
};

/**
 * Pages never listed for search engines (they are also `noindex`), in case an
 * older manifest still names them. Keep in step with NOT_IN_SITEMAP in
 * scripts/generate-locale-route-manifest.mjs.
 * - donate/thank-you: the donation result page (YKPAY plan item 11).
 * - donate/manage: the donor's private page for a monthly gift (YKPAY-17).
 */
const NOT_IN_SITEMAP: ReadonlySet<string> = new Set([
  "donate/thank-you",
  "donate/manage",
]);

/**
 * Origin + region for the host serving this sitemap: eg./us.yallakafala.org list their own
 * URLs; any other host (apex, previews) falls back to `NEXT_PUBLIC_URL` and the default region.
 */
export function resolveSitemapSite(host: string | null): {
  origin: string;
  region: Region | null;
} {
  const region = host ? regionFromHost(host.split(":")[0] ?? "") : null;
  return region
    ? { origin: regionOrigin(region), region }
    : { origin: getSiteOrigin(), region: null };
}

/**
 * Composes one sitemap entry URL: `{origin}/{locale}/{path}` with no duplicate slashes when path is empty.
 *
 * @param origin - Site origin, no trailing slash
 * @param locale - `ar` or `en`
 * @param pathWithoutLocale - Path after locale (e.g. `faqs`, `kafala-blogs/12`), or empty string for home
 */
function urlFor(
  origin: string,
  locale: string,
  pathWithoutLocale: string,
): string {
  const suffix = pathWithoutLocale ? `/${pathWithoutLocale}` : "";
  return `${origin}/${locale}${suffix}`;
}

/** Single URL path segment from DB/Convex; not pre-encoded elsewhere before sitemap use. */
function encodeDynamicSegment(value: string): string {
  return encodeURIComponent(value);
}

/**
 * Produces the full sitemap payload for Next.js: every static route per locale from the build-time
 * manifest, plus expanded URLs for each dynamic route using `DYNAMIC_SEGMENT_RESOLVERS`.
 */
export async function buildSitemap(
  host: string | null = null,
): Promise<MetadataRoute.Sitemap> {
  const { origin, region } = resolveSitemapSite(host);
  const staticPaths = LOCALE_STATIC_PATHS.filter((path: string) => {
    if (NOT_IN_SITEMAP.has(path)) return false;
    const only = REGION_ONLY_PATHS[path];
    return !only || !region || only === region;
  });
  const dynamicKeys = [...LOCALE_DYNAMIC_ROUTE_KEYS];

  const entries: MetadataRoute.Sitemap = [];
  const now = new Date();

  for (const locale of LOCALES) {
    for (const path of staticPaths) {
      entries.push({
        url: urlFor(origin, locale, path),
        lastModified: now,
        changeFrequency: path === "" ? "weekly" : "monthly",
        priority: path === "" ? 1 : 0.8,
      });
    }
  }

  for (const key of dynamicKeys) {
    const resolver = DYNAMIC_SEGMENT_RESOLVERS[key];
    if (!resolver) {
      if (env.NODE_ENV === "development") {
        console.warn(
          `[sitemap] No resolver for dynamic route "${key}". Add it to DYNAMIC_SEGMENT_RESOLVERS in src/lib/sitemap/buildSitemap.ts`,
        );
      }
      continue;
    }

    const pathPrefix = key.replace(/\/\[[^\]]+]$/, "");

    let values: string[];
    try {
      values = await resolver();
    } catch (error) {
      console.error(
        `[sitemap] Resolver failed for dynamic route "${key}" (pathPrefix "${pathPrefix}"): `,
        error,
      );
      continue;
    }

    for (const locale of LOCALES) {
      for (const value of values) {
        const segment = encodeDynamicSegment(String(value));
        const path = pathPrefix === "" ? segment : `${pathPrefix}/${segment}`;
        entries.push({
          url: urlFor(origin, locale, path),
          lastModified: now,
          changeFrequency: "monthly",
          priority: 0.7,
        });
      }
    }
  }

  return entries;
}
