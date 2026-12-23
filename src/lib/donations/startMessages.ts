/**
 * What the donor reads for each refusal of `POST /api/donate/start`
 * (YKPAY plan item 7, R10): one message per code, in English and Arabic.
 * The codes and their rules are in `convex/lib/donationStart.ts`.
 */
import type {
  DonationChangeCode,
  DonationStartCode,
} from "../../../convex/lib/donationStart";

export type DonationStartMessage = { en: string; ar: string };

export const DONATION_START_MESSAGES: Readonly<
  Record<DonationStartCode, DonationStartMessage>
> = {
  CLOSED: {
    en: "Online donations are closed right now. You can still give by bank transfer using the account numbers below.",
    ar: "التبرع عبر الإنترنت متوقف حاليًا. يمكنك التبرع بالتحويل البنكي باستخدام أرقام الحسابات بالأسفل.",
  },
  AMOUNT_TOO_SMALL: {
    en: "The smallest donation is 5 EGP. Please enter 5 EGP or more.",
    ar: "أقل مبلغ للتبرع هو ٥ جنيهات. من فضلك أدخل ٥ جنيهات أو أكثر.",
  },
  AMOUNT_NOT_WHOLE: {
    en: "Please enter a whole number of pounds, with no piastres.",
    ar: "من فضلك أدخل مبلغًا بالجنيه الكامل، بدون قروش.",
  },
  AMOUNT_REFUSED: {
    en: "This amount couldn't be accepted. Please try a smaller amount.",
    ar: "تعذّر قبول هذا المبلغ. من فضلك جرّب مبلغًا أصغر.",
  },
  TOO_MANY_ATTEMPTS: {
    en: "Too many attempts. Please wait a few minutes and try again.",
    ar: "محاولات كثيرة. من فضلك انتظر بضع دقائق ثم حاول مرة أخرى.",
  },
  UNAVAILABLE: {
    en: "Online payment isn't available at the moment. Please try again later, or give by bank transfer.",
    ar: "الدفع عبر الإنترنت غير متاح حاليًا. من فضلك حاول لاحقًا، أو تبرع بالتحويل البنكي.",
  },
  INVALID_FORM: {
    en: "Please check your name, email and phone number, and tick the consent box.",
    ar: "من فضلك راجع اسمك وبريدك الإلكتروني ورقم هاتفك، وضع علامة في مربع الموافقة.",
  },
  IN_PROGRESS: {
    en: "Your donation is being prepared. Please wait a moment and try again.",
    ar: "جارٍ تجهيز تبرعك. من فضلك انتظر لحظة ثم حاول مرة أخرى.",
  },
  ALREADY_PAID: {
    en: "This donation has already been received. Thank you! Reload the page to make another one.",
    ar: "تم استلام هذا التبرع بالفعل. شكرًا لك! أعد تحميل الصفحة لتتبرع مرة أخرى.",
  },
  ALREADY_RETURNED: {
    en: "This donation was paid and then returned to you. Reload the page to make a new one.",
    ar: "تم دفع هذا التبرع ثم رد المبلغ إليك. أعد تحميل الصفحة لتتبرع من جديد.",
  },
  BOT_CHECK: {
    en: "We couldn't check that this request came from a person. Reload the page and try again, or give by bank transfer.",
    ar: "لم نتمكن من التأكد من أن هذا الطلب من شخص حقيقي. أعد تحميل الصفحة وحاول مرة أخرى، أو تبرع بالتحويل البنكي.",
  },
  MONTHLY_CARD_ONLY: {
    en: "Monthly donations are by card only. To give by mobile wallet, choose One time.",
    ar: "التبرع الشهري بالبطاقة فقط. للتبرع بالمحفظة الإلكترونية، اختر «مرة واحدة».",
  },
  MONTHLY_OFF: {
    en: "Monthly donations aren't available right now. You can give once instead.",
    ar: "التبرع الشهري غير متاح حاليًا. يمكنك التبرع مرة واحدة بدلًا من ذلك.",
  },
};

/**
 * INVALID_FORM on the donor page: it has only an amount, so the donate
 * form's text about the name, email and phone would make no sense there.
 */
export const CHANGE_INVALID_FORM_MESSAGE: DonationStartMessage = {
  en: "Please check the amount and try again.",
  ar: "من فضلك راجع المبلغ ثم حاول مرة أخرى.",
};

/**
 * What the donor page shows for each refusal of `POST
 * /api/donate/manage/change` (YKPAY-18) beyond the start codes above.
 */
export const DONATION_CHANGE_MESSAGES: Readonly<
  Record<DonationChangeCode, DonationStartMessage>
> = {
  SESSION_EXPIRED: {
    en: "This page has expired. Open the link in your latest email again, or ask for a new link.",
    ar: "انتهت صلاحية هذه الصفحة. افتح الرابط في أحدث رسالة وصلتك مرة أخرى، أو اطلب رابطًا جديدًا.",
  },
  NOT_CHANGEABLE: {
    en: "This monthly donation can't be changed now, because it is stopping or has stopped.",
    ar: "لا يمكن تغيير هذا التبرع الشهري الآن، لأنه قيد الإيقاف أو تم إيقافه.",
  },
  CHANGE_OPEN: {
    en: "A change to this donation is already waiting for payment. Finish it in the other window, or try again in an hour.",
    ar: "هناك تغيير لهذا التبرع في انتظار الدفع بالفعل. أكمله في النافذة الأخرى، أو حاول مرة أخرى بعد ساعة.",
  },
};
