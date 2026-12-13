import { Heart, MapPin, Mail, Phone } from "lucide-react";
import { volunteerFormUrl } from "@/constants/links";

/** Nav item that opens the region-aware Donate flow (see DonateNowModal). */
export const DONATE_NAV_HREF = "/donate";
import {
  officialContact,
  hasOfficialPhone,
  officeAddresses,
} from "@/constants/contact";
import type { Region } from "@/lib/region";

/** Footer contact rows; the office address depends on the site (eg./us.). */
export const getContactItems = (region: Region) => [
  {
    icon: Heart,
    text: { en: "Volunteer", ar: "التطوع" },
    href: volunteerFormUrl,
  },
  ...(hasOfficialPhone
    ? [
        {
          icon: Phone,
          text: {
            en: officialContact.phoneDisplay,
            ar: officialContact.phoneDisplay,
          },
          href: `tel:${officialContact.phone}`,
          ltr: true,
        },
      ]
    : []),
  {
    icon: MapPin,
    text: officeAddresses[region].text,
    href: officeAddresses[region].mapUrl,
  },
  {
    icon: Mail,
    text: {
      en: officialContact.email,
      ar: officialContact.email,
    },
    href: `mailto:${officialContact.email}`,
    ltr: true,
  },
];

export const socials = [
  {
    url: "https://www.facebook.com/YallaKafala/",
    name: "facebook",
  },
  {
    url: "https://x.com/yallakafala",
    name: "x",
  },
  {
    url: "https://www.youtube.com/Yalla%20Kafala",
    name: "youtube",
  },
  {
    url: "https://www.instagram.com/yallakafala",
    name: "instagram",
  },
];

type Text = { en: string; ar: string };
export type NavLink = { href: string; text: Text };
export type NavGroup = { group: Text; links: NavLink[] };
export type NavItem = NavLink | NavGroup;

export const isNavGroup = (item: NavItem): item is NavGroup => "group" in item;

/** Internal paths get the locale prefix; external URLs stay as they are. */
export const navHref = (locale: "en" | "ar", href: string) =>
  href.startsWith("http") ? href : `/${locale}${href}`;

export const isExternalHref = (href: string) => href.startsWith("http");

const aboutUs: NavGroup = {
  group: { en: "About Us", ar: "عن المنظمة" },
  links: [
    {
      href: "/vision-mission",
      text: {
        en: "Our Story, Vision, Mission & Values",
        ar: "قصتنا ورؤيتنا ورسالتنا وقيمنا",
      },
    },
    {
      href: "/activities-and-milestones",
      text: { en: "Activities & Milestones", ar: "الانجازات والأنشطة" },
    },
    {
      href: "/who-we-are",
      text: { en: "Our Team", ar: "فريقنا" },
    },
  ],
};

const understandingKafala: NavGroup = {
  group: { en: "Understanding Kafala", ar: "فهم الكفالة" },
  links: [
    {
      href: "/what-is-kafala",
      text: { en: "What is Kafala", ar: "ما هي الكفالة" },
    },
    {
      href: "/kafala-steps",
      text: { en: "How Kafala Works", ar: "كيف تتم الكفالة" },
    },
    {
      href: "/fatwa",
      text: { en: "Dar Ifta Fatwa", ar: "فتوى دار الإفتاء" },
    },
    { href: "/faqs", text: { en: "FAQs", ar: "الأسئلة الشائعة" } },
  ],
};

const ourWork: NavGroup = {
  group: { en: "Our Work", ar: "عملنا" },
  links: [
    {
      href: "/our-work",
      text: { en: "Our Programs", ar: "برامجنا" },
    },
    {
      href: "/beit-sagheer",
      text: { en: "Beit Sagheer", ar: "البيت الصغير" },
    },
  ],
};

const getInvolved: NavGroup = {
  group: { en: "Get Involved", ar: "شارك معنا" },
  links: [
    {
      href: "/get-involved",
      text: { en: "Ways to Help", ar: "طرق المساعدة" },
    },
    {
      href: "/partnerships",
      text: { en: "Partner With Us", ar: "شراكات" },
    },
    {
      href: volunteerFormUrl,
      text: { en: "Volunteer", ar: "التطوع" },
    },
  ],
};

const resources: NavGroup = {
  group: { en: "Resources", ar: "الموارد" },
  links: [
    {
      href: "/kafala-articles",
      text: {
        en: "Research & Educational Articles",
        ar: "مقالات بحثية وتعليمية",
      },
    },
    {
      href: "/kafala-blogs",
      text: { en: "Kafala Stories", ar: "قصص الكفالة" },
    },
    {
      href: "/resources",
      text: { en: "Guides & Downloads", ar: "أدلة وملفات" },
    },
    { href: "/media", text: { en: "Media", ar: "الإعلام" } },
    {
      href: "/annual-reports",
      text: { en: "Annual Reports", ar: "التقارير السنوية" },
    },
  ],
};

const ourImpact: NavLink = {
  href: "/our-impact",
  text: { en: "Our Impact", ar: "أثرنا" },
};

const contactUs: NavLink = {
  href: "/contact",
  text: { en: "Contact Us", ar: "تواصل معنا" },
};

/**
 * The header menu, in order. Donate is not here: the header always shows it
 * as its own button, so it stays in view on every page while scrolling.
 */
export const navigationLinks: NavItem[] = [
  aboutUs,
  understandingKafala,
  ourWork,
  ourImpact,
  getInvolved,
  resources,
  contactUs,
];

/** The footer's two link columns: the organisation, then kafala and reading. */
export const footerLinkGroups: NavGroup[] = [
  {
    group: aboutUs.group,
    links: [
      ...aboutUs.links,
      ...ourWork.links,
      ourImpact,
      getInvolved.links[0]!,
      getInvolved.links[1]!,
      contactUs,
    ],
  },
  {
    group: understandingKafala.group,
    links: [...understandingKafala.links, ...resources.links],
  },
];
