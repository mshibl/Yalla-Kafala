import {
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  type LucideIcon,
} from "lucide-react";
import type { Locale } from "@/components/Providers/LocaleProvider";
import type { Region } from "@/lib/region";
import {
  hasOfficialPhone,
  officeAddresses,
  officialContact,
} from "@/constants/contact";

type Item = {
  icon: LucideIcon;
  label: string;
  value: string;
  href: string;
  /** Show the value left to right, even on the Arabic site. */
  ltr?: boolean;
  external?: boolean;
};

const getItems = (locale: Locale, region: Region): Item[] => [
  {
    icon: Mail,
    label: locale === "en" ? "Email" : "البريد الإلكتروني",
    value: officialContact.email,
    href: `mailto:${officialContact.email}`,
    ltr: true,
  },
  ...(hasOfficialPhone
    ? [
        {
          icon: Phone,
          label: locale === "en" ? "Phone" : "الهاتف",
          value: officialContact.phoneDisplay,
          href: `tel:${officialContact.phone}`,
          ltr: true,
        },
        {
          icon: MessageCircle,
          label: locale === "en" ? "WhatsApp" : "واتساب",
          value: locale === "en" ? "Chat with us" : "راسلنا",
          href: officialContact.whatsappUrl,
          external: true,
        },
      ]
    : []),
  {
    icon: MapPin,
    label: locale === "en" ? "Office" : "المكتب",
    value: officeAddresses[region].text[locale],
    href: officeAddresses[region].mapUrl,
    external: true,
  },
];

/** The ways to reach Yalla Kafala, as cards. Used on the homepage and Contact Us. */
export const ContactDetails = ({
  locale,
  region,
}: {
  locale: Locale;
  region: Region;
}) => (
  <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    {getItems(locale, region).map(
      ({ icon: Icon, label, value, href, ltr, external }) => (
        <li key={label}>
          <a
            href={href}
            target={external ? "_blank" : undefined}
            rel={external ? "noopener noreferrer" : undefined}
            className="flex h-full flex-col gap-3 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-primary/10 transition-shadow hover:shadow-md"
          >
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Icon className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold text-gray-500">{label}</span>
            <span className="break-words font-medium text-gray-900">
              {ltr ? <bdi dir="ltr">{value}</bdi> : value}
            </span>
          </a>
        </li>
      ),
    )}
  </ul>
);

export default ContactDetails;
