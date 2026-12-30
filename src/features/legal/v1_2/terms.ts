import type { LegalBlock, LegalContext, LegalDoc } from '../types';
import { termsDoc as termsV11 } from '../v1_1/terms';

/**
 * The terms of use, version 1.2: version 1.1 word for word, and what "keeping the memories" is (the
 * monthly charge offered to whoever cancels a plan after the event: features/billing/memories.ts) — a
 * paragraph in section 6 (plans) and one in section 7 (cancelling). Without a price it isn't offered,
 * and the text is version 1.1's.
 */
export function termsDoc(c: LegalContext): LegalDoc {
  const doc = termsV11(c);
  if (!(c.prices.memories > 0)) return doc;
  const price = `₪${Number.isInteger(c.prices.memories) ? c.prices.memories : c.prices.memories.toFixed(2)}`;
  const added: Record<string, LegalBlock> =
    c.locale === 'en'
      ? {
          plans: `If you cancel a paid plan after your event, you can keep the gallery and the album of your past events open to view, without new uploads, for ${price} a month (“Keeping the memories”). It is charged every month until you stop it, and they stay open for as long as it is paid. If you choose it when you cancel the plan, the first charge is made when the period you paid for ends, to the payment method already saved; if you choose it after the plan has ended, on the day you buy it. Buying a plan again stops this charge.`,
          cancel:
            'You can stop “Keeping the memories” at any time from the billing page. No further charges are made, and the gallery and the album stay open until the end of the period already paid for. After that they close to guests; the photos and videos are not deleted because of it.',
        }
      : {
          plans: `מי שמבטל חבילה בתשלום אחרי האירוע שלו יכול להשאיר את הגלריה ואת האלבום של האירועים שכבר עברו פתוחים לצפייה, בלי העלאות חדשות, תמורת ${price} לחודש (״שמירת הזיכרונות״). התשלום מתחדש בכל חודש עד שתפסיקו אותו, והם נשארים פתוחים כל עוד הוא משולם. אם בוחרים בכך בזמן ביטול החבילה, החיוב הראשון הוא בסוף התקופה ששולמה, באמצעי התשלום השמור; אם בוחרים בכך אחרי שהחבילה הסתיימה, ביום הרכישה. רכישה חדשה של חבילה מפסיקה את התשלום הזה.`,
          cancel:
            'את ״שמירת הזיכרונות״ אפשר להפסיק בכל עת בעמוד החיובים. לא יבוצעו חיובים נוספים, והגלריה והאלבום נשארים פתוחים עד סוף התקופה ששולמה. אחר כך הם נסגרים לאורחים, והתמונות והסרטונים לא נמחקים בשל כך.',
        };
  return {
    ...doc,
    sections: doc.sections.map((s) => (added[s.id] ? { ...s, body: [...s.body, added[s.id]!] } : s)),
  };
}
