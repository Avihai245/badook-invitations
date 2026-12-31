/**
 * The home page's "what's new" section — Hebrew. Apart from site.he.ts on purpose: that one goes to the
 * browser with every public page, and this is rendered on the server.
 */
export const newsHe = {
  eyebrow: 'חדש ב־Badook',
  title: 'כזה אירוע עוד לא ראיתם',
  subtitle: 'שלושה חידושים שעושים לכם סדר לפני האירוע, ולאורחים חוויה ביום עצמו.',
  /** {plan}: the lowest plan that includes it */
  plan: 'כלול ב־{plan}',
  cta: 'מה כלול בכל חבילה',
  items: {
    seating: {
      name: 'סידור שולחנות ב־AI',
      title: 'מעולם לא היה פשוט כל כך לעשות סדר בהושבה',
      body: 'כותבים במילים שלכם מי יושב עם מי. ה־AI מבין, והמערכת מושיבה את כולם.',
      points: ['כל משפחה יושבת יחד', 'שום דבר לא משתנה בלי האישור שלכם', 'אפשר גם לגרור אורחים בין שולחנות'],
    },
    gallery: {
      name: 'אינסטגרם לאירוע',
      title: 'לאירוע שלכם יש אינסטגרם משלו',
      body: 'האורחים סורקים קוד QR, מעלים סטוריז, תמונות וסרטונים, ועושים לייקים. הכול בגלריה פרטית של האירוע.',
      points: ['בלי אפליקציה ובלי הרשמה', 'התמונות עולות תוך כדי האירוע', 'נכנסים רק עם הקישור שלכם'],
    },
    way: {
      name: 'ניווט לשולחן',
      title: 'אף אורח לא מסתובב באולם ומחפש שולחן',
      body: 'כל אורח מקבל קישור אישי עם מספר השולחן שלו ומפת האולם, והדרך מהכניסה כבר מסומנת.',
      points: ['המפה מסתובבת עם הטלפון', 'נשמר בטלפון, גם בלי קליטה', 'בשפות של ההזמנה'],
    },
  },
  /** the animated scenes (decorative: what they show is also said in the text next to them) */
  scenes: {
    ask: 'סבתא ליד הבמה, החברים מהצבא ביחד, דוד משה לא עם דודה רחל',
    rules: ['סבתא · ליד הבמה', 'החברים מהצבא · ביחד', 'משה ורחל · בנפרד'],
    seated: 'כולם יושבים: 48 אורחים, 6 שולחנות',
    stage: 'במה',
    floor: 'רחבה',
    grandma: 'סבתא',
    moshe: 'משה',
    rachel: 'רחל',
    army: 'הצבא',
    event: 'נועה & איתי',
    you: 'הסטורי שלך',
    people: ['דנה', 'יוסי', 'מיכל'],
    likes: 'לייקים',
    caption: 'איזה ערב!',
    scan: 'סורקים ומשתפים',
    hello: 'שלום דנה',
    table: 'השולחן שלכם',
    here: 'אתם כאן',
    distance: 'כ־18 מטר מהכניסה',
  },
};
export type NewsDict = typeof newsHe;
