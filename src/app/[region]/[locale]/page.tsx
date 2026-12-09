import Hero from "@/components/Homepage/Hero";
import WhoWeAreIntro from "@/components/Homepage/WhoWeAreIntro";
import Impact from "@/components/Homepage/Impact/index";
import FacebookPosts from "@/components/Homepage/FacebookPosts/index";
import OurWorkPreview from "@/components/Homepage/OurWorkPreview";
import GetInvolvedCta from "@/components/Homepage/GetInvolvedCta";
import ContactSection from "@/components/Homepage/ContactSection";
import NewsletterPopover from "@/components/Homepage/NewsletterPopover";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";

const HomePage = async ({
  params,
}: {
  params: Promise<{ locale: Locale; region: Region }>;
}) => {
  const { locale, region } = await params;
  return (
    <>
      <NewsletterPopover />
      <Hero locale={locale} />
      <WhoWeAreIntro locale={locale} />
      <Impact locale={locale} />
      <FacebookPosts locale={locale} />
      <OurWorkPreview locale={locale} />
      <GetInvolvedCta locale={locale} />
      <ContactSection locale={locale} region={region} />
    </>
  );
};

export default HomePage;
