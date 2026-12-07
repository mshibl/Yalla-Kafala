import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Handshake,
  Heart,
  HeartHandshake,
  LineChart,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";
import PageHeader from "@/components/ui/PageHeader";
import DonateNowModal from "@/components/Donate/DonateNowModal";
import { volunteerFormUrl } from "@/constants/links";

type Text = { en: string; ar: string };

type Way = {
  id: string;
  icon: LucideIcon;
  title: Text;
  body: Text;
  action: Text;
  /** Where the card leads; "donate" opens the donate dialog instead. */
  target: "donate" | { href: string; external?: boolean };
  /** Shown only on this region. */
  region?: Region;
};

const ways: Way[] = [
  {
    id: "donate",
    icon: Heart,
    title: { en: "Donate", ar: "تبرّع" },
    body: {
      en: "Your gift funds training for kafala families, psychological and social support for mothers, and Beit Sagheer homes.",
      ar: "تبرعك يموّل تدريب أسر الكفالة، والدعم النفسي والاجتماعي للأمهات، وبيوت البيت الصغير.",
    },
    action: { en: "Donate now", ar: "تبرّع الآن" },
    target: "donate",
  },
  {
    id: "volunteer",
    icon: Users,
    title: { en: "Volunteer", ar: "تطوّع" },
    body: {
      en: "Give your time and skills at our events, awareness campaigns and family support activities.",
      ar: "امنح وقتك ومهاراتك في فعالياتنا وحملات التوعية وأنشطة دعم الأسر.",
    },
    action: { en: "Apply to volunteer", ar: "قدّم للتطوع" },
    target: { href: volunteerFormUrl, external: true },
  },
  {
    id: "partner",
    icon: Handshake,
    title: { en: "Partner with us", ar: "كن شريكًا" },
    body: {
      en: "Companies, foundations and organisations can work with us to reach more children and families.",
      ar: "يمكن للشركات والمؤسسات والمنظمات العمل معنا للوصول إلى مزيد من الأطفال والأسر.",
    },
    action: { en: "Explore partnerships", ar: "اكتشف الشراكات" },
    target: { href: "/partnerships" },
  },
  {
    id: "kafala",
    icon: HeartHandshake,
    title: { en: "Start your kafala journey", ar: "ابدأ رحلة الكفالة" },
    body: {
      en: "Thinking of welcoming a child into your family? See the steps, from applying to the Ministry to bringing your child home.",
      ar: "تفكر في احتضان طفل في أسرتك؟ تعرّف على الخطوات، من التقديم لدى الوزارة حتى استقبال طفلك في بيتك.",
    },
    action: { en: "See the kafala steps", ar: "تعرّف على خطوات الكفالة" },
    target: { href: "/kafala-steps" },
  },
  {
    id: "stock",
    icon: LineChart,
    title: { en: "Donate stock", ar: "تبرّع بالأسهم" },
    body: {
      en: "Give stock to support our work. Stock donations are processed through AMCF.",
      ar: "تبرّع بالأسهم لدعم عملنا. تتم معالجة تبرعات الأسهم عبر AMCF.",
    },
    action: { en: "How to donate stock", ar: "كيف تتبرع بالأسهم" },
    target: { href: "/stock-donation" },
    region: "us",
  },
];

const t = {
  eyebrow: { en: "Get involved", ar: "شارك معنا" },
  title: { en: "Be part of the change", ar: "كن جزءًا من التغيير" },
  lede: {
    en: "There are many ways to help children without parental care grow up in loving families. Pick the one that fits you.",
    ar: "هناك طرق كثيرة لمساعدة الأطفال فاقدي الرعاية الوالدية على النشأة في أسر محبة. اختر ما يناسبك.",
  },
};

/** The Get Involved page: every way to help, one card each. */
const GetInvolved = ({
  locale,
  region,
}: {
  locale: Locale;
  region: Region;
}) => {
  const Arrow = locale === "ar" ? ArrowLeft : ArrowRight;
  const actionClass =
    "mt-auto inline-flex items-center gap-1.5 pt-5 font-semibold text-primary underline-offset-4 hover:underline";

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
          {ways
            .filter((way) => !way.region || way.region === region)
            .map(({ id, icon: Icon, title, body, action, target }) => {
              const label = (
                <>
                  {action[locale]}
                  <Arrow size={16} aria-hidden="true" />
                </>
              );
              return (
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
                    {body[locale]}
                  </p>
                  {target === "donate" ? (
                    <div className="mt-auto pt-5">
                      <DonateNowModal
                        locale={locale}
                        className="primary-button"
                      >
                        {action[locale]}
                      </DonateNowModal>
                    </div>
                  ) : target.external ? (
                    <a
                      href={target.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={actionClass}
                    >
                      {label}
                    </a>
                  ) : (
                    <Link
                      href={`/${locale}${target.href}`}
                      className={actionClass}
                    >
                      {label}
                    </Link>
                  )}
                </li>
              );
            })}
        </ul>
      </section>
    </div>
  );
};

export default GetInvolved;
