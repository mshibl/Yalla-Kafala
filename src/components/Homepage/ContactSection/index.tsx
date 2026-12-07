import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";
import ContactDetails from "@/components/Contact/ContactDetails";

const t = {
  title: { en: "Contact us", ar: "تواصل معنا" },
  body: {
    en: "Questions about kafala, our programs or how to help? We'd love to hear from you.",
    ar: "لديك سؤال عن الكفالة أو برامجنا أو طرق المساعدة؟ يسعدنا تواصلك.",
  },
};

/** The homepage's last section before the footer. */
const ContactSection = ({
  locale,
  region,
}: {
  locale: Locale;
  region: Region;
}) => (
  <section id="contact-us" className="bg-[#FBF8F4] py-16 md:py-20">
    <div className="container mx-auto px-6">
      <div className="mb-8 max-w-3xl">
        <h2 className="heading-lg mb-4 text-gray-900">{t.title[locale]}</h2>
        <p className="text-lg text-gray-700">{t.body[locale]}</p>
      </div>
      <ContactDetails locale={locale} region={region} />
    </div>
  </section>
);

export default ContactSection;
