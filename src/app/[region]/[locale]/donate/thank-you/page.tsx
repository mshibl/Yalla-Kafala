import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import DonationResult from "@/components/DonationResult";

/**
 * The result page after Paymob's checkout (YKPAY plan item 11). A static
 * shell: the result is fetched in the browser from `/api/donate/status`, so
 * the build never queries Convex. Not indexed, and left out of the sitemap
 * (scripts/generate-locale-route-manifest.mjs, buildSitemap.ts).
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
      ? "نتيجة التبرع | يلا كفالة"
      : "Your donation | Yalla Kafala",
    robots: {
      index: false,
      follow: false,
      googleBot: { index: false, follow: false },
    },
  };
}

export default async function DonationThankYouPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  return <DonationResult locale={locale} />;
}
