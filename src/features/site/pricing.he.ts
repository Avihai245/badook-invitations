/**
 * The pricing section's explanations and its comparison table — Hebrew. Apart from site.he.ts on
 * purpose: that one goes to the browser with every public page, and these are rendered on the server.
 */
export const pricingHe = {
  /** above what a paid plan adds */
  plus: { pro: 'כל מה שבחינם, ועוד:', business: 'כל מה שב־Pro, ועוד:' },
  /** what each capability does for the host, in one plain line */
  features: {
    create: {
      title: 'יצירת הזמנה עם AI',
      body: 'מספרים על האירוע בכמה מילים, וההזמנה נבנית לבד עם השמות, התאריך והמקום.',
    },
    edit: {
      title: 'שינוי ההזמנה במילים',
      body: 'כותבים מה לשנות, למשל ״פתיחה חגיגית יותר״, רואים את השינוי ומאשרים.',
    },
    seating_auto: {
      title: 'סידור שולחנות עם AI',
      body: 'כותבים מי יושב עם מי, והמערכת מושיבה את כולם. אפשר גם לגרור אורחים לשולחנות על מפת האולם.',
    },
    seating_guide: {
      title: 'ניווט לשולחן',
      body: 'כל אורח מקבל בטלפון את מספר השולחן שלו ומפה עם הדרך אליו מהכניסה.',
    },
    planning: {
      title: 'תכנון האירוע',
      body: 'משימות עם תאריכים, תקציב וספקים, הכול במקום אחד.',
    },
    analytics: {
      title: 'תובנות',
      body: 'רואים כמה אורחים פתחו את ההזמנה וכמה ענו.',
    },
    live_gallery: {
      title: 'האינסטגרם של האירוע',
      body: 'גלריה חיה ופרטית לאירוע: האורחים סורקים קוד QR, מעלים סטוריז, תמונות וסרטונים ועושים לייקים. בלי אפליקציה.',
    },
    album: {
      title: 'אלבום אחרי האירוע',
      body: 'בבוקר שאחרי, התמונות מהגלריה מסתדרות לבד לאלבום מעוצב, עם קישור לשיתוף.',
    },
    checkin: {
      title: 'צ׳ק־אין בכניסה',
      body: 'סורקים קוד או מחפשים שם בכניסה, ורואים בזמן אמת מי הגיע ואיזה שולחן התמלא.',
    },
    projector: {
      title: 'מסך באולם',
      body: 'התמונות של האורחים מוקרנות על מסך או טלוויזיה באולם, וחדשות נכנסות תוך שניות.',
    },
    auto_reel: {
      title: 'סרט הרגעים',
      body: 'סרט קצר של עד 90 שניות מהתמונות והסרטונים בגלריה, ערוך לפי הקצב של השיר.',
    },
    ai_photos: {
      title: 'תמונות AI עם בעלי השמחה',
      body: 'אורח שלא הספיק להצטלם איתכם יוצר תמונה משותפת עם AI, בסגנון שהוא בוחר.',
    },
  },
  /** {packs}: packItem for each pack */
  packs: 'צריכים עוד הודעות וואטסאפ? מוסיפים חבילה חד־פעמית: {packs}.',
  packItem: '{n} הודעות ב־{price}',
  compare: {
    title: 'Badook מול שירותים אחרים',
    subtitle: 'ההזמנה הדיגיטלית בחינם. משדרגים רק אם רוצים עוד.',
    /** the two prices side by side, over the table */
    product: 'כמה עולה הזמנה דיגיטלית לאירוע?',
    ours: 'ב־Badook',
    free: 'בחינם',
    /** {guests} */
    oursNote: 'הזמנה מעוצבת, עד {guests} מוזמנים, ושולחים מהוואטסאפ שלכם',
    oursNoteRsvp: 'הזמנה מעוצבת ואישורי הגעה, עד {guests} מוזמנים, ושולחים מהוואטסאפ שלכם',
    others: 'באתרי הזמנות בתשלום',
    from: 'החל מ־{price}',
    othersNote: 'להזמנה דיגיטלית אחת',
    caption: 'מה יש ב־Badook ומה יש בשירותי אישורי הגעה אחרים',
    feature: 'מה מקבלים',
    othersColumn: 'אחרים',
    has: { yes: 'יש', some: 'רק בחלק', none: 'לא צוין' },
    only: 'יכולת מתקדמת',
    rows: {
      invitation: 'הזמנה דיגיטלית',
      rsvp: 'אישורי הגעה',
      seating: 'סידור שולחנות',
      seating_auto: 'סידור שולחנות עם AI',
      planning: 'משימות, תקציב וספקים',
      create: 'יצירת הזמנה עם AI',
      live_gallery: 'האינסטגרם של האירוע: גלריה חיה מהאורחים',
      checkin: 'צ׳ק־אין בכניסה',
      edit: 'שינוי ההזמנה במילים',
      seating_guide: 'ניווט אישי לשולחן, עם מפה',
      projector: 'תמונות האורחים על מסך באולם',
      auto_reel: 'סרט רגעים לפי קצב השיר',
      ai_photos: 'תמונות AI עם בעלי השמחה',
    },
    /** {date} {pro} {business} */
    note: 'לפי מה שפורסם באתרים של שירותי הזמנות ואישורי הגעה בישראל, {date}. יש גם שירותים שמציעים הזמנה בסיסית בחינם. מקף פירושו שהיכולת לא הוזכרה בעמודים שבדקנו. מה שמסומן Pro כלול במסלול Pro, {pro} לחודש, ומה שמסומן Business כלול במסלול Business, {business} לחודש. חלק מהשירותים מציעים גם שיחות טלפון לאורחים, ואנחנו לא. מחירים ומבצעים עשויים להשתנות.',
    date: 'דצמבר 2026',
  },
};
export type PricingDict = typeof pricingHe;
