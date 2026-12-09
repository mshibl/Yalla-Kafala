import Link from "next/link";
import React from "react";
import { footerLinkGroups, navHref } from "./constants";
import type { Locale } from "../Providers/LocaleProvider";

const linkClass =
  "text-gray-300 hover:text-white transition-colors duration-300 inline-block";

/** The site's links as flat, titled lists (see footerLinkGroups). */
const QuickLinks = ({ locale }: { locale: Locale }) => (
  <>
    {footerLinkGroups.map((group) => (
      <div key={group.group.en}>
        <h3 className="mb-4 font-sans text-sm font-semibold uppercase tracking-wider text-white">
          {group.group[locale]}
        </h3>
        <ul className="space-y-3">
          {group.links.map((link) => (
            <li key={link.href}>
              <Link href={navHref(locale, link.href)} className={linkClass}>
                {link.text[locale]}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    ))}
  </>
);

export default QuickLinks;
