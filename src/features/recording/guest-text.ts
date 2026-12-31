import type { Locale } from '@/features/invitations/contracts/types';

/** The recording notice on guests' pages, in every invitation language. */
export const GUEST_TEXT: Record<
  Locale,
  {
    label: string;
    /** the short notice */
    notice: string;
    close: string;
    /** the question, where a permission is needed first (site/region.ts) */
    body: string;
    allow: string;
    refuse: string;
    more: string;
  }
> = {
  he: {
    label: 'הודעה על עוגיות',
    notice: 'העמוד משתמש בעוגיות, גם למדידה ולשיפור השירות.',
    close: 'הבנתי',
    body: 'באישורכם נקליט את השימוש בעמוד (גלילה ולחיצות) בעזרת Microsoft Clarity ועוגיות, כדי לשפר אותו. הטקסטים ומה שתכתבו מוסתרים.',
    allow: 'אישור',
    refuse: 'לא, תודה',
    more: 'פרטים',
  },
  en: {
    label: 'Cookie notice',
    notice: 'This page uses cookies, also to measure and improve the service.',
    close: 'Got it',
    body: 'With your permission we record how this page is used (scrolling and taps) with Microsoft Clarity and cookies, to improve it. The texts and anything you type are hidden.',
    allow: 'Allow',
    refuse: 'No, thanks',
    more: 'Details',
  },
  ru: {
    label: 'Уведомление о cookie',
    notice: 'Страница использует файлы cookie, в том числе для измерений и улучшения сервиса.',
    close: 'Понятно',
    body: 'С вашего разрешения мы записываем, как используется страница (прокрутка и нажатия), с помощью Microsoft Clarity и файлов cookie, чтобы улучшить её. Тексты и всё, что вы вводите, скрыты.',
    allow: 'Разрешить',
    refuse: 'Нет, спасибо',
    more: 'Подробнее',
  },
  ar: {
    label: 'إشعار ملفات تعريف الارتباط',
    notice: 'تستخدم هذه الصفحة ملفات تعريف الارتباط، أيضًا للقياس وتحسين الخدمة.',
    close: 'حسنًا',
    body: 'بموافقتكم نسجّل طريقة استخدام الصفحة (التمرير والنقرات) بواسطة Microsoft Clarity وملفات تعريف الارتباط لتحسينها. النصوص وكل ما تكتبونه مخفية.',
    allow: 'موافقة',
    refuse: 'لا، شكرًا',
    more: 'التفاصيل',
  },
  fr: {
    label: 'Avis sur les cookies',
    notice: 'Cette page utilise des cookies, aussi pour mesurer et améliorer le service.',
    close: 'Compris',
    body: 'Avec votre accord, nous enregistrons l’utilisation de cette page (défilement et clics) avec Microsoft Clarity et des cookies, afin de l’améliorer. Les textes et ce que vous écrivez sont masqués.',
    allow: 'Autoriser',
    refuse: 'Non, merci',
    more: 'Détails',
  },
  es: {
    label: 'Aviso de cookies',
    notice: 'Esta página usa cookies, también para medir y mejorar el servicio.',
    close: 'Entendido',
    body: 'Con su permiso grabamos cómo se usa esta página (desplazamiento y toques) con Microsoft Clarity y cookies, para mejorarla. Los textos y lo que escriba quedan ocultos.',
    allow: 'Permitir',
    refuse: 'No, gracias',
    more: 'Detalles',
  },
  am: {
    label: 'የኩኪ ማሳወቂያ',
    notice: 'ይህ ገጽ ኩኪዎችን ይጠቀማል፣ ለመለካትና አገልግሎቱን ለማሻሻልም ጭምር።',
    close: 'ገባኝ',
    body: 'በፈቃድዎ ገጹን ለማሻሻል አጠቃቀሙን (ማሸብለልና መንካት) በ Microsoft Clarity እና በኩኪዎች እንቀዳለን። ጽሑፎቹና የሚጽፉት ሁሉ የተደበቁ ናቸው።',
    allow: 'እፈቅዳለሁ',
    refuse: 'አይ፣ አመሰግናለሁ',
    more: 'ዝርዝሮች',
  },
};
