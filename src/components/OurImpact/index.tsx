import Link from "next/link";
import { ArrowLeft, ArrowRight, FileText, Milestone } from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import PageHeader from "@/components/ui/PageHeader";
import Impact from "@/components/Homepage/Impact";
import AchievementsSection from "@/components/ActivitiesAndMilestones/AchievementsSection";
import { ANNUAL_REPORTS } from "@/constants/annualReports";

const t = {
  eyebrow: { en: "Our impact", ar: "أثرنا" },
  title: {
    en: "Every number is a child or a family",
    ar: "وراء كل رقم طفل أو أسرة",
  },
  lede: {
    en: "Since 2020 we have supported thousands of kafala families across Egypt. Here is what that work adds up to.",
    ar: "منذ عام 2020 دعمنا آلاف أسر الكفالة في أنحاء مصر. هذه حصيلة ذلك العمل.",
  },
  moreTitle: { en: "Go deeper", ar: "اعرف أكثر" },
  report: {
    en: "Read our latest annual report",
    ar: "اقرأ أحدث تقرير سنوي لنا",
  },
  milestones: {
    en: "Our activities and milestones",
    ar: "أنشطتنا ومحطاتنا",
  },
};

/** The Our Impact page: headline figures, every achievement, and reports. */
const OurImpact = ({ locale }: { locale: Locale }) => {
  const Arrow = locale === "ar" ? ArrowLeft : ArrowRight;
  const latestReport = ANNUAL_REPORTS[0];
  const linkClass =
    "flex items-center gap-4 rounded-2xl bg-white p-5 font-semibold text-gray-900 shadow-sm ring-1 ring-primary/10 transition-shadow hover:shadow-md md:p-6";
  const iconClass =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary";

  return (
    <div className="min-h-screen bg-white">
      <section className="bg-gradient-to-b from-primary/[0.06] to-white px-6 pt-28 pb-10 md:pt-36 md:pb-14">
        <PageHeader
          width="max-w-5xl"
          eyebrow={t.eyebrow[locale]}
          title={t.title[locale]}
          lede={t.lede[locale]}
        />
      </section>

      <Impact locale={locale} />
      <AchievementsSection locale={locale} />

      <section className="container mx-auto px-6 py-16 md:py-20">
        <div className="mx-auto max-w-5xl">
          <h2 className="heading-lg mb-6 text-gray-900">
            {t.moreTitle[locale]}
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {latestReport && (
              <a
                href={latestReport.href}
                target="_blank"
                rel="noopener noreferrer"
                className={linkClass}
              >
                <span className={iconClass}>
                  <FileText className="h-5 w-5" aria-hidden="true" />
                </span>
                <span className="flex-1">
                  {t.report[locale]}{" "}
                  <bdi dir="ltr">({latestReport.period})</bdi>
                </span>
                <Arrow size={18} aria-hidden="true" className="text-primary" />
              </a>
            )}
            <Link
              href={`/${locale}/activities-and-milestones`}
              className={linkClass}
            >
              <span className={iconClass}>
                <Milestone className="h-5 w-5" aria-hidden="true" />
              </span>
              <span className="flex-1">{t.milestones[locale]}</span>
              <Arrow size={18} aria-hidden="true" className="text-primary" />
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
};

export default OurImpact;
