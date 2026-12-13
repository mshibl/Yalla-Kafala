import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";

const t = {
  eyebrow: { en: "Who we are", ar: "من نحن" },
  title: {
    en: "Creating lasting change for children in Egypt",
    ar: "نصنع تغييرًا دائمًا لأطفال مصر",
  },
  body: {
    en: "Yalla Kafala is an NGO founded in 2020 and registered in Egypt in 2021 (licence no. 990). We help children without parental care grow up in loving families, through kafala, family support, awareness and alternative care.",
    ar: "يلا كفالة منظمة غير حكومية تأسست عام 2020 وسُجّلت في مصر عام 2021 (رخصة رقم 990). نساعد الأطفال فاقدي الرعاية الوالدية على النشأة في أسر محبة، من خلال الكفالة ودعم الأسر والتوعية والرعاية البديلة.",
  },
  more: { en: "More about us", ar: "المزيد عنا" },
};

/** A short introduction on the homepage, linking to the full story. */
const WhoWeAreIntro = ({ locale }: { locale: Locale }) => {
  const Arrow = locale === "ar" ? ArrowLeft : ArrowRight;
  return (
    <section className="bg-white py-16 md:py-20">
      <div className="container mx-auto px-6">
        <div className="max-w-3xl">
          <span className="eyebrow mb-4 block">{t.eyebrow[locale]}</span>
          <h2 className="heading-lg text-gray-900 mb-5">{t.title[locale]}</h2>
          <p className="text-lg leading-relaxed text-gray-700">
            {t.body[locale]}
          </p>
          <Link
            href={`/${locale}/vision-mission`}
            className="mt-6 inline-flex items-center gap-1.5 font-semibold text-primary underline-offset-4 hover:underline"
          >
            {t.more[locale]}
            <Arrow size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
};

export default WhoWeAreIntro;
