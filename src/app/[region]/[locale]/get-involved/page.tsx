import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";
import GetInvolved from "@/components/GetInvolved";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic ? "شارك معنا | يلا كفالة" : "Get Involved | Yalla Kafala",
    description: isArabic
      ? "طرق دعم يلا كفالة: التبرع، والتطوع، والشراكة، وبدء رحلة الكفالة."
      : "Ways to support Yalla Kafala: donate, volunteer, partner with us, or start your kafala journey.",
  };
}

export default async function GetInvolvedPage({
  params,
}: {
  params: Promise<{ locale: Locale; region: Region }>;
}) {
  const { locale, region } = await params;
  return <GetInvolved locale={locale} region={region} />;
}
