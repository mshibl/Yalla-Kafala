import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";
import PageHeader from "@/components/ui/PageHeader";
import SocialCards from "@/components/SocialCards";
import ContactDetails from "./ContactDetails";

const t = {
  eyebrow: { en: "Contact us", ar: "تواصل معنا" },
  title: { en: "We'd love to hear from you", ar: "يسعدنا تواصلك" },
  lede: {
    en: "Questions about kafala, our programs, volunteering or partnerships? Reach us by email, phone or WhatsApp, or visit our office.",
    ar: "لديك سؤال عن الكفالة أو برامجنا أو التطوع أو الشراكات؟ راسلنا بالبريد الإلكتروني أو الهاتف أو واتساب، أو زر مكتبنا.",
  },
  followTitle: { en: "Follow us", ar: "تابعنا" },
};

/** The Contact Us page. */
const Contact = ({ locale, region }: { locale: Locale; region: Region }) => (
  <div className="min-h-screen bg-gradient-to-b from-primary/[0.06] to-white">
    <section className="px-6 pt-28 pb-10 md:pt-36 md:pb-14">
      <PageHeader
        width="max-w-5xl"
        eyebrow={t.eyebrow[locale]}
        title={t.title[locale]}
        lede={t.lede[locale]}
      />
    </section>

    <section className="container mx-auto px-6 pb-12">
      <div className="mx-auto max-w-5xl">
        <ContactDetails locale={locale} region={region} />
      </div>
    </section>

    <section className="container mx-auto px-6 pb-20">
      <div className="mx-auto max-w-5xl">
        <h2 className="mb-5 text-2xl font-semibold text-gray-900">
          {t.followTitle[locale]}
        </h2>
        <SocialCards />
      </div>
    </section>
  </div>
);

export default Contact;
