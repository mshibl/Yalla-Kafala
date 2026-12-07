import { Download, FileText } from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import PageHeader from "@/components/ui/PageHeader";
import { ANNUAL_REPORTS } from "@/constants/annualReports";

const t = {
  eyebrow: { en: "Annual reports", ar: "التقارير السنوية" },
  title: { en: "Our year in review", ar: "حصاد عامنا" },
  lede: {
    en: "Each year we report on what we did, who we reached and how we used the support we received.",
    ar: "نصدر كل عام تقريرًا عما أنجزناه، ومن وصلنا إليهم، وكيف استخدمنا الدعم الذي تلقيناه.",
  },
  report: { en: "Annual report", ar: "التقرير السنوي" },
  download: { en: "Open the PDF", ar: "افتح ملف PDF" },
};

/** The Annual Reports page: one card per report, newest first. */
const AnnualReports = ({ locale }: { locale: Locale }) => (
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
        {ANNUAL_REPORTS.map((report) => (
          <li key={report.href}>
            <a
              href={report.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-5 rounded-3xl bg-white p-6 shadow-sm ring-1 ring-primary/10 transition-shadow hover:shadow-md md:p-8"
            >
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <FileText className="h-7 w-7" aria-hidden="true" />
              </span>
              <span className="flex-1">
                <span className="block text-xl font-semibold text-gray-900">
                  {t.report[locale]} <bdi dir="ltr">{report.period}</bdi>
                </span>
                <span className="mt-1 inline-flex items-center gap-1.5 font-semibold text-primary">
                  <Download className="h-4 w-4" aria-hidden="true" />
                  {t.download[locale]}
                </span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  </div>
);

export default AnnualReports;
