/**
 * Whether a message to the system's WhatsApp number asks to stop getting messages: a STOP-like word,
 * alone or with one more ("הסר", "STOP!", "הסירו אותי", "Stop promotions") — anything longer is a guest
 * talking, not a request. The webhook puts the phone on the do-not-send list.
 */
const STOP_WORDS = new Set([
  'stop',
  'unsubscribe',
  'הסר',
  'הסרה',
  'הסירו',
  'להסיר',
  'עצור',
  'הפסק',
  'הפסיקו',
]);
/**
 * "It reached me by mistake" — the footer of every message offers it: a stop only as the whole message
 * ("טעות"), never as part of one ("טעות, התכוונתי שכן"). "בטל" isn't a stop at all: a guest writing
 * "בטל הגעה" is talking about their answer.
 */
const WRONG_WORDS = new Set(['טעות', 'wrong', 'ошибка', 'خطأ', 'erreur', 'error', 'ስህተት']);

export function isStopRequest(text: string): boolean {
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 1 && WRONG_WORDS.has(words[0]!)) return true;
  return words.length > 0 && words.length <= 2 && STOP_WORDS.has(words[0]!);
}
