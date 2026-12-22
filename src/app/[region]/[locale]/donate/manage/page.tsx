import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import DonorManage from "@/components/DonorManage";

/**
 * The donor's private page for a monthly gift (YKPAY plan item 13,
 * YKPAY-17). Reached through `/api/donate/manage?token=…`, which swaps the
 * link in the email for an HTTP-only cookie and redirects here with a clean
 * address. A static shell: the gift is fetched in the browser from
 * `/api/donate/manage/view`, so the build never queries Convex. Not
 * indexed, and left out of the sitemap (scripts/generate-locale-route-
 * manifest.mjs, buildSitemap.ts).
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic
      ? "تبرعك الشهري | يلا كفالة"
      : "Your monthly gift | Yalla Kafala",
    robots: {
      index: false,
      follow: false,
      googleBot: { index: false, follow: false },
    },
    referrer: "no-referrer",
  };
}

export default async function DonorManagePage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  return <DonorManage locale={locale} />;
}
