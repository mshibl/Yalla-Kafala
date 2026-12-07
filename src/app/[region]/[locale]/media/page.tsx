import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import Media from "@/components/Media";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic ? "الإعلام | يلا كفالة" : "Media | Yalla Kafala",
    description: isArabic
      ? "فيديوهات يلا كفالة وقنواتنا على وسائل التواصل الاجتماعي."
      : "Yalla Kafala's videos and social media channels.",
  };
}

export default async function MediaPage({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}) {
  const { locale } = await params;
  return <Media locale={locale} />;
}
