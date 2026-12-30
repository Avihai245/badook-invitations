import 'server-only';
import { migrateDocument } from '@/features/invitations/contracts/migrate';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import { endOfDayUtc, eventRange } from '@/features/invitations/lib/dates';
import { EVENT_PHRASE } from '@/features/invitations/lib/event-phrases';
import { notifyReply } from '@/features/invitations/server/notify';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import { postSession, type InboundMessage, type SendResult } from './cloud-api';
import { guestLocale } from './languages';
import { parseCountReply } from './count-reply';
import { isStopRequest } from './opt-out';
import { guestDocument } from '@/features/invitations/server/rsvp-access';
import { parseReplyPayload, withAnswerButtons, type RsvpAnswer } from './rsvp-buttons';

/**
 * What guests send to the system's number (docs/whatsapp-setup.md §19), each message handled once
 * however often Meta delivers it (whatsapp_inbound):
 *   · a tap on the invitation's or the follow-up's buttons is the guest's answer — recorded, the host
 *     told as by the form, and the guest gets a confirmation with a button to their own invitation
 *     (to add who's coming, food preferences, or change their mind);
 *   · a stop word ("הסר", "טעות", STOP…) puts the phone on the do-not-send list, confirmed once;
 *   · anything else written by a guest of an invitation is kept for the host to see, with one
 *     automatic answer a day pointing back to their invitation.
 * The answers go out inside the 24 hours the guest's own message opens: free-form, no template.
 */

type Rpc = <T>(fn: string, args: Record<string, unknown>) => Promise<T>;
const rpc: Rpc = async <T>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
};

interface RsvpGuest {
  guestId: string;
  name: string;
  phone: string | null;
  partySize: number | null;
  language: string | null;
  token: string;
  invitationId: string;
  slug: string;
  published: boolean;
  document: unknown;
  attending: boolean | null;
  /** how many their latest answer counts (adults and children), when it says they're coming */
  adults?: number | null;
}

interface Recorded {
  /** not handled yet: first delivery, or a delivery whose handling failed before */
  new: boolean;
  /** Meta delivered it before */
  retry?: boolean;
  invitationId?: string | null;
  guestId?: string | null;
  repliedToday?: boolean;
  /** a copy of one still being handled */
  busy?: boolean;
}

const heCount = (adults: number, children: number) =>
  [
    adults === 1 ? 'מבוגר אחד' : adults ? `${adults} מבוגרים` : '',
    children === 1 ? 'ילד אחד' : children ? `${children} ילדים` : '',
  ]
    .filter(Boolean)
    .reduce((a, b) => (a ? `${a} ${/^\d/.test(b) ? 'ו-' : 'ו'}${b}` : b), '');
const enCount = (adults: number, children: number) =>
  [
    adults ? `${adults} ${adults === 1 ? 'adult' : 'adults'}` : '',
    children ? `${children} ${children === 1 ? 'child' : 'children'}` : '',
  ]
    .filter(Boolean)
    .join(' and ');

/** What the guest is told back, in their language (the invitation's when it isn't one of these). */
export const REPLY_TEXT: Record<
  'he' | 'en',
  {
    yes: (name: string, event: string, count: number) => string;
    /** "yes" from a guest invited with more than one person: the count is theirs to give, at the link */
    howMany: (name: string) => string;
    /** the guest's number, written back after being asked, recorded */
    counted: (name: string, adults: number, children: number) => string;
    /** more than they were invited with: theirs to ask for in the invitation */
    countOver: (name: string) => string;
    /** asked how many, and what they wrote isn't a number we can read: asked once more */
    countAgain: (name: string) => string;
    no: (name: string) => string;
    maybe: (name: string) => string;
    kept: (name: string, attending: boolean) => string;
    closed: string;
    over: string;
    /** the button's invitation isn't open anymore (unpublished, the guest removed, RSVP turned off) */
    gone: string;
    stopped: string;
    auto: (name: string) => string;
    details: string;
    change: string;
    answer: string;
  }
> = {
  he: {
    yes: (name, event, count) =>
      `תודה ${name}, רשמנו שתגיעו ${event} 🎉\nמספר המגיעים שרשמנו: ${count}. לעדכון המספר או העדפות תזונה לחצו על הכפתור.`,
    howMany: (name) =>
      `תודה ${name}! כמה תגיעו?\nכתבו לנו כאן מספר, למשל 2, או 2 מבוגרים וילד 1.\nאפשר גם לבחור בהזמנה האישית שלכם, בכפתור למטה.`,
    counted: (name, adults, children) =>
      adults + children === 0
        ? `תודה שעדכנת, ${name}. רשמנו שלא תוכלו להגיע.\nאם משהו ישתנה, אפשר לעדכן בכפתור.`
        : `תודה ${name}, רשמנו שמגיעים ${heCount(adults, children)} 🎉\nלשינוי או להעדפות תזונה לחצו על הכפתור.`,
    countOver: (name) =>
      `תודה ${name}! כדי להגיע עם יותר אנשים, בחרו את מספר המגיעים בהזמנה האישית שלכם, בכפתור למטה.`,
    countAgain: (name) =>
      `${name}, לא הצלחנו להבין כמה תגיעו 🙏\nכתבו לנו רק מספר, למשל 3, או 2 מבוגרים וילד 1. אפשר גם לבחור בהזמנה בכפתור למטה.`,
    no: (name) => `תודה שעדכנת, ${name}. רשמנו שלא תוכלו להגיע.\nאם משהו ישתנה, אפשר לעדכן בכפתור.`,
    maybe: (name) => `אין בעיה, ${name}. נזכיר שוב בעוד כמה ימים, ואפשר לענות כבר עכשיו בכפתור.`,
    kept: (name, attending) =>
      `${name}, התשובה הקודמת שלך נשארת: ${attending ? 'מגיעים' : 'לא מגיעים'}.\nלשינוי לחצו על הכפתור.`,
    closed: 'אישורי ההגעה לאירוע הזה נסגרו. לשינויים פנו ישירות למארחים.',
    over: 'האירוע כבר הסתיים. תודה!',
    gone: 'לא הצלחנו לרשום את התשובה — ההזמנה כבר לא פתוחה לאישורי הגעה. אפשר לפנות ישירות למארחים.',
    stopped: 'הסרנו את המספר שלך, ולא יישלחו אליו יותר הודעות מ-Badook.',
    auto: (name) =>
      `שלום ${name}, זו הודעה אוטומטית. ההודעה שלך הועברה למארחים.\nלאישור הגעה או לשינוי התשובה לחצו על הכפתור.`,
    details: 'עדכון הפרטים',
    change: 'שינוי התשובה',
    answer: 'לאישור הגעה',
  },
  en: {
    yes: (name, event, count) =>
      `Thank you ${name}, we noted you're coming ${event} 🎉\nPeople we noted: ${count}. To change that or add food preferences, tap the button.`,
    howMany: (name) =>
      `Thank you ${name}! How many of you are coming?\nWrite us a number here, for example 2, or 2 adults and 1 child.\nYou can also choose it in your personal invitation, at the button below.`,
    counted: (name, adults, children) =>
      adults + children === 0
        ? `Thanks for letting us know, ${name}. We noted you can't make it.\nIf anything changes, tap the button.`
        : `Thank you ${name}, we noted ${enCount(adults, children)} coming 🎉\nTo change that or add food preferences, tap the button.`,
    countOver: (name) =>
      `Thank you ${name}! To come with more people, choose the number of guests in your personal invitation, at the button below.`,
    countAgain: (name) =>
      `${name}, we couldn't tell how many of you are coming 🙏\nPlease write just a number, for example 3, or 2 adults and 1 child. You can also choose it in the invitation, at the button below.`,
    no: (name) =>
      `Thanks for letting us know, ${name}. We noted you can't make it.\nIf anything changes, tap the button.`,
    maybe: (name) =>
      `No problem, ${name}. We'll remind you in a few days, and you can answer now with the button.`,
    kept: (name, attending) =>
      `${name}, your earlier answer stays: ${attending ? 'coming' : 'not coming'}.\nTo change it, tap the button.`,
    closed: 'RSVPs for this event are closed. For changes, please contact the hosts.',
    over: 'The event is over. Thank you!',
    gone: "We couldn't record your answer — this invitation no longer takes RSVPs. Please contact the hosts directly.",
    stopped: "We removed your number: you won't get any more messages from Badook.",
    auto: (name) =>
      `Hi ${name}, this is an automatic message. Yours was passed on to the hosts.\nTo RSVP or change your answer, tap the button.`,
    details: 'Update details',
    change: 'Change answer',
    answer: 'RSVP',
  },
};

const textOf = (locale: Locale) => REPLY_TEXT[locale === 'he' ? 'he' : 'en'];

/** The guest's own invitation (their personal link, in their language). */
function personalLink(slug: string, token: string, page: Locale, doc: InvitationDocument): string {
  const base = serverEnv().INVITES_PUBLIC_BASE_URL;
  const lang = page !== doc.defaultLocale ? `&lang=${page}` : '';
  return `${base}/i/${slug}?g=${encodeURIComponent(token)}${lang}`;
}

/** Whether a tap can still change the answer: the RSVP is open and the event hasn't ended. */
export function answerWindow(doc: InvitationDocument, now = Date.now()): 'open' | 'closed' | 'over' {
  try {
    if (eventRange(doc).end.getTime() <= now) return 'over';
  } catch {
    // an event without a date: nothing closes it
  }
  const deadline = doc.event.rsvpDeadline;
  if (deadline && now > endOfDayUtc(deadline, doc.timezone).getTime()) return 'closed';
  return 'open';
}

export interface ReplyDeps {
  rpc: Rpc;
  send: (to: string, m: { text: string; link?: { label: string; url: string } }) => Promise<SendResult>;
  optOut: (phone: string) => Promise<void>;
  notify: (saved: Parameters<typeof notifyReply>[0]) => Promise<void>;
  now: () => number;
  /** the document as the event's guests get it: no RSVP form when its plan doesn't take replies */
  guestDoc?: typeof guestDocument;
}

const defaultDeps = (optOut: (phone: string) => Promise<void>): ReplyDeps => ({
  rpc,
  send: (to, m) => postSession(to, m),
  optOut,
  notify: (saved) =>
    Promise.race([
      notifyReply(saved).catch((err: unknown) => console.error('[whatsapp] RSVP notification failed', err)),
      new Promise<void>((resolve) => setTimeout(resolve, 2500)),
    ]).then(() => undefined),
  now: () => Date.now(),
  guestDoc: guestDocument,
});

/** A tap on an answer button: recorded (when the RSVP is open), and the guest told what was noted. */
async function answerTap(m: InboundMessage, answer: RsvpAnswer, token: string, deps: ReplyDeps) {
  const g = await deps.rpc<RsvpGuest | null>('whatsapp_rsvp_guest', { p_token: token });
  // the invitation unpublished or the guest removed: told so (not silence)
  if (!g || !g.published || !g.document) {
    await deps.send(m.from, { text: `${REPLY_TEXT.he.gone}\n${REPLY_TEXT.en.gone}` });
    return;
  }
  const stored = migrateDocument(g.document);
  const doc = (await deps.guestDoc?.(g.invitationId, stored)) ?? stored;
  // the RSVP turned off (or not in the event's plan) in the invitation: the form takes no answers, nor do the buttons
  if (!doc.sections.some((s) => s.type === 'rsvp' && s.enabled)) {
    await deps.send(m.from, { text: textOf(guestLocale(g.language, doc)).gone });
    return;
  }
  const locale = guestLocale(g.language, doc);
  const t = textOf(locale);
  const link = personalLink(g.slug, g.token, locale, doc);
  const window = answerWindow(doc, deps.now());
  if (window !== 'open') {
    await deps.send(m.from, { text: window === 'over' ? t.over : t.closed });
    return;
  }
  // "yes" that can't say how many (a guest invited with more than one person, or more allowed:
  // withAnswerButtons), without a count of their own yet: nothing is recorded (the party they were
  // invited with isn't how many come); the count, adults and children, is theirs to give on their link. With an earlier "yes" and its count (theirs or the hosts'), that answer stands.
  if (
    answer === 'yes' &&
    !withAnswerButtons(g.partySize, doc) &&
    !(g.attending === true && (g.adults ?? 0) > 0)
  ) {
    const first = g.name.split(/\s+/)[0] ?? g.name;
    // the number they write back is recorded (countReply)
    await deps.rpc('whatsapp_count_asked', { p_guest_id: g.guestId });
    await deps.send(m.from, { text: t.howMany(first), link: { label: t.answer, url: link } });
    return;
  }
  const r = await deps.rpc<{
    ok: boolean;
    answer: RsvpAnswer;
    attending: boolean | null;
    count: number | null;
    adults?: number | null;
    children?: number | null;
    replaced: boolean;
    stale?: boolean;
  }>('whatsapp_rsvp_button', {
    p_guest_id: g.guestId,
    p_answer: answer,
    p_locale: locale,
    p_at: m.at ?? null,
  });
  if (!r?.ok) {
    await deps.send(m.from, { text: t.gone });
    return;
  }
  // an old tap delivered again after the guest answered otherwise: their later answer stands
  if (r.stale) return;
  const first = g.name.split(/\s+/)[0] ?? g.name;
  if (answer === 'yes') {
    const event = EVENT_PHRASE[locale][doc.eventType];
    await deps.send(m.from, {
      text: t.yes(first, event, r.count ?? 1),
      link: { label: t.details, url: link },
    });
  } else if (answer === 'no') {
    await deps.send(m.from, { text: t.no(first), link: { label: t.change, url: link } });
  } else if (r.attending === null) {
    await deps.send(m.from, { text: t.maybe(first), link: { label: t.answer, url: link } });
  } else {
    await deps.send(m.from, { text: t.kept(first, r.attending), link: { label: t.change, url: link } });
  }
  // the host hears of it as of an answer through the form
  if (answer !== 'maybe')
    await deps.notify({
      invitationId: g.invitationId,
      doc,
      reply: {
        name: g.name,
        attending: answer === 'yes',
        adults: answer === 'yes' ? (r.adults ?? r.count ?? 1) : 0,
        children: answer === 'yes' ? (r.children ?? 0) : 0,
        message: null,
        replaced: r.replaced,
      },
    });
}

/**
 * The number a guest wrote back after being asked how many are coming (temporary: guests invited
 * with more than one person who got the old invitation with buttons). Recorded as their answer, the
 * host told as by the form. More than they were invited with is theirs to ask for in the invitation.
 */
async function countReply(
  m: InboundMessage,
  count: { adults: number; children: number },
  g: {
    guestId: string;
    name: string;
    token: string;
    slug: string;
    language: string | null;
    invitationId: string;
    partySize?: number | null;
  },
  doc: InvitationDocument,
  deps: ReplyDeps,
) {
  const locale = guestLocale(g.language, doc);
  const t = textOf(locale);
  const link = personalLink(g.slug, g.token, locale, doc);
  const first = g.name.split(/\s+/)[0] ?? g.name;
  const window = answerWindow(doc, deps.now());
  if (window !== 'open') {
    await deps.send(m.from, { text: window === 'over' ? t.over : t.closed });
    return;
  }
  if (!doc.sections.some((s) => s.type === 'rsvp' && s.enabled)) {
    await deps.send(m.from, { text: t.gone });
    return;
  }
  const rsvp = doc.sections.find((s) => s.type === 'rsvp');
  const moreAllowed = rsvp?.type === 'rsvp' && !!rsvp.data.allowMoreGuests;
  const total = count.adults + count.children;
  if (!moreAllowed && g.partySize != null && g.partySize > 0 && total > g.partySize) {
    await deps.send(m.from, { text: t.countOver(first), link: { label: t.answer, url: link } });
    return;
  }
  const r = await deps.rpc<{
    ok: boolean;
    code?: string;
    attending?: boolean;
    adults?: number;
    children?: number;
    replaced?: boolean;
  }>('whatsapp_rsvp_count', {
    p_guest_id: g.guestId,
    p_adults: count.adults,
    p_children: count.children,
    p_locale: locale,
    p_at: m.at ?? null,
  });
  if (!r?.ok) return;
  const adults = r.adults ?? count.adults;
  const children = r.children ?? count.children;
  await deps.send(m.from, {
    text: t.counted(first, adults, children),
    link: { label: total ? t.details : t.change, url: link },
  });
  await deps.notify({
    invitationId: g.invitationId,
    doc,
    reply: {
      name: g.name,
      attending: total > 0,
      adults,
      children,
      message: null,
      replaced: !!r.replaced,
    },
  });
}

/**
 * Asks guests who already tapped "yes" on the old invitation with buttons how many are coming
 * (temporary, Avihai Dec 18 2026): only guests invited with more than one person, not on the
 * do-not-send list, with a phone. A free-form message, so it goes only inside the 24 hours their tap
 * opened. The number they write back is recorded (countReply). Each guest: sent, or why not.
 */
export async function askCount(
  guestIds: string[],
  deps: Pick<ReplyDeps, 'rpc' | 'send'> = { rpc, send: (to, m) => postSession(to, m) },
  opts: { unsetToo?: boolean } = {},
): Promise<{ guestId: string; outcome: string }[]> {
  const out: { guestId: string; outcome: string }[] = [];
  for (const id of guestIds) {
    const g = await deps.rpc<{
      guestId: string;
      name: string;
      token: string;
      slug: string;
      language: string | null;
      document: unknown;
      published: boolean;
      partySize?: number | null;
      phone?: string | null;
      optedOut?: boolean;
    } | null>('whatsapp_rsvp_guest_by_id', { p_guest_id: id });
    if (!g?.published || !g.document) {
      out.push({ guestId: id, outcome: 'not_published' });
      continue;
    }
    // a guest with no invited count set is asked only when queued by name with unsetToo
    if (!(g.partySize != null ? g.partySize > 1 : !!opts.unsetToo)) {
      out.push({ guestId: id, outcome: 'not_more_than_one' });
      continue;
    }
    if (!g.phone) {
      out.push({ guestId: id, outcome: 'no_phone' });
      continue;
    }
    if (g.optedOut) {
      out.push({ guestId: id, outcome: 'opted_out' });
      continue;
    }
    const doc = migrateDocument(g.document);
    if (answerWindow(doc) !== 'open') {
      out.push({ guestId: id, outcome: 'rsvp_closed' });
      continue;
    }
    const locale = guestLocale(g.language, doc);
    const t = textOf(locale);
    const first = g.name.split(/\s+/)[0] ?? g.name;
    const sent = await deps.send(g.phone, {
      text: t.howMany(first),
      link: { label: t.answer, url: personalLink(g.slug, g.token, locale, doc) },
    });
    if (!sent.ok) {
      out.push({ guestId: id, outcome: `not_sent: ${sent.error}` });
      continue;
    }
    await deps.rpc('whatsapp_count_asked', { p_guest_id: id });
    out.push({ guestId: id, outcome: 'sent' });
  }
  return out;
}

/**
 * The guests queued by hand to be asked how many are coming (whatsapp_count_ask_queue, temporary):
 * each row is taken once and asked as askCount does; the outcome is kept on the row. Never throws.
 */
export async function runCountAsks(
  deps: Pick<ReplyDeps, 'rpc' | 'send'> = { rpc, send: (to, m) => postSession(to, m) },
): Promise<{ sent: number; skipped: number }> {
  const total = { sent: 0, skipped: 0 };
  try {
    const rows =
      (await deps.rpc<{ guest_id: string; unset_too: boolean }[] | null>('whatsapp_count_ask_claim', {
        p_limit: 20,
      })) ?? [];
    for (const row of rows) {
      const outcome = await askCount([row.guest_id], deps, { unsetToo: row.unset_too })
        .then((r) => r[0]?.outcome ?? 'error')
        .catch((err: unknown) => `error: ${String(err)}`);
      if (outcome === 'sent') total.sent++;
      else total.skipped++;
      await deps.rpc('whatsapp_count_ask_result', { p_guest_id: row.guest_id, p_outcome: outcome });
    }
  } catch (err) {
    console.error('[whatsapp] count asks failed', err);
  }
  return total;
}

/**
 * Everything guests sent in one webhook delivery. One message that can't be handled leaves the rest
 * be; at the end the delivery fails (throws) when any couldn't be handled, so Meta delivers it again —
 * a message is marked done only once handled (whatsapp_inbound_done), so a tap is never lost.
 */
export async function handleInbound(
  messages: InboundMessage[],
  optOut: (phone: string) => Promise<void>,
  deps: ReplyDeps = defaultDeps(optOut),
): Promise<void> {
  const failed: string[] = [];
  for (const m of messages) {
    try {
      const r = await handleOne(m, deps);
      if (r === 'handled') await deps.rpc('whatsapp_inbound_done', { p_wa_id: m.id });
      // a copy of one still being handled: neither done nor let go — the delivery fails and Meta comes
      // back (by then the first is done, or failed and let go)
      else if (r === 'busy') failed.push(m.id);
      continue;
    } catch (err) {
      failed.push(m.id);
      console.error('[whatsapp] a guest’s message failed to be handled', m.id, err);
      // the next delivery of it is handled at once (not after the two minutes kept for a copy)
      await deps.rpc('whatsapp_inbound_release', { p_wa_id: m.id }).catch(() => undefined);
    }
  }
  if (failed.length) throw new Error(`guests' messages not handled: ${failed.join(', ')}`);
}

async function handleOne(m: InboundMessage, deps: ReplyDeps): Promise<'handled' | 'seen' | 'busy'> {
  const tap = parseReplyPayload(m.payload);
  const rec = await deps.rpc<Recorded>('whatsapp_inbound_record', {
    p_wa_id: m.id,
    p_phone: m.from,
    p_kind: m.kind,
    p_body: m.text || null,
    p_payload: m.payload,
    p_context: m.context,
  });
  // Meta delivered this one before: handled then, or being handled right now
  if (!rec?.new) return rec?.busy ? 'busy' : 'seen';
  if (tap) {
    await answerTap(m, tap.answer, tap.token, deps);
    return 'handled';
  }
  if (isStopRequest(m.text)) {
    await deps.optOut(m.from);
    await deps.send(m.from, { text: REPLY_TEXT.he.stopped + '\n' + REPLY_TEXT.en.stopped });
    return 'handled';
  }
  if (m.kind !== 'text' || !rec.guestId) return 'handled';
  const g = await deps.rpc<{
    guestId: string;
    name: string;
    token: string;
    slug: string;
    language: string | null;
    document: unknown;
    published: boolean;
    invitationId?: string;
    partySize?: number | null;
    countAsked?: boolean;
  } | null>('whatsapp_rsvp_guest_by_id', { p_guest_id: rec.guestId });
  if (!g?.published || !g.document) return 'handled';
  const doc = migrateDocument(g.document);
  const locale = guestLocale(g.language, doc);
  const t = textOf(locale);
  // asked in WhatsApp how many are coming (a "yes" tap that couldn't say): the number they wrote
  if (g.countAsked && g.invitationId) {
    const count = parseCountReply(m.text);
    if (count) {
      const guests = (await deps.guestDoc?.(g.invitationId, doc)) ?? doc;
      await countReply(m, count, { ...g, invitationId: g.invitationId }, guests, deps);
      return 'handled';
    }
  }
  // a guest wrote: one automatic answer a day, back to their invitation (asked how many and not a
  // question: asked once more, for a number)
  if (rec.repliedToday) return 'handled';
  const first = g.name.split(/\s+/)[0] ?? g.name;
  const again = !!g.countAsked && !(m.text ?? '').includes('?');
  const sent = await deps.send(m.from, {
    text: again ? t.countAgain(first) : t.auto(first),
    link: { label: t.answer, url: personalLink(g.slug, g.token, locale, doc) },
  });
  if (sent.ok) await deps.rpc('whatsapp_inbound_replied', { p_wa_id: m.id });
  else console.error('[whatsapp] automatic answer not sent', m.id, sent.error);
  return 'handled';
}
