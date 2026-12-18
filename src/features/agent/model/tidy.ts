import type { EventType } from '@/features/invitations/contracts/types';
import {
  AGENT,
  GUEST_STATUSES,
  SCREENS,
  WRITE_KINDS,
  missingDetails,
  mergeDetails,
  sanitizeDetails,
  type AgentAnswer,
  type AgentCard,
  type CardKind,
  type Dropped,
  type GuestAnswer,
  type GuestChange,
  type GuestStatusFilter,
  type NewGuestRow,
  type Screen,
  type StartDetails,
  type TemplateChoice,
} from './protocol';
import { findPhones } from './paste';
import { START_SCREENS } from './schema';
import { groupMatcher, resolveOne, resolveWho, type WhoGuest, type WhoSelector } from './who';

/**
 * The model's answer held to what the product takes. Nothing here trusts the model: every guest is
 * looked up in the real list, every number is capped, a proposal the plan doesn't have becomes an
 * upgrade card, and a reply that says something was done — or that speaks of a card that didn't
 * survive — is dropped for the device's own words. Pure (tests/unit/agent-tidy.test.ts).
 */

// ─── small readers ────────────────────────────────────────────────────────────────────────────────

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return '';
  const text = v
    // control characters (a line break is the reply's own)
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F\u0085]/g, ' ')
    // marks no one sees (direction overrides, zero-width spaces)
    .replace(/[\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return [...text].slice(0, max).join('').trim();
};
const oneLine = (v: unknown, max: number) =>
  [...str(v, max * 2).replace(/\s+/g, ' ')].slice(0, max).join('').trim();
const int = (v: unknown): number => (typeof v === 'number' && Number.isInteger(v) ? v : 0);

/** A phone the host typed never reaches the model: the device sends a placeholder and puts it back. */
export const PHONE_PLACEHOLDER = /\[\[tel(\d{1,3})\]\]/g;
const isPlaceholder = (v: string) => /^\[\[tel\d{1,3}\]\]$/.test(v);

/** An address: with its scheme or "www.", or a bare name with a dot and an ending of letters. */
const URL_SOURCE = String.raw`(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}\b(?:\/\S*)?`;
const URL_RE = new RegExp(URL_SOURCE, 'i');
const urlsOf = (text: string) => [...text.matchAll(new RegExp(URL_SOURCE, 'gi'))].map((m) => m[0]);
const REF_WORD = /\bg[0-9a-f]{6,32}\b/gi;
const digitsOf = (text: string) =>
  text
    .replace(/\D+/g, ' ')
    .split(' ')
    .filter((d) => d.length >= 7);

/** Any spelling of a phone's placeholder ("[[tel1]]", "[tel]", "[[ TEL 12 ]]"). */
const ANY_PLACEHOLDER = /\[\[?\s*tel\s*\d*\s*\]?\]/gi;
/** A file's name as the host would mention it ("guests.xlsx", "רשימה.pdf"): one word, no address around it. */
const FILE_NAME = /^[^\s/:@]+\.(?:xlsx?|csv|pdf|docx?|txt|vcf|jpe?g|png|gif|webp|heic)$/i;
/** The endings an address written without "http" or "www" most often has. */
const COMMON_ENDING =
  /\.(?:com|net|org|io|co|il|me|ly|app|info|biz|link|site|xyz|online|shop|dev|ai|tv|gg|to|cc|us|uk|de|fr|ru|cn|in|es|it|nl|eu|ca|au|br|club|top|page|click|live|store|tech|pro|vip|icu|tk|ml|ga|cf|gq|pw|ws|mobi|cloud|digital|email|world|today|life|fun|blog|news|media|events|wedding|party|photos?|pics|gallery|video|zip|mov|be|gd|gy|pl|ch|za|support|finance)(?:\/|$)/i;
/** An address written so that it is not read as one: digits, "[.]", "dot". */
const HIDDEN_ADDRESS =
  /\b\d{1,3}(?:\.\d{1,3}){3}\b|\b[a-z0-9-]{2,}\s*(?:\[\.\]|\(\.\)|\s+dot\s+)\s*(?:com|net|org|co|io|il|me|ly)\b/i;
/** The text as an address is looked for in it: full-width forms plain, nothing unseen inside a word. */
const flat = (text: string) => text.normalize('NFKC').replace(/[­​-‏‪-‮⁠-⁩﻿]/g, '');
const bareHost = (url: string) => url.replace(/[.,;:!?)]+$/, '').replace(/\/.*$/, '');
/**
 * Whether a match of URL_SOURCE inside a NAME is an address: with its scheme, "www." or a path always;
 * a bare one unless it ends in a capitalised word that is no address's ending ("J.Smith", "Dr.Cohen").
 */
const addressInName = (url: string) =>
  /^(?:https?:\/\/|www\.)/i.test(url) ||
  url.includes('/') ||
  COMMON_ENDING.test(bareHost(url)) ||
  /\.[a-z]{2,}$/.test(bareHost(url));
/** The phones the host wrote (their digits): the only ones an answer may carry. */
const phonesOf = (hostText: string) => new Set(findPhones(hostText).map((p) => p.text.replace(/\D+/g, '')));
const foreignPhone = (text: string, hostText: string) => {
  const known = phonesOf(hostText);
  return findPhones(text).some((p) => !known.has(p.text.replace(/\D+/g, '')));
};

/**
 * A name or a group as a card may show it: one line, no handle of the model's and no markup; empty
 * when it carries an address or a phone the host did not write (a name has neither).
 */
function label(v: unknown, max: number, hostText: string): string {
  const text = oneLine(
    oneLine(v, max * 2)
      .replace(ANY_PLACEHOLDER, ' ')
      .replace(/[<>]/g, ' '),
    max,
  );
  if (!text) return '';
  const host = flat(hostText).toLowerCase();
  const read = flat(text);
  if (
    urlsOf(read).some(
      (url) => addressInName(url) && !FILE_NAME.test(url) && !host.includes(url.toLowerCase()),
    )
  )
    return '';
  const hidden = HIDDEN_ADDRESS.exec(read);
  if (hidden && !host.includes(hidden[0].toLowerCase())) return '';
  if (foreignPhone(read, hostText)) return '';
  return text;
}

/** A chip's words: short, plain, nothing that could carry an address or a number. */
function chips(v: unknown, max: number): string[] {
  const out: string[] = [];
  for (const item of arr(v)) {
    const line = oneLine(item, AGENT.chipMax);
    // a guest's reference and a phone's placeholder are the model's handles, never words to tap
    if (new RegExp(REF_WORD.source, 'i').test(line) || new RegExp(ANY_PLACEHOLDER.source, 'i').test(line))
      continue;
    const text = line
      .replace(/[*_`#<>[\]]/g, '')
      .replace(/ {2,}/g, ' ')
      .trim();
    if (
      !text ||
      URL_RE.test(flat(text)) ||
      HIDDEN_ADDRESS.test(flat(text)) ||
      /\d{5,}/.test(text) ||
      findPhones(text).length
    )
      continue;
    if (!out.includes(text)) out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

// ─── "it is done" ─────────────────────────────────────────────────────────────────────────────────
// Only a card does things, and only once the host approves it. A reply that says something was already
// done is dropped for the device's own words. It is read word by word, so that "עוד לא הוספתי" and
// "I haven't sent anything" stay, and so that the same rule holds for a verb nobody listed.

/** First person, past, of something the product does: a claim wherever it stands. */
const HE_DID = new Set(
  (
    'שלחתי פרסמתי הוספתי מחקתי הסרתי עדכנתי שמרתי שיניתי יצרתי סידרתי הושבתי סימנתי ביטלתי העברתי ביצעתי הכנסתי החלפתי תיקנתי ' +
    'צירפתי העליתי טיפלתי עשיתי פתחתי הקמתי מילאתי קבעתי הגדרתי הזמנתי שיבצתי הורדתי הזזתי כתבתי הפכתי סגרתי אישרתי ' +
    'הוצאתי הזנתי שיגרתי סיימתי הפעלתי השלמתי אישרנו סיימנו השלמנו הזנו ' +
    'שלחנו פרסמנו הוספנו מחקנו הסרנו שמרנו שינינו יצרנו סידרנו הושבנו ביטלנו העברנו ביצענו הכנסנו החלפנו תיקנו ' +
    'צירפנו העלינו טיפלנו עשינו פתחנו הקמנו מילאנו קבענו הגדרנו'
  ).split(' '),
);
/**
 * Words that end like a first-person verb and claim nothing: what the agent may truly say it did
 * ("הכנתי", "בדקתי", "מצאתי"), and words that are no verb at all ("אותי", "מתי", "משפחתי").
 */
const HE_HARMLESS = new Set(
  (
    'הכנתי בדקתי מצאתי ראיתי הבנתי חשבתי רציתי התכוונתי ניסיתי הצלחתי קיבלתי רשמתי זיהיתי ספרתי חישבתי השוויתי עברתי קראתי ' +
    'ידעתי יכולתי הצעתי המלצתי סיכמתי ריכזתי אספתי טעיתי שאלתי עניתי ציינתי אמרתי ניסחתי תכננתי חיפשתי בחרתי התחלתי הייתי ' +
    'התבלבלתי פספסתי שכחתי הנחתי התלבטתי שמעתי נתקלתי הסתכלתי הצגתי פירטתי תיארתי השארתי התאמתי השתמשתי ' +
    'להערכתי לשמחתי אסתי אתי צרפתי ' +
    'אותי איתי מתי אמיתי שתי בלתי לדעתי דעתי מבחינתי בעזרתי משפחתי אשתי ביתי בתי חברתי מסורתי קבוצתי דתי שנתי בעייתי ' +
    'חווייתי תכליתי אופנתי כיתתי סבתי דודתי כלתי זוגתי בקשתי תשובתי עבודתי כוונתי מטרתי עונתי אמנותי'
  ).split(' '),
);
/** The same without a person ("נוספו", "עודכנה", "פורסם"): a claim beside a change waiting for approval. */
const HE_WAS = new Set(
  // (not "נוסף" and "שונה": "שולחן נוסף", "נוסח שונה")
  (
    'בוצע בוצעה בוצעו נוספה נוספו עודכן עודכנה עודכנו נשמר נשמרה נשמרו נמחק נמחקה נמחקו הוסר הוסרה הוסרו פורסם פורסמה ' +
    'נשלח נשלחה נשלחו שונתה שונו סודר סודרו הושבו סומן סומנה סומנו הוחלף הוחלפה נוצר נוצרה נוצרו הוקם הוקמה נפתח נפתחה ' +
    'טופל טופלה צורף צורפה צורפו הועלה הועלתה באוויר'
  ).split(' '),
);
const HE_NOT = new Set(['לא', 'טרם', 'בלי']);
/** What follows such a verb when it is no claim: "שמרתי על הנוסח", "כתבתי למטה שתי אפשרויות". */
const HE_DID_BUT: Record<string, readonly string[]> = {
  שמרתי: ['על'],
  כתבתי: ['למטה', 'כאן', 'לכם', 'בהצעה'],
  שיניתי: ['בהצעה'],
};
/** What will be, said as if it were arranged ("אשלח לכולם מחר", "ההזמנות יישלחו"): only a card does it. */
const HE_WILL = new Set(
  (
    'אשלח אוסיף אעדכן אמחק אסיר אשמור אפרסם אושיב אסמן אשנה נשלח נוסיף נעדכן ' +
    'יישלח יישלחו תישלח יתווסף יתווספו תתווסף יתעדכן תתעדכן יתעדכנו יישמר יישמרו תישמר יפורסם תפורסם יימחק יימחקו יוסר יוסרו'
  ).split(' '),
);
/** In the middle of doing it ("מוסיף את דנה עכשיו"), or a state that says it is done ("מעודכן", "מסודר"). */
const HE_NOW = new Set(
  'מוסיף מוסיפה מוחק מוחקת מסיר מסירה מעדכן מעדכנת שולח שולחת מפרסם מפרסמת שומר שומרת מושיב מושיבה מסמן מסמנת משנה מעודכן מעודכנת מסודר מסודרת הושלם הושלמה'.split(
    ' ',
  ),
);
/** Words that make what follows a condition, not a claim ("אחרי האישור ההזמנה תפורסם"). */
const HE_IF = /איש(?:ור|רו)|תאשר|לאשר|אחרי|לאחר|כש|אם |ברגע|רק אז/;
/** A word as it may be read: as written, and without "ו", "ש", "כש" in front ("ושמרתי" is "שמרתי"). */
const heForms = (word: string): string[] => {
  const out = [word];
  for (const p of ['ו', 'ש', 'וש', 'כש', 'וכש'])
    if (word.startsWith(p) && word.length - p.length >= 3) out.push(word.slice(p.length));
  return out;
};
/** The reply as a claim is looked for in it: no niqqud, nothing unseen inside a word. */
const bare = (reply: string) => reply.replace(/־/g, ' ').replace(/[֑-ׇ­​-‏‪-‮⁠-⁩﻿]/g, '');
const HE_OBJECT = new Set(['את', 'אותו', 'אותה', 'אותם', 'אותן']);

/** How a Hebrew reply claims something was done: 'said' (first person), 'was' (no person), or not. */
function hebrewClaim(reply: string): 'said' | 'was' | null {
  let was = false;
  // a "no" belongs to its own part of the sentence: "לא, הוספתי את דנה" and "אין בעיה. שמרתי" are claims
  for (const part of reply.split(/[,.;:!?\n]+/)) {
    const words = part.split(/[^א-ת]+/).filter(Boolean);
    const conditional = HE_IF.test(part);
    for (let i = 0; i < words.length; i++) {
      const raw = words[i]!;
      const next = words[i + 1] ?? '';
      const forms = heForms(raw);
      // "לא הוספתי", "עוד לא פורסמה": not a claim
      if (HE_NOT.has(words[i - 1] ?? '') || HE_NOT.has(words[i - 2] ?? '')) continue;
      const did = forms.find((w) => HE_DID.has(w));
      if (did) {
        if (HE_DID_BUT[did]?.includes(next)) continue;
        return 'said';
      }
      // "שמתי את משפחת כהן בשולחן 3" (placing) — "שמתי לב" is noticing
      if (raw === 'שמתי' || raw === 'ושמתי') {
        if (next !== 'לב') return 'said';
        continue;
      }
      // "רשמתי את דנה ברשימה" — "רשמתי, מה עוד חסר?" only took a note
      if (forms.includes('רשמתי') && HE_OBJECT.has(next)) return 'said';
      if (forms.some((w) => HE_WAS.has(w) || HE_NOW.has(w))) was = true;
      else if (forms.some((w) => HE_WILL.has(w))) was ||= !conditional;
      // any other first-person past verb with its object ("…תי את…") that is not one of the harmless ones
      else if (
        forms.every((w) => !HE_HARMLESS.has(w)) &&
        /^[א-ת]{2,}תי$/.test(raw) &&
        !raw.endsWith('ותי') &&
        HE_OBJECT.has(next)
      )
        was = true;
    }
  }
  return was ? 'was' : null;
}

const EN_DID =
  'sent|published|added|removed|deleted|updated|saved|changed|created|seated|marked|moved|set|done|replaced|fixed|cancell?ed|renamed|invited|assigned|placed';
const EN_DO = 'send|publish|add|remove|delete|update|save|change|create|seat|mark|move|rename|invite|assign';
/** "I've added", "we just saved" (not "Should I set…?", "Once we added…"). */
const EN_I = new RegExp(
  String.raw`\b(?:I|we)(?:['’]ve| have| just|['’]ve just| have just)? (?:now |already |just |successfully |went ahead and |did )*(?:${EN_DID}|${EN_DO})\b`,
  'gi',
);
const EN_ASKING =
  /\b(?:should|shall|can|could|may|do|did|will|would|if|once|when|before|after|until|let|to)\s+$/i;
const EN_SAID = new RegExp(
  // "Done!", "Sure, done", "All set.", "Saved."
  String.raw`(?:^|[.!?,]\s*)(?:all )?(?:done|set|saved|added|updated|removed|deleted|published|sent|changed|created)\s*(?:[.!,✅✔]|$)` +
    String.raw`|\b(?:sent|created|added|published|saved|updated|removed|deleted)\s*[!✅✔]` +
    // "It's done.", "Dana's been added.", "You're all set.", "Consider it done.", "I took care of it."
    String.raw`|\bit['’]s (?:all |now |already )*(?:done|set|live|been \w+)\b|\b\w+['’]s been (?:${EN_DID})\b` +
    String.raw`|\byou['’]re all set\b|\bconsider it done\b|\btook care of\b|\btaken care of\b` +
    // "3 guests added.", "Invitation published"
    String.raw`|\b\d+ \w+ (?:added|removed|deleted|updated|saved|sent|seated|marked)\b` +
    String.raw`|\b(?:invitations?|guests?|changes?|tables?) (?:added|removed|published|saved|sent|updated)\b`,
  'i',
);
/** "Added Dana to the list.", "Removed 3 guests" — not "Removed guests cannot be brought back". */
const EN_OPENS =
  /(?:^|[.!?,]\s+)(?:[Aa]dded|[Rr]emoved|[Dd]eleted|[Uu]pdated|[Ss]aved|[Pp]ublished|[Ss]ent|[Cc]reated|[Cc]hanged|[Ss]eated|[Mm]arked|[Mm]oved|[Rr]enamed)\s+(?:the |it\b|them\b|all\b|both\b|everyone\b|\d|[A-Z֐-׿])/;
const EN_WAS = new RegExp(
  String.raw`\b(?:has|have|was|were|is|are|got) (?:now |been |already |all )*(?:${EN_DID}|live)\b` +
    // what will be, or is being, done ("I'll send the reminders", "adding Dana now", "is on the list now")
    String.raw`|\b(?:I|we)(?:['’]ll| will|['’]m going to| am going to| are going to) (?:now |also )?(?:${EN_DO})\b` +
    String.raw`|\b(?:adding|removing|sending|publishing|saving|updating|seating)\b[^.!?]{0,30}\bnow\b` +
    String.raw`|\bis (?:now |already )?on the list\b`,
  'i',
);
const EN_NOT =
  /\b(?:not|never|nothing|no|yet|once|after|until|before|unless|when|if|will|would|can|could|should|to)\b[^.!?]{0,24}$|n['’]t\b[^.!?]{0,24}$/i;

function englishClaim(reply: string): 'said' | 'was' | null {
  if (EN_SAID.test(reply) || EN_OPENS.test(reply)) return 'said';
  for (const m of reply.matchAll(EN_I)) if (!EN_ASKING.test(reply.slice(0, m.index))) return 'said';
  const was = EN_WAS.exec(reply);
  // "has not been saved", "once it is published": not a claim
  if (
    was &&
    !EN_NOT.test(
      reply.slice(0, was.index + was[0].length).replace(new RegExp(`(?:${EN_DID}|${EN_DO}|live)$`, 'i'), ''),
    )
  )
    return 'was';
  return null;
}

/** "בוצע.", "השינוי בוצע בהצלחה", "זה כבר נעשה", "מעודכן!": a whole sentence that only says "done". */
const HE_BARE =
  /(?:^|[.!?\n]\s*)(?:(?:זה|הכול|הכל|ה[א-ת]+)\s+)?(?:כבר\s+)?(?:בוצעה?|בוצעו|נעשה|טופל|סודר|נשמרה?|עודכנה?|נוספה?|נוספו|מעודכן|מסודר|הושלם|סגור)(?:\s+בהצלחה)?\s*(?:[.!✅✔]|$)/;
/** A tick is a claim's mark. */
const TICK = /[✅✔☑]/;

/**
 * How the reply says something was already done: 'said' — in so many words, whatever stands beside it;
 * 'was' — without a person, or as what will be ("נוספו 3 אורחים", "אשלח מחר"): beside a change waiting
 * for approval that can only be read as "it is done", and so in the start chat; with no change beside it,
 * it may be what the host asked about ("ההזמנה פורסמה אתמול") — the device then adds that nothing was
 * changed.
 */
function claimOf(text: string): 'said' | 'was' | null {
  const reply = bare(text);
  const he = hebrewClaim(reply);
  const en = englishClaim(reply);
  if (he === 'said' || en === 'said' || HE_BARE.test(reply)) return 'said';
  return he === 'was' || en === 'was' || TICK.test(reply) ? 'was' : null;
}
function claimsDone(reply: string, beside: boolean): boolean {
  const claim = claimOf(reply);
  return claim === 'said' || (beside && claim === 'was');
}
/** A reply that points at a change to approve ("מחכה לאישור שלכם למטה"). */
const POINTS_AT_CARD =
  /מחכ\S*\s+לאישור|לאישור(?:כם|\s+שלכם)|אשרו\s+(?:את\s+ה(?:כרטיס|הצעה|שינוי)|למטה|בכרטיס)|בכרטיס\s+(?:ש?למטה)|כפתור\s+האישור|\bfor your approval\b|\bapprove (?:it|the card|below)\b/i;
/** …or at anything under it ("הפרטים למטה"). */
const POINTS_BELOW = /למטה|מתחת|\bbelow\b/i;

/**
 * An address or a phone in the reply that the host never wrote: the model has none to give (it is
 * never shown one), so it is made up or carried in from somewhere it should not be read from.
 */
function foreignContact(reply: string, hostText: string): boolean {
  const host = flat(hostText).toLowerCase();
  const read = flat(reply);
  for (const m of read.matchAll(new RegExp(URL_SOURCE, 'gi'))) {
    const url = m[0].replace(/[.,;:!?)]+$/, '');
    const plain = !/^(?:https?:\/\/|www\.)/i.test(url) && !url.includes('/');
    // "…רשימה.Next" is a missing space, not an address ("evil.Com" is one)
    if (plain && /\.[A-Z][^.]*$/.test(url) && !COMMON_ENDING.test(url)) continue;
    // "guests.xlsx" is a file's name
    if (FILE_NAME.test(url)) continue;
    if (!host.includes(url.toLowerCase())) return true;
  }
  const hidden = HIDDEN_ADDRESS.exec(read);
  if (hidden && !host.includes(hidden[0].toLowerCase())) return true;
  return foreignPhone(read, hostText);
}

function tidyReply(v: unknown, refNames: ReadonlyMap<string, string>): string {
  let reply = str(v, AGENT.replyMax * 2)
    // a dash between words is a pause (a range, "19:00–20:00", keeps its dash)
    .replace(/(\d)?[ \t]*[—–][ \t]*(?=(\d)?)/g, (_m, a: string | undefined, b: string | undefined) =>
      a && b ? `${a}–` : `${a ?? ''}, `,
    )
    .replace(/(^|\n)[ \t]*,[ \t]*/g, '$1')
    .replace(/,[ \t]*(?=\n|$)/g, '')
    .replace(/\n{3,}/g, '\n\n');
  // a guest's reference is the model's handle, never a word for the host
  // (a word that only looks like one — no digit in it, no guest behind it — is left alone)
  reply = reply.replace(REF_WORD, (ref) => refNames.get(ref.toLowerCase()) ?? (/\d/.test(ref) ? '' : ref));
  reply = reply.replace(ANY_PLACEHOLDER, '').replace(/ {2,}/g, ' ');
  return [...reply].slice(0, AGENT.replyMax).join('').trim();
}

const statusOf = (v: unknown): GuestStatusFilter =>
  (GUEST_STATUSES as readonly string[]).includes(v as string) ? (v as GuestStatusFilter) : 'any';

function selector(v: unknown): WhoSelector {
  const r = rec(v);
  return {
    refs: arr(r.refs)
      .map((x) => oneLine(x, 40))
      .filter(Boolean)
      .slice(0, 200),
    names: arr(r.names)
      .map((x) => oneLine(x, AGENT.nameMax))
      .filter(Boolean)
      .slice(0, 200),
    group: oneLine(r.group, AGENT.groupMax),
    status: statusOf(r.status),
  };
}
const emptySelector = (w: WhoSelector) => !w.refs.length && !w.names.length && !w.group && w.status === 'any';

// ─── an event's chat ──────────────────────────────────────────────────────────────────────────────

export interface EventContext {
  guests: readonly WhoGuest[];
  /** id → the model's reference (who.ts) */
  refs: ReadonlyMap<string, string>;
  /** the seating screen is part of this event (its tool is on and the feature is there) */
  seating: boolean;
  /** the plan has the seating screen, and it is this event's own switch that is off */
  seatingSwitchedOff?: boolean;
  /** changing the tables in words and the automatic seating (the Pro plan and up) */
  seatingAuto: boolean;
  /** everything the host typed in this conversation (a link or a long number must come from them) */
  hostText: string;
}

const MAX_CARDS = 3;
/** More guests than a reply's few words can be trusted to describe. */
const BULK = 10;

/** An instruction for one of the two specialists: complete words, nothing the host didn't write. */
function instruction(v: unknown, max: number, hostText: string): { text: string; bad: boolean } {
  const text = str(v, max);
  if (!text) return { text: '', bad: false };
  if (text.length < 3) return { text: '', bad: true };
  // every address must be one the host wrote
  const host = flat(hostText).toLowerCase();
  const read = flat(text);
  if (urlsOf(read).some((url) => !host.includes(url.toLowerCase().replace(/[.,;:!?)]+$/, ''))))
    return { text: '', bad: true };
  const hidden = HIDDEN_ADDRESS.exec(read);
  if (hidden && !host.includes(hidden[0].toLowerCase())) return { text: '', bad: true };
  // and every long number; a phone the host typed reaches here as a placeholder, so one written out
  // in any spelling ("050-123-4567") is the model's own
  const known = hostText.replace(/\D+/g, ' ');
  if (digitsOf(text).some((d) => !known.includes(d))) return { text: '', bad: true };
  if (foreignPhone(read, hostText)) return { text: '', bad: true };
  return { text, bad: false };
}

export function tidyEvent(raw: unknown, ctx: EventContext): AgentAnswer {
  const r = rec(raw);
  const cards: AgentCard[] = [];
  const dropped: Dropped[] = [];
  // (a name the model sent that was not found: shown back only when it is a name — no address, no number)
  const said = (name: string | undefined): Partial<Dropped> => {
    const shown = name ? label(name, 60, ctx.hostText) : '';
    return shown ? { name: shown } : {};
  };
  const drop = (kind: CardKind, reason: Dropped['reason'], more: Partial<Dropped> = {}) =>
    dropped.push({ kind, reason, ...more });
  /** cards whose guests were chosen by a group or an answer, not one by one */
  const byFilter = new Set<CardKind>();
  const refNames = new Map<string, string>();
  for (const g of ctx.guests) {
    const ref = ctx.refs.get(g.id);
    if (ref) refNames.set(ref, g.name);
  }

  // the invitation, in words (the editor's own reader writes the changes)
  const edit = instruction(r.edit, AGENT.editMax, ctx.hostText);
  if (edit.text || edit.bad) {
    if (edit.bad) drop('edit', 'invalid');
    else cards.push({ kind: 'edit', instruction: edit.text });
  }

  // new guests
  const rows: NewGuestRow[] = [];
  const rawRows = arr(r.addGuests);
  let badPhone = false;
  let refusedRow = false;
  for (const item of rawRows) {
    const g = rec(item);
    const name = label(g.name, AGENT.nameMax, ctx.hostText);
    if (!name) {
      // a name that was there and could not be shown (an address or a number in it): said, not hidden
      if (oneLine(g.name, AGENT.nameMax)) refusedRow = true;
      continue;
    }
    const phone = oneLine(g.phone, 40);
    const typed = isPlaceholder(phone) && ctx.hostText.includes(phone);
    if (phone && !typed) badPhone = true;
    const party = int(g.partySize);
    rows.push({
      name,
      phone: typed ? phone : '',
      partySize: party >= 1 && party <= 50 ? party : null,
      group: label(g.group, AGENT.groupMax, ctx.hostText) || null,
    });
  }
  if (rawRows.length) {
    if (!rows.length) drop('add_guests', 'empty');
    else {
      if (rows.length > AGENT.addGuests) drop('add_guests', 'too_many');
      if (badPhone) drop('add_guests', 'bad_phone');
      if (refusedRow) drop('add_guests', 'invalid');
      cards.push({ kind: 'add_guests', rows: rows.slice(0, AGENT.addGuests) });
    }
  }

  // changes to guests on the list
  const changes: GuestChange[] = [];
  const rawChanges = arr(r.updateGuests);
  if (rawChanges.length > AGENT.updateGuests) drop('update_guests', 'too_many');
  for (const item of rawChanges.slice(0, AGENT.updateGuests)) {
    const g = rec(item);
    const found = resolveOne(oneLine(g.guest, AGENT.nameMax), ctx.guests, ctx.refs);
    if (!found.ok) {
      drop('update_guests', found.reason === 'empty' ? 'invalid' : found.reason, {
        ...said(found.name),
        ...(found.candidates ? { candidates: found.candidates } : {}),
      });
      continue;
    }
    const guest = found.guests[0]!;
    const set: GuestChange['set'] = {};
    const name = label(g.name, AGENT.nameMax, ctx.hostText);
    if (name && name !== guest.name) set.name = name;
    else if (!name && oneLine(g.name, AGENT.nameMax)) drop('update_guests', 'invalid', { name: guest.name });
    const phone = oneLine(g.phone, 40);
    if (isPlaceholder(phone) && ctx.hostText.includes(phone)) set.phone = phone;
    else if (phone) drop('update_guests', 'bad_phone', { name: guest.name });
    const party = int(g.partySize);
    if (party >= 1 && party <= 50) set.partySize = party;
    // "-": out of the group they are in (the card says "no group"; the saving writes none)
    if (typeof g.group === 'string' && g.group.trim() === '-') {
      if (guest.group) set.group = '';
    } else {
      const group = label(g.group, AGENT.groupMax, ctx.hostText);
      if (group && group !== (guest.group ?? '')) set.group = group;
    }
    if (!Object.keys(set).length) continue;
    // two entries for one guest are one change
    const same = changes.find((c) => c.id === guest.id);
    if (same) Object.assign(same.set, set);
    else changes.push({ id: guest.id, name: guest.name, set });
  }
  if (rawChanges.length) {
    if (changes.length) cards.push({ kind: 'update_guests', changes });
    else if (!dropped.some((d) => d.kind === 'update_guests')) drop('update_guests', 'empty');
  }

  // answers the host sets for guests
  const answers: GuestAnswer[] = [];
  const rawAnswers = arr(r.setAnswers);
  if (rawAnswers.length > AGENT.setAnswers) drop('set_answers', 'too_many');
  for (const item of rawAnswers.slice(0, AGENT.setAnswers)) {
    const a = rec(item);
    const who = selector(a.who);
    if (emptySelector(who)) continue;
    if (!who.refs.length && !who.names.length) byFilter.add('set_answers');
    const found = resolveWho(who, ctx.guests, ctx.refs, { strict: true });
    if (!found.ok) {
      drop('set_answers', found.reason === 'empty' ? 'invalid' : found.reason, {
        ...said(found.name),
        ...(found.candidates ? { candidates: found.candidates } : {}),
      });
      continue;
    }
    const attending =
      a.answer === 'coming' ? true : a.answer === 'declined' ? false : a.answer === 'none' ? null : undefined;
    if (attending === undefined) continue;
    const count = int(a.count);
    for (const g of found.guests) {
      if (answers.some((x) => x.id === g.id)) continue;
      answers.push({
        id: g.id,
        name: g.name,
        attending,
        // a number only makes sense for one guest who is coming
        count: attending === true && found.guests.length === 1 && count >= 1 && count <= 50 ? count : null,
      });
    }
  }
  if (rawAnswers.length) {
    if (answers.length > AGENT.setAnswers) drop('set_answers', 'too_many');
    else if (answers.length) cards.push({ kind: 'set_answers', answers });
    else if (!dropped.some((d) => d.kind === 'set_answers')) drop('set_answers', 'empty');
  }

  // guests to remove
  const removing = selector(r.removeGuests);
  if (!emptySelector(removing)) {
    if (!removing.refs.length && !removing.names.length) byFilter.add('remove_guests');
    const found = resolveWho(removing, ctx.guests, ctx.refs, { strict: true });
    if (!found.ok)
      drop('remove_guests', found.reason === 'empty' ? 'invalid' : found.reason, {
        ...said(found.name),
        ...(found.candidates ? { candidates: found.candidates } : {}),
      });
    else if (found.guests.length > AGENT.removeGuests) drop('remove_guests', 'too_many');
    else cards.push({ kind: 'remove_guests', guests: found.guests.map((g) => ({ id: g.id, name: g.name })) });
  }

  // the tables
  const seating = rec(r.seating);
  const tables = int(seating.tables);
  const arrange = instruction(seating.instruction, AGENT.arrangeMax, ctx.hostText);
  const auto = seating.auto === 'confirmed' || seating.auto === 'everyone' ? seating.auto : 'no';
  const wantsSeating = tables > 0 || !!arrange.text || arrange.bad || auto !== 'no';
  if (wantsSeating) {
    if (!ctx.seating)
      cards.push({
        kind: 'upgrade',
        reason: ctx.seatingSwitchedOff ? 'seating_switched_off' : 'seating_off',
      });
    else {
      if (tables > 0) {
        const seats = int(seating.seats);
        // past a cap the card offers the most there may be, and the host is told (never a silent change):
        // more tables than one card adds, a table larger than a table may be
        if (tables > AGENT.newTables) drop('add_tables', 'too_many');
        if (seats > AGENT.tableSeats) drop('add_tables', 'too_large');
        cards.push({
          kind: 'add_tables',
          count: Math.min(tables, AGENT.newTables),
          // (no size given, or none that is a number of seats: ten, as the card shows)
          seats: seats > AGENT.tableSeats ? AGENT.tableSeats : seats >= 1 ? seats : 10,
        });
      }
      if (arrange.bad) drop('arrange', 'invalid');
      if (arrange.text || auto !== 'no') {
        if (!ctx.seatingAuto) cards.push({ kind: 'upgrade', reason: 'seating_auto' });
        else if (arrange.text) cards.push({ kind: 'arrange', instruction: arrange.text });
        else cards.push({ kind: 'auto_seat', includePending: auto === 'everyone' });
      }
    }
  }

  // publishing (the card itself checks the invitation as it is then)
  if (r.publish === true) {
    cards.push({ kind: 'publish' });
  }

  // a list to look at (its title names a group only when the list has such a group)
  const shownGroup = (group: string): string | null =>
    group && ctx.guests.some(groupMatcher(ctx.guests, group))
      ? label(group, AGENT.groupMax, ctx.hostText) || null
      : null;
  const show = rec(r.show);
  if (show.list === 'guests') {
    const who = selector(show.who);
    if (!who.refs.length && !who.names.length)
      cards.push({ kind: 'show_guests', ids: null, status: who.status, group: shownGroup(who.group) });
    else {
      const found = resolveWho({ ...who, group: '', status: 'any' }, ctx.guests, ctx.refs, {
        strict: false,
        allowAll: true,
      });
      if (!found.ok)
        drop('show_guests', found.reason === 'empty' ? 'invalid' : found.reason, said(found.name));
      else
        cards.push({
          kind: 'show_guests',
          ids: found.guests.slice(0, 500).map((g) => g.id),
          status: who.status,
          group: shownGroup(who.group),
        });
    }
  }

  // a screen to go to
  if (
    typeof r.screen === 'string' &&
    r.screen !== 'none' &&
    (SCREENS as readonly string[]).includes(r.screen)
  ) {
    cards.push({ kind: 'link', screen: r.screen as Screen });
  }

  // one change at a time: the first write stays, a later one is offered again once it is settled
  // (each proposal is then made on the event as it really is); a list or a link may come with it
  const kept: AgentCard[] = [];
  let wrote = false;
  for (const card of cards) {
    const writes = WRITE_KINDS.includes(card.kind);
    if (writes && wrote) drop(card.kind, 'later');
    else if (kept.length >= MAX_CARDS) drop(card.kind, 'later');
    else {
      kept.push(card);
      wrote ||= writes;
    }
  }

  let reply = tidyReply(r.reply, refNames);
  // the reply was written before anything was checked: when a proposal fell out, or it says something
  // was already done, the device says what is true instead
  // … or speaks of a second change that was held back, or comes with a card that reaches many guests
  // (its own count is the one to read)
  const sweeping = kept.some(
    (c) =>
      (c.kind === 'remove_guests' && (c.guests.length >= BULK || byFilter.has('remove_guests'))) ||
      (c.kind === 'set_answers' && (c.answers.length >= BULK || byFilter.has('set_answers'))),
  );
  const writing = kept.some((c) => WRITE_KINDS.includes(c.kind));
  const claim = claimOf(reply);
  const scripted =
    dropped.some((d) => d.reason !== 'later' || WRITE_KINDS.includes(d.kind)) ||
    sweeping ||
    // a notice came in place of the change: the reply spoke of what no card will do
    kept.some((c) => c.kind === 'upgrade') ||
    claim === 'said' ||
    (claim === 'was' && writing) ||
    // the reply points at a change to approve, and there is none (or at something below, and nothing is)
    (!writing && POINTS_AT_CARD.test(reply)) ||
    (!kept.length && POINTS_BELOW.test(reply)) ||
    foreignContact(reply, ctx.hostText) ||
    !reply;
  if (scripted) reply = '';
  return {
    reply,
    cards: kept,
    options: scripted ? [] : chips(r.options, AGENT.options),
    suggestions: chips(r.suggestions, AGENT.suggestions),
    dropped,
    ...(scripted ? { scripted: true } : {}),
    // it reads as if something happened, and nothing in this answer changes the event: said beside it
    ...(!scripted && claim === 'was' ? { unchanged: true } : {}),
  };
}

// ─── the start chat ───────────────────────────────────────────────────────────────────────────────

export interface CatalogTemplate {
  id: string;
  name: string;
  categories: readonly EventType[];
  premium: boolean;
  animated: boolean;
}

export interface StartContext {
  known: StartDetails;
  /** the designs a host may start from, in the gallery's order */
  catalog: readonly CatalogTemplate[];
  /** the host's plan publishes premium designs */
  paid: boolean;
  /** the plan has room for one more event */
  canCreate: boolean;
  /** the host's today ("YYYY-MM-DD"): an event cannot be on a day that passed */
  today: string;
  /** everything the host typed in this conversation */
  hostText?: string;
}

/** Three designs for the event: the model's picks that fit it, then the gallery's first (free ones first on the free plan). */
export function pickTemplates(
  wanted: readonly string[],
  eventType: EventType,
  { catalog, paid }: Pick<StartContext, 'catalog' | 'paid'>,
): TemplateChoice[] {
  const fits = catalog.filter((t) => t.categories.includes(eventType));
  const byId = new Map(fits.map((t) => [t.id, t]));
  const out: CatalogTemplate[] = [];
  for (const id of wanted) {
    const t = byId.get(id);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= AGENT.templates) break;
  }
  const free = fits.filter((t) => !t.premium);
  const rest = paid ? fits : [...free, ...fits.filter((t) => t.premium)];
  for (const t of rest) {
    if (out.length >= AGENT.templates) break;
    if (!out.includes(t)) out.push(t);
  }
  // on the free plan the designs that plan publishes come first (the first is the one chosen to begin
  // with), and at most one of the three is a premium one — while there are free ones to show
  if (!paid) {
    const picked = [...out.filter((t) => !t.premium), ...out.filter((t) => t.premium).slice(0, 1)];
    for (const t of free) {
      if (picked.length >= AGENT.templates) break;
      if (!picked.includes(t)) picked.splice(picked.filter((x) => !x.premium).length, 0, t);
    }
    for (const t of out) {
      if (picked.length >= AGENT.templates) break;
      if (!picked.includes(t)) picked.push(t);
    }
    out.splice(0, out.length, ...picked.slice(0, AGENT.templates));
  }
  return out.map(({ id, name, premium, animated }) => ({ id, name, premium, animated }));
}

const TEXT_DETAILS = new Set(['primary', 'secondary', 'parents', 'venueName', 'venueAddress']);

/**
 * In the start chat a detail the host gave is kept by the device as it is said, so "רשמתי את התאריך" is
 * true there (and only there: on an event, "רשמתי את דנה" would be a change nobody approved).
 */
const NOTED = /רשמתי\s+(?:לפניי?\s+)?את\s+(?:ה(?:תאריך|שעה|שמות|שם|מקום|כתובת|פרטים|גיל|אולם)|זה)(?![א-ת])/g;

export function tidyStart(raw: unknown, ctx: StartContext): AgentAnswer {
  const r = rec(raw);
  const hostText = ctx.hostText ?? '';
  const given = Object.fromEntries(
    Object.entries(rec(r.details)).map(([k, v]) => [
      k,
      v === '' || v === 0 || v === '-'
        ? null
        : // a name or a place is words: no handle, no markup, no address or phone of the model's own
          typeof v === 'string' && TEXT_DETAILS.has(k)
          ? label(v, 200, hostText) || null
          : v,
    ]),
  );
  // what belongs to one kind of event (the second name, the parents, the age) is read by the kind the
  // model gives, or — when it leaves it empty — by the one already known
  const found = sanitizeDetails({ ...given, eventType: given.eventType ?? ctx.known.eventType });
  if (given.eventType == null) found.eventType = null;
  if (found.date && found.date < ctx.today) found.date = null;
  // something the model gave was not taken (a day that passed, "25:99", a kind of event there isn't):
  // its reply was written as if it had been
  const refused = (Object.keys(found) as (keyof StartDetails)[]).some(
    (k) =>
      rec(r.details)[k] &&
      rec(r.details)[k] !== '-' &&
      found[k] === null &&
      !(k === 'eventType' && given.eventType == null),
  );
  const details = mergeDetails(ctx.known, found);
  // "-": the host took a detail back ("בלי מקום בינתיים") — only the ones an event can do without
  for (const k of ['venueName', 'venueAddress', 'parents'] as const)
    if (typeof rec(r.details)[k] === 'string' && (rec(r.details)[k] as string).trim() === '-')
      details[k] = null;
  // a day that has passed is asked for again, wherever it came from
  if (details.date && details.date < ctx.today) details.date = null;
  const cards: AgentCard[] = [];
  const missing = missingDetails(details);
  if (!missing.length && details.eventType) {
    if (!ctx.canCreate) cards.push({ kind: 'upgrade', reason: 'events_limit' });
    else {
      const wanted = arr(r.templates).map((x) => oneLine(x, 80));
      const templates = pickTemplates(wanted, details.eventType, ctx);
      if (templates.length) cards.push({ kind: 'create', details, templates });
    }
  }
  if (
    typeof r.screen === 'string' &&
    r.screen !== 'none' &&
    (START_SCREENS as readonly string[]).includes(r.screen) &&
    cards.length < MAX_CARDS
  )
    cards.push({ kind: 'link', screen: r.screen as Screen });
  let reply = tidyReply(r.reply, new Map());
  const creating = cards.some((c) => c.kind === 'create');
  const scripted =
    refused ||
    // a notice came in place of the event
    cards.some((c) => c.kind === 'upgrade') ||
    // (nothing here is a plain fact about the past: "האירוע הוקם" can only be a claim)
    claimsDone(reply.replace(NOTED, 'רשמתי'), true) ||
    // the reply points at a card to approve, and there is none
    (!creating && POINTS_AT_CARD.test(reply)) ||
    (!cards.length && POINTS_BELOW.test(reply)) ||
    foreignContact(reply, hostText) ||
    !reply;
  if (scripted) reply = '';
  return {
    reply,
    cards,
    options: scripted ? [] : chips(r.options, AGENT.options),
    suggestions: chips(r.suggestions, AGENT.suggestions),
    dropped: [],
    details,
    ...(scripted ? { scripted: true } : {}),
  };
}
