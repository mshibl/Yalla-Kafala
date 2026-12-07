import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import OurImpact from "@/components/OurImpact";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic ? "أثرنا | يلا كفالة" : "Our Impact | Yalla Kafala",
    description: isArabic
      ? "أرقام أثر يلا كفالة: الأسر التي دعمناها، والتدريب، والدعم النفسي والاجتماعي، والبيت الصغير، وتقاريرنا السنوية."
      : "Yalla Kafala's impact in numbers: families supported, training, psychological and social support, Beit Sagheer, and our annual reports.",
  };
}

export default async function OurImpactPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  return <OurImpact locale={locale} />;
}
