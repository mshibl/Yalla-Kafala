type Section = { title: string; body?: string[]; items?: string[] };

type Copy = {
  title: string;
  lastUpdated: string;
  intro: string;
  sections: Section[];
  contactTitle: string;
  contactIntro: string;
  emailLabel: string;
  phoneLabel: string;
  addressLabel: string;
};

/**
 * What the site collects and who it shares it with. Keep in step with the
 * code: newsletter (Convex + EmailOctopus), analytics (PostHog, Google Tag
 * Manager, Vercel Analytics), advertising (Meta Pixel), donations
 * (Givebutter, CIB / Paymob), the Facebook posts on the homepage (Meta Graph
 * API) and admin login (Clerk).
 * The Meta app's "Privacy Policy URL" and "User data deletion" point here.
 */
export const LAST_UPDATED = "2026-12-12";

export const translations: Record<"en" | "ar", Copy> = {
  en: {
    title: "Privacy Policy",
    lastUpdated: "Last updated",
    intro:
      "Yalla Kafala respects your privacy. This policy explains what personal information we collect when you visit our websites (yallakafala.org, eg.yallakafala.org and us.yallakafala.org), how we use it, who we share it with, and the choices you have.",
    sections: [
      {
        title: "1. Information you give us",
        items: [
          "Newsletter: your email address and, if you enter it, your name. We store them in our own database and in EmailOctopus, the service that sends our newsletter.",
          "Messages: anything you send us by email, phone or WhatsApp, such as your name, contact details and questions about kafala.",
          "Donations: when you donate, your name, email address, the amount and the date reach us from our payment provider, so we can thank you and issue receipts.",
        ],
      },
      {
        title: "2. Information collected automatically",
        body: [
          "When you browse the site we collect usage information: the pages you visit, the page you came from, your browser and device type, your approximate location (country or city, from your IP address) and the time of your visit. We use PostHog, Google Tag Manager (with Google Analytics) and Vercel Analytics for this. These tools may set cookies or similar identifiers in your browser.",
          "We also use the Meta Pixel, a tool from Meta (Facebook and Instagram), to measure how well our ads work and to show our ads to people who have visited the site. It tells Meta which pages you visit and may set cookies in your browser. Meta handles this information under its own privacy policy, and you can manage ad preferences in your Facebook or Instagram settings.",
          "We also set a small cookie that remembers which version of the site (Egypt or international) you use.",
        ],
      },
      {
        title: "3. Payments",
        body: [
          "We never see or store your full card number. Online card payments are entered on, and processed by, our payment providers: Givebutter on the international site, and CIB and its payment partner Paymob on the Egypt site. Bank transfers go directly to our bank. Each provider handles your payment details under its own privacy policy.",
        ],
      },
      {
        title: "4. Facebook content",
        body: [
          "Our homepage shows recent posts from Yalla Kafala's own Facebook Page. We fetch these posts through Meta's Graph API using our Page's access, and we store the post text, images and links to display them. We do not use Facebook Login and we do not collect any information about visitors' Facebook accounts. Images in these posts may load from Facebook's servers.",
        ],
      },
      {
        title: "5. How we use your information",
        items: [
          "To send you our newsletter and updates you asked for.",
          "To answer your questions and support families through the kafala process.",
          "To process donations, send receipts and keep the financial records the law requires.",
          "To understand how the site is used and improve it.",
          "To measure our ads on Facebook and Instagram and show them to people who visited the site.",
          "To keep the site and our staff accounts secure.",
        ],
      },
      {
        title: "6. Who we share it with",
        body: [
          "We do not sell or rent your personal information. We share it only with the service providers that run the site for us, and only as much as they need:",
        ],
        items: [
          "Convex (database) and Vercel (hosting).",
          "EmailOctopus (newsletter).",
          "PostHog, Google and Vercel (analytics).",
          "Meta (advertising measurement, through the Meta Pixel).",
          "Givebutter, CIB and Paymob (payments).",
          "Clerk (sign-in for Yalla Kafala staff only; visitors do not create accounts).",
        ],
      },
      {
        title: "7. How long we keep it",
        body: [
          "We keep newsletter details until you unsubscribe or ask us to delete them. We keep messages for as long as we need them to help you. We keep donation records for as long as the law requires for financial and tax purposes. Analytics data is kept by our analytics providers under their own retention settings.",
        ],
      },
      {
        title: "8. Your rights and choices",
        items: [
          "Unsubscribe from the newsletter at any time using the link at the bottom of every email.",
          "Ask us for a copy of the personal information we hold about you.",
          "Ask us to correct or delete your personal information.",
          "Block or delete cookies in your browser settings. The site still works without analytics cookies.",
        ],
      },
      {
        title: "9. Deleting your data",
        body: [
          'To delete your data, email info@yallakafala.org with the subject "Delete my data" and the email address or name you used with us. We will delete your information, except records the law requires us to keep, and confirm by email within 30 days. This also applies to any information that reached us through Facebook.',
        ],
      },
      {
        title: "10. Children",
        body: [
          "Our site is meant for adults. We do not knowingly collect personal information from children. If you believe a child has given us personal information, contact us and we will delete it.",
        ],
      },
      {
        title: "11. Security",
        body: [
          "We use reputable providers, encrypted connections (HTTPS) and restricted staff access to protect your information. No method of sending or storing data is completely secure, but we work to protect it.",
        ],
      },
      {
        title: "12. Changes to this policy",
        body: [
          "We may update this policy from time to time. The date at the top of this page shows when it last changed.",
        ],
      },
    ],
    contactTitle: "Contact us",
    contactIntro:
      "For questions about this policy or your personal information, contact us:",
    emailLabel: "Email",
    phoneLabel: "Phone",
    addressLabel: "Address",
  },
  ar: {
    title: "سياسة الخصوصية",
    lastUpdated: "آخر تحديث",
    intro:
      "تحترم يلا كفالة خصوصيتك. توضح هذه السياسة المعلومات الشخصية التي نجمعها عند زيارتك لمواقعنا (yallakafala.org وeg.yallakafala.org وus.yallakafala.org)، وكيف نستخدمها، ومع من نشاركها، والخيارات المتاحة لك.",
    sections: [
      {
        title: "1. المعلومات التي تقدمها لنا",
        items: [
          "النشرة الإخبارية: بريدك الإلكتروني واسمك إذا أدخلته. نحفظهما في قاعدة بياناتنا وفي EmailOctopus، الخدمة التي ترسل نشرتنا الإخبارية.",
          "الرسائل: كل ما ترسله إلينا عبر البريد الإلكتروني أو الهاتف أو واتساب، مثل اسمك وبيانات التواصل وأسئلتك عن الكفالة.",
          "التبرعات: عند التبرع يصلنا من مزود الدفع اسمك وبريدك الإلكتروني والمبلغ والتاريخ، لنشكرك ونصدر لك الإيصالات.",
        ],
      },
      {
        title: "2. المعلومات التي تُجمع تلقائيًا",
        body: [
          "عند تصفحك للموقع نجمع معلومات الاستخدام: الصفحات التي تزورها، والصفحة التي جئت منها، ونوع المتصفح والجهاز، وموقعك التقريبي (الدولة أو المدينة، من عنوان IP)، ووقت الزيارة. نستخدم لذلك PostHog وGoogle Tag Manager (مع Google Analytics) وVercel Analytics. قد تضع هذه الأدوات ملفات تعريف الارتباط (كوكيز) أو معرّفات مشابهة في متصفحك.",
          "كما نستخدم Meta Pixel، وهي أداة من Meta (فيسبوك وإنستغرام)، لقياس فعالية إعلاناتنا ولعرض إعلاناتنا على من زاروا الموقع. ترسل هذه الأداة إلى Meta الصفحات التي تزورها، وقد تضع ملفات تعريف ارتباط في متصفحك. تتعامل Meta مع هذه المعلومات وفق سياسة الخصوصية الخاصة بها، ويمكنك إدارة تفضيلات الإعلانات من إعدادات فيسبوك أو إنستغرام.",
          "كما نضع ملف تعريف ارتباط صغيرًا يتذكر نسخة الموقع التي تستخدمها (مصر أو الدولية).",
        ],
      },
      {
        title: "3. المدفوعات",
        body: [
          "لا نرى رقم بطاقتك كاملًا ولا نحفظه أبدًا. تُدخل بيانات الدفع بالبطاقة وتُعالج لدى مزودي الدفع: Givebutter على الموقع الدولي، والبنك التجاري الدولي (CIB) وشريكه Paymob على موقع مصر. أما التحويلات البنكية فتذهب مباشرة إلى حسابنا البنكي. يتعامل كل مزود مع بيانات الدفع وفق سياسة الخصوصية الخاصة به.",
        ],
      },
      {
        title: "4. محتوى فيسبوك",
        body: [
          "تعرض صفحتنا الرئيسية أحدث المنشورات من صفحة يلا كفالة على فيسبوك. نجلب هذه المنشورات عبر واجهة Graph API من Meta باستخدام صلاحيات صفحتنا، ونحفظ نص المنشورات وصورها وروابطها لعرضها. لا نستخدم تسجيل الدخول بفيسبوك، ولا نجمع أي معلومات عن حسابات الزوار على فيسبوك. قد تُحمّل صور هذه المنشورات من خوادم فيسبوك.",
        ],
      },
      {
        title: "5. كيف نستخدم معلوماتك",
        items: [
          "لإرسال النشرة الإخبارية والتحديثات التي طلبتها.",
          "للرد على أسئلتك ودعم الأسر خلال رحلة الكفالة.",
          "لمعالجة التبرعات وإرسال الإيصالات والاحتفاظ بالسجلات المالية التي يتطلبها القانون.",
          "لفهم طريقة استخدام الموقع وتحسينه.",
          "لقياس إعلاناتنا على فيسبوك وإنستغرام وعرضها على من زاروا الموقع.",
          "لحماية الموقع وحسابات فريق العمل.",
        ],
      },
      {
        title: "6. مع من نشارك معلوماتك",
        body: [
          "لا نبيع معلوماتك الشخصية ولا نؤجرها. نشاركها فقط مع مزودي الخدمات الذين يشغّلون الموقع لصالحنا، وبالقدر الذي يحتاجونه فقط:",
        ],
        items: [
          "Convex (قاعدة البيانات) وVercel (الاستضافة).",
          "EmailOctopus (النشرة الإخبارية).",
          "PostHog وGoogle وVercel (التحليلات).",
          "Meta (قياس الإعلانات، عبر Meta Pixel).",
          "Givebutter والبنك التجاري الدولي (CIB) وPaymob (المدفوعات).",
          "Clerk (تسجيل الدخول لفريق يلا كفالة فقط؛ لا ينشئ الزوار حسابات).",
        ],
      },
      {
        title: "7. مدة الاحتفاظ بالمعلومات",
        body: [
          "نحتفظ ببيانات النشرة الإخبارية حتى تلغي اشتراكك أو تطلب حذفها. ونحتفظ بالرسائل طالما احتجنا إليها لمساعدتك. ونحتفظ بسجلات التبرعات للمدة التي يتطلبها القانون لأغراض مالية وضريبية. أما بيانات التحليلات فيحتفظ بها مزودوها وفق إعداداتهم.",
        ],
      },
      {
        title: "8. حقوقك وخياراتك",
        items: [
          "إلغاء الاشتراك في النشرة الإخبارية في أي وقت عبر الرابط أسفل كل رسالة.",
          "طلب نسخة من المعلومات الشخصية التي نحتفظ بها عنك.",
          "طلب تصحيح معلوماتك الشخصية أو حذفها.",
          "حظر ملفات تعريف الارتباط أو حذفها من إعدادات متصفحك. يعمل الموقع دون ملفات التحليلات.",
        ],
      },
      {
        title: "9. حذف بياناتك",
        body: [
          'لحذف بياناتك، راسلنا على info@yallakafala.org بعنوان "حذف بياناتي" مع البريد الإلكتروني أو الاسم الذي استخدمته معنا. سنحذف معلوماتك، باستثناء السجلات التي يُلزمنا القانون بالاحتفاظ بها، ونؤكد لك ذلك بالبريد الإلكتروني خلال 30 يومًا. ينطبق ذلك أيضًا على أي معلومات وصلتنا عبر فيسبوك.',
        ],
      },
      {
        title: "10. الأطفال",
        body: [
          "موقعنا موجّه للبالغين. لا نجمع عن قصد معلومات شخصية من الأطفال. إذا كنت تعتقد أن طفلًا قدّم لنا معلومات شخصية، تواصل معنا وسنحذفها.",
        ],
      },
      {
        title: "11. الأمان",
        body: [
          "نستخدم مزودين موثوقين واتصالات مشفرة (HTTPS) وصلاحيات محدودة لفريق العمل لحماية معلوماتك. لا توجد وسيلة لنقل البيانات أو تخزينها آمنة تمامًا، لكننا نعمل على حمايتها.",
        ],
      },
      {
        title: "12. التغييرات على هذه السياسة",
        body: [
          "قد نحدّث هذه السياسة من وقت لآخر. يوضح التاريخ أعلى هذه الصفحة آخر تحديث لها.",
        ],
      },
    ],
    contactTitle: "تواصل معنا",
    contactIntro: "لأي أسئلة حول هذه السياسة أو معلوماتك الشخصية، تواصل معنا:",
    emailLabel: "البريد الإلكتروني",
    phoneLabel: "الهاتف",
    addressLabel: "العنوان",
  },
};
