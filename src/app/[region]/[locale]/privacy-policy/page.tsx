import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { Locale } from "@/components/Providers/LocaleProvider";
import PrivacyPolicy from "@/components/PrivacyPolicy";
import { isRegion } from "@/lib/region";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic
      ? "سياسة الخصوصية | يلا كفالة"
      : "Privacy Policy | Yalla Kafala",
    description: isArabic
      ? "كيف تجمع يلا كفالة معلوماتك الشخصية وتستخدمها وتحميها، وكيف تطلب حذفها."
      : "How Yalla Kafala collects, uses and protects your personal information, and how to ask us to delete it.",
  };
}

export default async function PrivacyPolicyPage({
  params,
}: {
  params: Promise<{ locale: Locale; region: string }>;
}) {
  const { locale, region } = await params;
  if (!isRegion(region)) notFound();
  return <PrivacyPolicy locale={locale} region={region} />;
}
