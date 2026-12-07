import type { Metadata } from "next";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";
import Contact from "@/components/Contact";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: Locale }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  return {
    title: isArabic ? "تواصل معنا | يلا كفالة" : "Contact Us | Yalla Kafala",
    description: isArabic
      ? "تواصل مع يلا كفالة بالبريد الإلكتروني أو الهاتف أو واتساب، أو زر مكتبنا."
      : "Contact Yalla Kafala by email, phone or WhatsApp, or visit our office.",
  };
}

export default async function ContactPage({
  params,
}: {
  params: Promise<{ locale: Locale; region: Region }>;
}) {
  const { locale, region } = await params;
  return <Contact locale={locale} region={region} />;
}
