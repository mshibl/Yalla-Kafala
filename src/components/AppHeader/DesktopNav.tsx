import React from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import {
  isExternalHref,
  isNavGroup,
  navHref,
  navigationLinks,
} from "@/components/AppFooter/constants";
import LanguageSwitcher from "./LanguageSwitcher";
import DonateNowModal from "@/components/Donate/DonateNowModal";

interface DesktopNavProps {
  locale: "en" | "ar";
  onSwitchLanguage: () => void;
}

const itemClass =
  "text-[15px] text-gray-800 hover:text-primary transition-colors duration-300 font-medium whitespace-nowrap";

export const DesktopNav: React.FC<DesktopNavProps> = ({
  locale,
  onSwitchLanguage,
}) => {
  return (
    <nav className="hidden xl:flex items-center gap-5">
      {navigationLinks.map((item) =>
        isNavGroup(item) ? (
          <div className="relative group" key={item.group.en}>
            <button
              type="button"
              className={`${itemClass} inline-flex items-center gap-1`}
              aria-haspopup="true"
            >
              {item.group[locale]}
              <ChevronDown
                className="h-4 w-4 transition-transform duration-300 group-hover:rotate-180 group-focus-within:rotate-180"
                aria-hidden="true"
              />
            </button>
            {/* pt-2 bridges the gap so the menu stays open on the way down */}
            <div className="absolute start-0 top-full pt-2 opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible transition-all duration-300 z-50">
              <div className="w-64 bg-white shadow-lg rounded-lg overflow-hidden">
                {item.links.map((link) => (
                  <Link
                    key={link.href}
                    href={navHref(locale, link.href)}
                    target={isExternalHref(link.href) ? "_blank" : undefined}
                    rel={
                      isExternalHref(link.href)
                        ? "noopener noreferrer"
                        : undefined
                    }
                    className="block px-4 py-2.5 text-gray-700 hover:bg-primary hover:text-white focus:bg-primary focus:text-white transition-colors duration-200"
                  >
                    {link.text[locale]}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <Link
            key={item.href}
            href={navHref(locale, item.href)}
            className={`${itemClass} relative after:absolute after:bottom-0 after:start-0 after:h-0.5 after:w-0 after:bg-primary after:transition-all after:duration-300 hover:after:w-full`}
          >
            {item.text[locale]}
          </Link>
        ),
      )}

      <LanguageSwitcher locale={locale} onSwitchLanguage={onSwitchLanguage} />

      <DonateNowModal
        locale={locale}
        className="inline-flex items-center whitespace-nowrap rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white shadow-sm transition-colors duration-300 hover:bg-primary/90"
      >
        {locale === "en" ? "Donate Now" : "تبرع الآن"}
      </DonateNowModal>
    </nav>
  );
};

export default DesktopNav;
