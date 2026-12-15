import "@/styles/globals.css";
import Script from "next/script";
import type { Metadata, Viewport } from "next";
import { GoogleTagManager } from "@next/third-parties/google";
import Navbar from "@/components/AppHeader";
import Footer from "@/components/AppFooter";
import { Toaster } from "@/components/ui/sonner";
import type { Locale } from "@/components/Providers/LocaleProvider";
import { Providers } from "@/components/Providers";
import { Analytics } from "@vercel/analytics/next";
import { MetaPixel } from "@/components/Providers/MetaPixel";
import { SiteBugReporter } from "@/components/BugReporter/SiteBugReporter";
import { notFound } from "next/navigation";
import { REGIONS, isRegion } from "@/lib/region";

export async function generateViewport({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Viewport> {
  return {
    width: "device-width",
    initialScale: 1,
    maximumScale: 5,
  };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const isArabic = locale === "ar";

  const title = isArabic ? "يلا كفالة" : "Yalla Kafala";
  const description = isArabic
    ? "يلا كفالة هي منظمة غير حكومية تحول حالة الطفل في مصر من خلال الكفالة (الحماية/التبني). مع مكاتب في مصر وسان فرانسيسكو ، نحن نقدم خيارات الرعاية المبتكرة ، خدمات الدعم ، والدعم المتطوع للأطفال فاقدي الرعاية الوالدية."
    : "Yalla Kafala is an NGO transforming child welfare in Egypt through Kafala (guardianship/adoption). With offices in Egypt and San Francisco, we offer innovative care alternatives, support services, and advocacy for children without parental care.";

  const url = `https://yallakafala.org/${locale}`;
  const imageUrl = "https://yallakafala.org/images/yk-team-1.webp";

  return {
    title,
    description,
    icons: {
      icon: [{ url: "/images/yk_logo.svg", type: "image/svg+xml" }],
    },
    alternates: {
      languages: {
        en: "/en",
        ar: "/ar",
      },
    },
    keywords: isArabic
      ? [
          "كفالة",
          "تبني",
          "أيتام",
          "مصر",
          "رعاية الأطفال",
          "حماية الطفل",
          "منظمة غير حكومية",
          "دار أيتام",
          "رعاية بديلة",
          "حقوق الطفل",
          "دعم الأطفال",
          "الأسر البديلة",
          "الرعاية الاجتماعية",
          "تمكين الأطفال",
          "العمل الخيري",
          "التطوع في مصر",
          "مساعدة الأطفال المحتاجين",
          "برامج رعاية الأيتام",
          "الأسر الكافلة",
          "حماية الأطفال المعرضين للخطر",
          "التنمية الاجتماعية",
          "الدعم النفسي للأطفال",
          "الرعاية الصحية للأيتام",
          "التعليم للأطفال المحرومين",
          "مؤسسة خيرية للأطفال",
          "يلا كفالة",
          "خدمات الدعم للأيتام",
          "تحسين حياة الأطفال",
          "الحماية الاجتماعية للأطفال",
          "مبادرات رعاية الطفل",
        ]
      : [
          "kafala",
          "adoption",
          "orphans",
          "Egypt",
          "child welfare",
          "child protection",
          "NGO",
          "orphanage",
          "alternative care",
          "children's rights",
          "child support",
          "foster families",
          "social care",
          "child empowerment",
          "charity work",
          "volunteering in Egypt",
          "helping children in need",
          "orphan care programs",
          "sponsoring families",
          "protecting at-risk children",
          "social development",
          "psychological support for children",
          "healthcare for orphans",
          "education for underprivileged children",
          "children's charity foundation",
          "Yalla Kafala",
          "support services for orphans",
          "improving children's lives",
          "social protection for children",
          "child care initiatives",
          "Egyptian adoption",
          "guardianship in Egypt",
          "child advocacy",
          "family-based care",
          "child development programs",
          "community outreach",
          "child poverty alleviation",
          "child rights advocacy",
          "sustainable child care",
          "international adoption in Egypt",
        ],
    openGraph: {
      title,
      description,
      url,
      siteName: "Yalla Kafala",
      images: [
        {
          url: imageUrl,
          width: 1200,
          height: 630,
          alt: isArabic
            ? "يلا كفالة - رعاية الأطفال في مصر"
            : "Yalla Kafala - Child Welfare in Egypt",
        },
      ],
      locale: isArabic ? "ar_EG" : "en_US",
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [imageUrl],
      creator: "@YallaKafala",
    },
    other: {
      "og:image:width": "1200",
      "og:image:height": "630",
      "og:site_name": "Yalla Kafala",
      "og:locale": isArabic ? "ar_EG" : "en_US",
      "og:locale:alternate": isArabic ? "en_US" : "ar_EG",

      // WhatsApp specific
      "og:image:secure_url": imageUrl,

      // Facebook specific (in addition to the facebook object above)
      "fb:pages": "469771757195549", // Replace with your Facebook Page ID
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-video-preview": -1,
        "max-image-preview": "large",
        "max-snippet": -1,
      },
    },
  };
}

export default async function RootLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string; region: string }>;
}) {
  const { locale, region } = await params;
  if (!isRegion(region)) notFound();
  return (
    <html dir={locale === "en" ? "ltr" : "rtl"} lang={locale}>
      <head>
        <Script id="meta-pixel" strategy="afterInteractive">
          {`
            !function(f,b,e,v,n,t,s)
            {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
            n.callMethod.apply(n,arguments):n.queue.push(arguments)};
            if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
            n.queue=[];t=b.createElement(e);t.async=!0;
            t.src=v;s=b.getElementsByTagName(e)[0];
            s.parentNode.insertBefore(t,s)}(window, document,'script',
            'https://connect.facebook.net/en_US/fbevents.js');
            fbq('init', '4669243343356860');
            fbq('track', 'PageView');
          `}
        </Script>

        <Script
          id="gtm-p8k2j6zh"
          src="https://www.googletagmanager.com/gtm.js?id=GTM-P8K2J6ZH"
          strategy="afterInteractive"
        />
        <Script id="gtm-p8k2j6zh-init" strategy="afterInteractive">
          {`
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
          `}
        </Script>
      </head>
      <body>
        <noscript>
          <img
            height="1"
            width="1"
            style={{ display: "none" }}
            alt=""
            src="https://www.facebook.com/tr?id=4669243343356860&ev=PageView&noscript=1"
          />
        </noscript>
        <GoogleTagManager gtmId="GTM-TV63ZJT2" />
        <MetaPixel />
        <Providers locale={locale as Locale} region={region}>
          <div className="min-h-screen flex flex-col">
            <Navbar locale={locale as Locale} />
            <main className="flex-grow">{children}</main>
            <Footer locale={locale as Locale} region={region} />
          </div>
          <Toaster
            toastOptions={{
              style: {
                background: "white",
              },
            }}
          />
          <Analytics />
          <SiteBugReporter showButton={false} />
        </Providers>
      </body>
    </html>
  );
}

export async function generateStaticParams() {
  // Putting this here means all pages will be generated for every region × locale. If this
  // function is put in the page, it will only statically generate that page.
  // `region` is never in public URLs: middleware rewrites eg./us. hosts to /eg/... or /us/...
  return REGIONS.flatMap((region) =>
    ["en", "ar"].map((locale) => ({ region, locale })),
  );
}
