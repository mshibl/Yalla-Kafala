import Link from "next/link";
import type { Locale } from "@/components/Providers/LocaleProvider";

const t = {
  title: { en: "Be part of the change", ar: "كن جزءًا من التغيير" },
  body: {
    en: "Donate, volunteer or partner with us. Every way of helping brings a child closer to a loving home.",
    ar: "تبرّع أو تطوّع أو كن شريكًا لنا. كل طريقة للمساعدة تقرّب طفلًا من بيت محب.",
  },
  button: { en: "Explore ways to get involved", ar: "اكتشف طرق المشاركة" },
};

/** The homepage's closing call to action, leading to Get Involved. */
const GetInvolvedCta = ({ locale }: { locale: Locale }) => (
  <section className="bg-white py-16 md:py-20">
    <div className="container mx-auto px-6">
      <div className="rounded-3xl bg-primary px-6 py-12 text-center text-white md:px-12 md:py-16">
        <h2 className="heading-lg mb-4">{t.title[locale]}</h2>
        <p className="mx-auto mb-8 max-w-2xl text-lg text-white/90">
          {t.body[locale]}
        </p>
        <Link
          href={`/${locale}/get-involved`}
          className="inline-flex min-h-12 items-center justify-center rounded-full bg-white px-7 py-3 font-semibold text-primary transition-transform duration-300 hover:-translate-y-0.5 hover:shadow-lg"
        >
          {t.button[locale]}
        </Link>
      </div>
    </div>
  </section>
);

export default GetInvolvedCta;
