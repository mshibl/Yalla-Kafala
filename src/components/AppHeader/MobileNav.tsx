import React from "react";
import { X, ChevronDown, Menu } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import {
  isExternalHref,
  isNavGroup,
  navHref,
  navigationLinks,
} from "@/components/AppFooter/constants";
import LanguageSwitcher from "./LanguageSwitcher";
import type { Locale } from "../Providers/LocaleProvider";
import DonateNowModal from "@/components/Donate/DonateNowModal";

interface MobileNavProps {
  locale: Locale;
  mobileMenuOpen: boolean;
  setMobileMenuOpen: (open: boolean) => void;
  onSwitchLanguage: () => void;
}

const slug = (text: string) => text.toLowerCase().replace(/\s/g, "-");

export const MobileNav: React.FC<MobileNavProps> = ({
  locale,
  mobileMenuOpen,
  setMobileMenuOpen,
  onSwitchLanguage,
}) => {
  // One submenu open at a time, keyed by the group's English name.
  const [openGroup, setOpenGroup] = React.useState<string | null>(null);

  const close = () => {
    setMobileMenuOpen(false);
    setOpenGroup(null);
  };

  const slideIn = (delayMs: number) => ({
    className: cn(
      "transform transition-all duration-300",
      mobileMenuOpen ? "translate-x-0 opacity-100" : "translate-x-10 opacity-0",
    ),
    style: { transitionDelay: mobileMenuOpen ? `${delayMs}ms` : "0ms" },
  });

  return (
    <>
      {/* Mobile Menu Button */}
      <button
        className="xl:hidden text-gray-700 z-50"
        onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
        aria-label="Toggle menu"
      >
        {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
      </button>

      {/* Mobile Navigation */}
      <div
        className={cn(
          "fixed inset-0 bg-white/95 backdrop-blur-lg z-40 flex flex-col px-10 pt-24 pb-10 overflow-y-auto transition-all duration-300 ease-in-out xl:hidden",
          mobileMenuOpen
            ? "opacity-100 pointer-events-auto"
            : "opacity-0 pointer-events-none",
        )}
      >
        <div className="my-auto flex flex-col items-center space-y-5">
          {navigationLinks.map((item, idx) => {
            const motion = slideIn(50 + idx * 40);
            if (!isNavGroup(item)) {
              return (
                <Link
                  key={item.href}
                  href={navHref(locale, item.href)}
                  className={cn(
                    "text-xl text-gray-800 font-semibold hover:text-primary",
                    motion.className,
                  )}
                  style={motion.style}
                  onClick={close}
                >
                  {item.text[locale]}
                </Link>
              );
            }
            const isOpen = openGroup === item.group.en;
            const listId = `${slug(item.group.en)}-mobile-links`;
            return (
              <div
                key={item.group.en}
                className={cn(
                  "w-full flex flex-col items-center",
                  motion.className,
                )}
                style={motion.style}
              >
                <button
                  className="flex items-center gap-2 text-xl text-gray-800 font-semibold hover:text-primary transition-colors duration-300 focus:outline-none"
                  onClick={() => setOpenGroup(isOpen ? null : item.group.en)}
                  aria-expanded={isOpen}
                  aria-controls={listId}
                  type="button"
                >
                  {item.group[locale]}
                  <ChevronDown
                    className={cn(
                      "h-5 w-5 transition-transform duration-300",
                      isOpen ? "rotate-180" : "rotate-0",
                    )}
                    aria-hidden="true"
                  />
                </button>
                <div
                  id={listId}
                  className={cn(
                    "flex flex-col items-center space-y-2 overflow-hidden transition-all duration-300",
                    isOpen ? "max-h-80 mt-2 opacity-100" : "max-h-0 opacity-0",
                  )}
                  aria-hidden={!isOpen}
                >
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
                      tabIndex={isOpen ? undefined : -1}
                      className="text-base text-gray-700 hover:text-primary transition-colors"
                      onClick={close}
                    >
                      {link.text[locale]}
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}

          {(() => {
            const motion = slideIn(50 + navigationLinks.length * 40);
            return (
              <div
                className={cn(
                  "w-full flex flex-col items-center gap-4 pt-2",
                  motion.className,
                )}
                style={motion.style}
              >
                <LanguageSwitcher
                  locale={locale}
                  isMobile={true}
                  onSwitchLanguage={onSwitchLanguage}
                />
                <DonateNowModal
                  locale={locale}
                  className="primary-button"
                  onTriggerClick={close}
                >
                  {locale === "en" ? "Donate Now" : "تبرع الآن"}
                </DonateNowModal>
              </div>
            );
          })()}
        </div>
      </div>
    </>
  );
};

export default MobileNav;
