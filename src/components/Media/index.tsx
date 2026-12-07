import type { Locale } from "@/components/Providers/LocaleProvider";
import PageHeader from "@/components/ui/PageHeader";
import SocialCards from "@/components/SocialCards";

const t = {
  eyebrow: { en: "Media", ar: "الإعلام" },
  title: { en: "Watch and follow our story", ar: "شاهد قصتنا وتابعها" },
  lede: {
    en: "See how Yalla Kafala began, and follow us for our latest posts and videos.",
    ar: "شاهد كيف بدأت يلا كفالة، وتابعنا لأحدث منشوراتنا وفيديوهاتنا.",
  },
  videoTitle: {
    en: "The Beginning of Yalla Kafala",
    ar: "بداية يلا كفالة",
  },
  followTitle: { en: "Follow us", ar: "تابعنا" },
};

/** The Media page: our video and our channels. */
const Media = ({ locale }: { locale: Locale }) => (
  <div className="min-h-screen bg-gradient-to-b from-primary/[0.06] to-white">
    <section className="px-6 pt-28 pb-10 md:pt-36 md:pb-14">
      <PageHeader
        width="max-w-5xl"
        eyebrow={t.eyebrow[locale]}
        title={t.title[locale]}
        lede={t.lede[locale]}
      />
    </section>

    <section className="container mx-auto px-6 pb-12">
      <div className="mx-auto max-w-5xl">
        <h2 className="mb-5 text-2xl font-semibold text-gray-900">
          {t.videoTitle[locale]}
        </h2>
        <div className="aspect-video overflow-hidden rounded-2xl bg-gray-900 shadow-sm">
          <iframe
            src="https://drive.google.com/file/d/10-tEgqmXrlWadpQm_Z4NlZtkmQqcfRIg/preview"
            title={t.videoTitle[locale]}
            className="h-full w-full"
            allow="autoplay"
            allowFullScreen
          />
        </div>
      </div>
    </section>

    <section className="container mx-auto px-6 pb-20">
      <div className="mx-auto max-w-5xl">
        <h2 className="mb-5 text-2xl font-semibold text-gray-900">
          {t.followTitle[locale]}
        </h2>
        <SocialCards />
      </div>
    </section>
  </div>
);

export default Media;
