import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import AnnualReports from "@/components/AnnualReports";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic
      ? "التقارير السنوية | يلا كفالة"
      : "Annual Reports | Yalla Kafala",
    description: isArabic
      ? "التقارير السنوية لـ يلا كفالة: ما أنجزناه، ومن وصلنا إليهم، وكيف استخدمنا الدعم."
      : "Yalla Kafala's annual reports: what we did, who we reached and how we used your support.",
  };
}

export default async function AnnualReportsPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  return <AnnualReports locale={locale} />;
}
