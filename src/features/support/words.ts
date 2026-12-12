/**
 * The words of a question that carry its subject (Hebrew and English): what the assistant's manual
 * search (chat.ts, without the API) and the guide's search (guide/search.ts) both leave out or fold
 * together. Pure — the server and the browser share it.
 */

/** Words that say nothing about the subject (how, what, can I…) — never a reason to pick a line. */
export const STOP = new Set(
  (
    'מה איך את של על עם אני זה זו זאת אפשר יש אין לא כן מי או גם רק כל אם הוא היא אנחנו אתם שלי שלנו לי לנו ' +
    'אותו אותה למה מתי איפה כמה האם בבקשה תודה רוצה רוצים צריך צריכה צריכים עושים לעשות אצלי שם פה ' +
    'how what the a an to do does did i is are be can could my in on of for with it you me and or where when why ' +
    'please want need there this that'
  ).split(' '),
);
/** Hebrew prefixes (ו/ה/ב/ל/מ/ש/כ) off a longer word, so "ההזמנה" meets "הזמנה". */
export const stem = (w: string) => w.replace(/^[והבלמשכ](?=\p{L}{3,})/u, '');
