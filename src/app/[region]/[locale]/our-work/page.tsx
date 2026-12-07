import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import OurWork from "@/components/OurWork";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic ? "عملنا | يلا كفالة" : "Our Work | Yalla Kafala",
    description: isArabic
      ? "برامج يلا كفالة: دعم أسر الكفالة، التوعية والمناصرة، التعليم والتدريب، الشبكة المهنية، والبيت الصغير."
      : "Yalla Kafala's programs: family support, awareness and advocacy, education and training, a professional network, and Beit Sagheer.",
  };
}

export default async function OurWorkPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  return <OurWork locale={locale} />;
}
