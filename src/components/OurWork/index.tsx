import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import PageHeader from "@/components/ui/PageHeader";
import { programs } from "./programs";

const t = {
  eyebrow: { en: "Our work", ar: "عملنا" },
  title: {
    en: "Programs that bring children home",
    ar: "برامج تعيد الأطفال إلى بيوت محبة",
  },
  lede: {
    en: "From preparing families for kafala to supporting them for years after, and caring for children who cannot be placed, here is everything we do.",
    ar: "من إعداد الأسر للكفالة إلى دعمها لسنوات بعدها، ورعاية الأطفال الذين لا تتاح لهم الكفالة، هذا كل ما نقوم به.",
  },
  learnMore: { en: "Learn more", ar: "اعرف المزيد" },
};

/** The Our Work page: every program, service and initiative. */
const OurWork = ({ locale }: { locale: Locale }) => {
  const Arrow = locale === "ar" ? ArrowLeft : ArrowRight;
  return (
    <div className="min-h-screen bg-gradient-to-b from-primary/[0.06] to-white">
      <section className="px-6 pt-28 pb-10 md:pt-36 md:pb-14">
        <PageHeader
          width="max-w-5xl"
          eyebrow={t.eyebrow[locale]}
          title={t.title[locale]}
          lede={t.lede[locale]}
        />
      </section>

      <section className="container mx-auto px-6 pb-20">
        <ul className="mx-auto grid max-w-5xl gap-6 md:grid-cols-2">
          {programs.map(({ id, icon: Icon, title, description, href }) => (
            <li
              key={id}
              id={id}
              className="flex flex-col rounded-3xl bg-white p-6 shadow-sm ring-1 ring-primary/10 md:p-8"
            >
              <span className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Icon className="h-6 w-6" aria-hidden="true" />
              </span>
              <h2 className="mb-3 text-2xl font-semibold text-gray-900">
                {title[locale]}
              </h2>
              <p className="leading-relaxed text-gray-700">
                {description[locale]}
              </p>
              {href && (
                <Link
                  href={`/${locale}${href}`}
                  className="mt-auto inline-flex items-center gap-1.5 pt-5 font-semibold text-primary underline-offset-4 hover:underline"
                >
                  {t.learnMore[locale]}
                  <Arrow size={16} aria-hidden="true" />
                </Link>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};

export default OurWork;
