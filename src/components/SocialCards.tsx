import { socials } from "@/components/AppFooter/constants";
import { socialIcons, socialLabels } from "@/components/AppFooter/SocialList";

/** Yalla Kafala's social channels as cards on a light background. */
const SocialCards = ({ only }: { only?: string[] }) => (
  <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
    {socials
      .filter((social) => !only || only.includes(social.name))
      .map((social) => {
        const Icon = socialIcons[social.name];
        const label = socialLabels[social.name] ?? social.name;
        return (
          <li key={social.name}>
            <a
              href={social.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-4 rounded-2xl bg-white p-5 font-semibold text-gray-900 shadow-sm ring-1 ring-primary/10 transition-shadow hover:shadow-md"
            >
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                {Icon ? <Icon className="h-5 w-5" aria-hidden /> : null}
              </span>
              <bdi dir="ltr">{label}</bdi>
            </a>
          </li>
        );
      })}
  </ul>
);

export default SocialCards;
