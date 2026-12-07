import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import { programs } from "@/components/OurWork/programs";

const t = {
  eyebrow: { en: "Our work", ar: "عملنا" },
  title: {
    en: "How we support children and families",
    ar: "كيف ندعم الأطفال والأسر",
  },
  explore: { en: "Explore all our programs", ar: "استكشف كل برامجنا" },
};

/** The first three programs, briefly, with a link to the Our Work page. */
const OurWorkPreview = ({ locale }: { locale: Locale }) => {
  const Arrow = locale === "ar" ? ArrowLeft : ArrowRight;
  return (
    <section className="bg-[#FBF8F4] py-16 md:py-20">
      <div className="container mx-auto px-6">
        <div className="mb-8 max-w-3xl md:mb-10">
          <span className="eyebrow mb-4 block">{t.eyebrow[locale]}</span>
          <h2 className="heading-lg text-gray-900">{t.title[locale]}</h2>
        </div>
        <ul className="grid gap-5 md:grid-cols-3">
          {programs.slice(0, 3).map(({ id, icon: Icon, title, summary }) => (
            <li
              key={id}
              className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-primary/10 md:p-7"
            >
              <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Icon className="h-6 w-6" aria-hidden="true" />
              </span>
              <h3 className="mb-2 text-xl font-semibold text-gray-900">
                {title[locale]}
              </h3>
              <p className="text-gray-700">{summary[locale]}</p>
            </li>
          ))}
        </ul>
        <Link
          href={`/${locale}/our-work`}
          className="mt-8 inline-flex items-center gap-1.5 font-semibold text-primary underline-offset-4 hover:underline"
        >
          {t.explore[locale]}
          <Arrow size={16} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
};

export default OurWorkPreview;
