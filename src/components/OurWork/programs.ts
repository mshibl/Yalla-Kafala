import {
  GraduationCap,
  HeartHandshake,
  Home,
  Megaphone,
  Network,
  type LucideIcon,
} from "lucide-react";

type Text = { en: string; ar: string };

export type Program = {
  id: string;
  icon: LucideIcon;
  title: Text;
  summary: Text;
  description: Text;
  /** A page with more on this program, when it has one. */
  href?: string;
};

/**
 * Yalla Kafala's programs. The first three are the ones the homepage shows.
 * Copy comes from the Activities & Milestones page and the Beit Sagheer page.
 */
export const programs: Program[] = [
  {
    id: "family-support",
    icon: HeartHandshake,
    title: { en: "Family Support", ar: "دعم الأسرة" },
    summary: {
      en: "Counselling, peer groups and practical help for kafala families.",
      ar: "استشارات ومجموعات دعم ومساعدة عملية لأسر الكفالة.",
    },
    description: {
      en: "We provide continuous support to families who have welcomed children through kafala, including counseling, educational resources, and peer support groups. Our Family Support Center, launched in 2024, offers psychological and social support to kafala mothers and families.",
      ar: "نقدم دعمًا مستمرًا للعائلات التي احتضنت أطفالًا عبر الكفالة، بما في ذلك الاستشارات والموارد التعليمية ومجموعات الدعم بين الأقران. ويقدم مركز دعم الأسرة، الذي أطلقناه عام 2024، الدعم النفسي والاجتماعي لأمهات وأسر الكفالة.",
    },
  },
  {
    id: "awareness",
    icon: Megaphone,
    title: { en: "Awareness & Advocacy", ar: "التوعية والمناصرة" },
    summary: {
      en: "Campaigns and outreach that make kafala known and accepted.",
      ar: "حملات وتواصل مجتمعي للتعريف بالكفالة وتقبّلها.",
    },
    description: {
      en: "Through media partnerships, public events and our Kafala Bus outreach across governorates, we raise awareness about family-based care for children without parental care, advocate for better kafala policies, and work to remove the stigma around kafala.",
      ar: "من خلال الشراكات الإعلامية والفعاليات العامة وجولات باص الكفالة في المحافظات، نرفع الوعي بالرعاية الأسرية للأطفال فاقدي الرعاية الوالدية، وندعو إلى تحسين سياسات الكفالة، ونعمل على إزالة الوصمة عنها.",
    },
  },
  {
    id: "education",
    icon: GraduationCap,
    title: { en: "Education & Training", ar: "التعليم والتدريب" },
    summary: {
      en: "Training that prepares parents for kafala and beyond.",
      ar: "تدريب يُعدّ الأسر للكفالة وما بعدها.",
    },
    description: {
      en: "Our workshops prepare prospective kafala parents for their new responsibilities, with guidance on emotional support, legal matters and parenting. They include the pre-kafala mandatory training and positive discipline programs, led by professionals in child psychology, law and social services.",
      ar: "تُعدّ ورشنا الأسر الراغبة في الكفالة لمسؤولياتها الجديدة، مع إرشادات حول الدعم العاطفي والمسائل القانونية والتربية. وتشمل التدريب الإلزامي قبل الكفالة وبرامج التربية الإيجابية، بإشراف متخصصين في علم نفس الطفل والقانون والخدمات الاجتماعية.",
    },
  },
  {
    id: "professional-network",
    icon: Network,
    title: { en: "Professional Network", ar: "الشبكة المهنية" },
    summary: {
      en: "Doctors, educators and social workers who understand kafala.",
      ar: "أطباء ومعلمون وأخصائيون اجتماعيون يفهمون الكفالة.",
    },
    description: {
      en: "We build networks of healthcare providers, educators and social workers who understand the needs of kafala children, so families get specialised support throughout their journey.",
      ar: "نبني شبكات من مقدمي الرعاية الصحية والمعلمين والأخصائيين الاجتماعيين الذين يفهمون احتياجات أطفال الكفالة، لتحصل الأسر على دعم متخصص طوال رحلتها.",
    },
  },
  {
    id: "beit-sagheer",
    icon: Home,
    title: { en: "Beit Sagheer", ar: "البيت الصغير" },
    summary: {
      en: "A family home for children who are not eligible for kafala.",
      ar: "بيت أسري للأطفال غير المؤهلين للكفالة.",
    },
    description: {
      en: "The Small Home initiative is an alternative care solution providing a safe, nurturing family environment for children not eligible for kafala, cared for by a trained mother in a family setting rather than an institution.",
      ar: "مبادرة البيت الصغير حل رعاية بديلة يوفر بيئة أسرية آمنة وداعمة للأطفال غير المؤهلين للكفالة، برعاية أم مدرّبة في إطار أسري بدلاً من المؤسسة.",
    },
    href: "/beit-sagheer",
  },
];
