'use client';

import {
  ArrowLeft,
  Check,
  Eye,
  LifeBuoy,
  MessageSquare,
  Paperclip,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AGENT_CHANGED, HANDOFF, isStudioPath, OPEN_AGENT, OPEN_PENDING } from './events';
import { cn } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { currentInvitationId } from '@/features/support/pages';
import type { AgentEvent, Card, Proposal } from '../types';
import { MAX_USER_TEXT } from '../types';
import { readTable } from './table';

/** The designs' posters (list_templates): their code loads only when such a card shows. */
const PosterChoices = lazy(() => import('./PosterChoices.client'));

/**
 * The agent chat (features/agent): the host asks, the assistant does it in their account. Two places
 * (docs/chat-agent/ANALYSIS-3.md): the bubble on every screen, for questions — a request to make or
 * change something moves the conversation to the studio (open_studio); and the studio page, the chat
 * beside the event's invitation (`aside`), where the agent does the work and every change shows at once.
 * Both keep the same conversation (the browser tab's). Text and
 * cards stream in as NDJSON events (types.ts). A significant step (R2/R3) arrives as a proposal card
 * the host confirms or cancels; a reversible change carries an undo button. A guest list file is
 * parsed here in the browser and attached to the next message. The conversation (its id and what
 * the panel shows) is kept for the browser tab.
 */

type Item =
  | { kind: 'user'; text: string; file?: string }
  | { kind: 'assistant'; text: string }
  | {
      kind: 'card';
      card: Card;
      undo?: { actionId: string; label: string; state?: 'busy' | 'done' };
      /** the choice the host tapped (offer_choices): the others are then off */
      picked?: number;
    }
  | {
      kind: 'proposal';
      proposal: Proposal;
      state: 'pending' | 'busy' | 'done' | 'canceled' | 'failed';
      message?: string;
    }
  | { kind: 'error'; text: string };

type Attachment =
  | { name: string; uploadId: string }
  | {
      name: string;
      media: { ref: string; kind: 'image'; name: string; width?: number; height?: number };
    };

interface Saved {
  threadId: string | null;
  items: Item[];
}

const STORE = 'badook:agent-exec';
export { OPEN_AGENT };
/** set before the editor reloads after a change: the chat opens again */
const REOPEN = 'badook:agent-exec:reopen';
const MAX_ITEMS = 120;

const TEXTS = {
  he: {
    launcher: 'עוזר חכם',
    title: 'העוזר החכם',
    subtitle: 'שאלו כל דבר. לבנייה ושינויים נפתח את הסטודיו',
    studio: 'הסטודיו החכם',
    studioSubtitle: 'מבצע בשבילך: עיצוב, הזמנה, אורחים, שולחנות והודעות',
    back: 'חזרה לאירוע',
    backToEvents: 'חזרה לאירועים',
    showInvitation: 'ההזמנה',
    showChat: 'הצ׳אט',
    seeChange: 'ראו את השינוי',
    studioHelloEvent: 'מה נשנה היום?',
    studioHelloStart: 'בואו נבנה את ההזמנה שלכם',
    studioBodyEvent:
      'אני עושה את זה בשבילכם, וההזמנה מתעדכנת לידי מול העיניים: עיצוב אחר, צבעים, רקע, אנימציה, תאריך ושעות, הושבה בשולחנות ותזמון הודעות.',
    studioBodyStart:
      'ספרו לי מה האירוע, מתי ואיפה ומי המארחים. אציג לכם עיצובים לבחירה, אבנה את ההזמנה ואמשיך איתכם עד השליחה לאורחים.',
    startersEvent: [
      'תראה לי עיצובים אחרים להזמנה',
      'תחליף את הצבעים לגוונים רכים',
      'תוסיף אנימציה עדינה',
      'תעדכן את התאריך והשעה',
      'תושיב את האורחים בשולחנות',
      'תתזמן את הודעת ההזמנה בוואטסאפ',
    ],
    startersStart: ['הזמנה לחתונה', 'הזמנה לבר/בת מצווה', 'הזמנה ליום הולדת', 'הזמנה לברית'],
    placeholder: 'מה לעשות? למשל: ״תצבע את לוח הזמנים בוורוד עתיק״',
    photoSent: 'צירפתי תמונה',
    send: 'שליחה',
    stop: 'עצירה',
    attach: 'צירוף תמונה או קובץ אורחים (Excel או CSV)',
    photoNeedsEvent: 'כדי לצרף תמונה, פתחו קודם את האירוע שאליו היא שייכת.',
    photoError: 'לא הצלחתי להעלות את התמונה. נסו תמונה אחרת (JPG או PNG).',
    uploading: 'מעלה את התמונה…',
    attached: 'מצורף',
    newChat: 'שיחה חדשה',
    close: 'סגירה',
    confirm: 'אישור וביצוע',
    cancel: 'ביטול',
    canceled: 'בוטל',
    done: 'בוצע',
    undo: 'ביטול הפעולה',
    undone: 'הפעולה בוטלה',
    working: 'עובד על זה…',
    expires: 'בתוקף עד',
    help: 'מדריך ותמיכה',
    hello:
      'היי! אפשר לשאול אותי כל שאלה על המערכת ועל האירוע. כשתרצו לבנות או לשנות משהו, אפתח לכם את הסטודיו: הצ׳אט וההזמנה זה לצד זה, וכל שינוי נראה מיד.',
    failed: 'לא הצלחתי. נסו שוב בעוד רגע.',
    rate: 'הגעתם למספר הבקשות לשעה. נסו שוב מעט מאוחר יותר.',
    fileError: 'לא הצלחתי לקרוא את הקובץ. שמרו אותו כ־xlsx או CSV ונסו שוב.',
    empty: 'הקובץ ריק.',
  },
  en: {
    launcher: 'Smart assistant',
    title: 'Smart assistant',
    subtitle: 'Ask anything. For building and changes, the studio opens',
    studio: 'Smart studio',
    studioSubtitle: 'Does it for you: design, invitation, guests, tables, messages',
    back: 'Back to the event',
    backToEvents: 'Back to events',
    showInvitation: 'Invitation',
    showChat: 'Chat',
    seeChange: 'See the change',
    studioHelloEvent: 'What shall we change today?',
    studioHelloStart: "Let's build your invitation",
    studioBodyEvent:
      'I do it for you, and the invitation updates beside me as you watch: another design, colours, background, motion, date and times, seating and scheduled messages.',
    studioBodyStart:
      "Tell me the event, when and where, and who's hosting. I'll show you designs to pick from, build the invitation and stay with you until it's sent.",
    startersEvent: [
      'Show me other designs',
      'Make the colours softer',
      'Add a gentle animation',
      'Update the date and time',
      'Seat the guests at tables',
      'Schedule the WhatsApp invitation',
    ],
    startersStart: [
      'A wedding invitation',
      'A bar/bat mitzvah invitation',
      'A birthday invitation',
      'A brit invitation',
    ],
    placeholder: 'What should I do? e.g. "Make the schedule section dusty pink"',
    photoSent: 'I attached a photo',
    send: 'Send',
    stop: 'Stop',
    attach: 'Attach a photo or a guest list (Excel or CSV)',
    photoNeedsEvent: 'To attach a photo, open the event it belongs to first.',
    photoError: "I couldn't upload that photo. Try another one (JPG or PNG).",
    uploading: 'Uploading the photo…',
    attached: 'Attached',
    newChat: 'New chat',
    close: 'Close',
    confirm: 'Confirm',
    cancel: 'Cancel',
    canceled: 'Canceled',
    done: 'Done',
    undo: 'Undo',
    undone: 'Undone',
    working: 'Working on it…',
    expires: 'Valid until',
    help: 'Guide & support',
    hello:
      'Hi! Ask me anything about the app and your event. When you want to build or change something, I’ll open the studio: the chat and the invitation side by side, every change in view.',
    failed: "That didn't work. Please try again in a moment.",
    rate: "You've reached this hour's limit. Please try again a bit later.",
    fileError: "I couldn't read that file. Save it as xlsx or CSV and try again.",
    empty: 'The file is empty.',
  },
} as const;

function load(): Saved {
  try {
    const raw = sessionStorage.getItem(STORE);
    if (raw) {
      const v = JSON.parse(raw) as Saved;
      if (Array.isArray(v.items)) return { threadId: v.threadId ?? null, items: v.items.slice(-MAX_ITEMS) };
    }
  } catch {
    // a broken copy: start fresh
  }
  return { threadId: null, items: [] };
}

function persist(saved: Saved) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify({ ...saved, items: saved.items.slice(-MAX_ITEMS) }));
  } catch {
    // storage full or off: the conversation lives in the panel only
  }
}

/** Inline text: [label](/path) links inside the app, **bold**, line breaks. */
function Rich({ text, onNavigate }: { text: string; onNavigate: () => void }) {
  const out: ReactNode[] = [];
  const re = /\[([^\]]{1,120})\]\((\/[^\s)]{0,300})\)|\*\*([^*]{1,200})\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    // only this site's own paths: not //host, /\host (browsers read it as //host) or any backslash
    if (m[1] && m[2] && /^\/(?![/\\])/.test(m[2]) && !m[2].includes('\\'))
      out.push(
        <Link
          key={k++}
          href={m[2]}
          onClick={onNavigate}
          className="font-semibold text-brand-deep underline underline-offset-2"
        >
          {m[1]}
        </Link>,
      );
    else if (m[3]) out.push(<strong key={k++}>{m[3]}</strong>);
    else out.push(m[0]);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <span className="whitespace-pre-wrap break-words">{out}</span>;
}

/**
 * The page for the agent's context; in the editor, with the section the host has open there (the editor
 * keeps its selection in sessionStorage), so "this section" means it: /app/invitations/x/edit#section=id.
 */
function pageWithSection(path: string, invitationId: string | null, inEditor: boolean): string {
  if (!inEditor || !invitationId) return path;
  try {
    const sel = JSON.parse(sessionStorage.getItem(`badook:editor-position:${invitationId}`) ?? 'null') as {
      kind?: string;
      id?: string;
    } | null;
    if (sel?.kind === 'section' && typeof sel.id === 'string' && sel.id.length <= 60)
      return `${path}#section=${sel.id}`.slice(0, 200);
  } catch {
    // storage off: the page alone
  }
  return path;
}

const HEX = /^#[0-9a-f]{6}$/i;

/** A row of colour dots (a palette applied or offered); anything but #rrggbb is skipped. */
function Swatches({ colors }: { colors: readonly string[] }) {
  const ok = colors.filter((c) => HEX.test(c)).slice(0, 8);
  if (!ok.length) return null;
  return (
    <span className="inline-flex items-center gap-1" aria-hidden>
      {ok.map((c, i) => (
        <span
          key={i}
          className="inline-block size-4 rounded-full border border-black/10"
          style={{ backgroundColor: c }}
        />
      ))}
    </span>
  );
}

function CardView({
  card,
  children,
  onNavigate,
  onChoose,
  picked,
  here,
  locale,
}: {
  /** the page the host is on: a link to it (the editor, from inside the editor) is left out */
  here?: string;
  /** the language the designs' posters speak */
  locale: 'he' | 'en';
  card: Card;
  children?: ReactNode;
  onNavigate: () => void;
  /** taps a choice: the chat sends its reply; absent while a turn runs */
  onChoose?: (index: number) => void;
  picked?: number;
}) {
  return (
    <div className="rounded-[14px] border border-line bg-white p-3 text-[13px] shadow-sm">
      <div className="font-bold text-ink">{card.title}</div>
      {card.lines?.length ? (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          {card.lines.map((l, i) => (
            <div key={i} className="contents">
              <dt className="text-muted">{l.label}</dt>
              <dd className="break-words text-ink">{l.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {card.items?.length ? (
        <ul className="mt-1.5 list-disc ps-5 text-ink">
          {card.items.slice(0, 30).map((it, i) => (
            <li key={i}>{it}</li>
          ))}
        </ul>
      ) : null}
      {card.swatches?.length ? (
        <div className="mt-1.5">
          <Swatches colors={card.swatches} />
        </div>
      ) : null}
      {card.choices?.some((c) => c.template) ? (
        <Suspense fallback={<div className="mt-2 h-[236px] animate-pulse rounded-[14px] bg-subtle" />}>
          <PosterChoices choices={card.choices} locale={locale} picked={picked} onChoose={onChoose} />
        </Suspense>
      ) : card.choices?.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5" data-testid="agent-choices">
          {card.choices.slice(0, 6).map((c, i) => (
            <button
              key={i}
              type="button"
              disabled={!onChoose || picked !== undefined}
              onClick={() => onChoose?.(i)}
              aria-pressed={picked === i}
              className={`flex max-w-full flex-col items-start rounded-2xl border px-3 py-1.5 text-start text-[13px] transition disabled:cursor-default ${
                picked === i
                  ? 'border-brand-deep bg-brand-deep text-white'
                  : 'border-line bg-white text-ink hover:border-brand-deep disabled:opacity-60'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-semibold">
                {c.swatches?.length ? <Swatches colors={c.swatches} /> : null}
                <span>{c.label}</span>
              </span>
              {/* what tapping sends, in full view: a phone shows no tooltip */}
              {c.reply.trim() !== c.label.trim() ? (
                <span
                  className={`line-clamp-2 text-[11px] font-normal ${picked === i ? 'text-white/80' : 'text-muted'}`}
                  data-testid="agent-choice-reply"
                >
                  {c.reply}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
      {card.link && card.link.href !== here ? (
        <Link
          href={card.link.href}
          onClick={onNavigate}
          className="mt-2 inline-block font-semibold text-brand-deep underline underline-offset-2"
        >
          {card.link.label}
        </Link>
      ) : null}
      {children}
    </div>
  );
}

export interface AgentChatProps {
  /** the bubble (every screen; questions) or the studio page (the chat beside the invitation) */
  mode?: 'bubble' | 'page';
  /** the studio's event (null: before there is one) */
  invitationId?: string | null;
  /** the studio's event, as its header names it */
  eventName?: string;
  /** beside the studio's chat: the event's invitation (StudioCanvas) */
  aside?: ReactNode;
}

export function AgentChat(props: AgentChatProps) {
  const path = usePathname();
  // the studio is the chat itself: no bubble over it (and no second copy of the conversation)
  if ((props.mode ?? 'bubble') === 'bubble' && isStudioPath(path)) return null;
  return <Chat {...props} />;
}

function Chat({ mode = 'bubble', invitationId: studioEvent = null, eventName, aside }: AgentChatProps) {
  const page = mode === 'page';
  const { locale } = useUi();
  const s = locale === 'he' ? TEXTS.he : TEXTS.en;
  const path = usePathname();
  // ?chat=open: read on every move, also to the same page (an older link to the agent comes here)
  const askedOpen = useSearchParams()?.get('chat') === 'open';
  const router = useRouter();
  const [openBubble, setOpen] = useState(false);
  const open = page || openBubble;
  /** a phone in the studio: the invitation in view (else the chat) */
  const [showAside, setShowAside] = useState(false);
  /** the agent changed the invitation while a phone shows the chat: "see the change" */
  const [fresh, setFresh] = useState(false);
  /** where the turn said to go on (open_studio, a new event's studio): after the turn ends */
  const opening = useRef<{ href: string; carryOn: boolean } | null>(null);
  /** the thread the last run's stream named: ahead of `saved`, which waits for a render */
  const streamThread = useRef<string | null>(null);
  /** the conversation was read from the tab's storage: only then is it written back (not the empty start) */
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [saved, setSaved] = useState<Saved>({ threadId: null, items: [] });
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  /** what is attached to the next message: a guest table (uploadId) or a photo already uploaded (media) */
  const [file, setFile] = useState<Attachment | null>(null);
  const [uploading, setUploading] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  /** what had the focus when the chat opened (a menu button, the bubble): it gets it back on close */
  const opener = useRef<HTMLElement | null>(null);
  const changed = useRef(new Set<string>());
  const invitationId = page ? studioEvent : currentInvitationId(path);
  const inEditor = !page && /^\/app\/invitations\/[^/]+\/edit/.test(path);

  useEffect(() => {
    const loaded = load();
    setSaved(loaded);
    setLoadedOnce(true);
    if (!page) return;
    // the conversation moved here (goOn): it goes on — the host's request from the bubble (a hand-off:
    // the server adds only a note, the host's own words decide), or a turn that stopped at its time
    // budget. Only for this page and this conversation, and only just after the move.
    try {
      const raw = sessionStorage.getItem(HANDOFF);
      sessionStorage.removeItem(HANDOFF);
      const h = JSON.parse(raw ?? 'null') as {
        at?: unknown;
        href?: unknown;
        threadId?: unknown;
        mode?: unknown;
      } | null;
      if (
        h &&
        typeof h.at === 'number' &&
        Date.now() - h.at < 60_000 &&
        h.href === window.location.pathname &&
        loaded.threadId &&
        h.threadId === loaded.threadId
      ) {
        if (h.mode === 'handoff')
          void runRef.current?.({ threadId: loaded.threadId, invitationId, handoff: true, page: path });
        else if (h.mode === 'continue') void runRef.current?.({ threadId: loaded.threadId, continue: true });
      }
    } catch {
      // storage off, or not ours
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the studio opens
  }, []);
  // opened from elsewhere: a link with ?chat=open (the former smart agent's pages send hosts here), or
  // the OPEN_AGENT event (a button on any screen)
  useEffect(() => {
    try {
      // set just before the editor reloaded (a few seconds at most): a stale one opens nothing
      const at = Number(sessionStorage.getItem(REOPEN));
      sessionStorage.removeItem(REOPEN);
      if (at && Date.now() - at < 10_000) setOpen(true);
      // a button tapped before this chat was listening (openAgent): open now, with its words in the box
      const kept = sessionStorage.getItem(OPEN_PENDING);
      sessionStorage.removeItem(OPEN_PENDING);
      const pending = JSON.parse(kept ?? 'null') as {
        at?: unknown;
        text?: unknown;
      } | null;
      if (pending && typeof pending.at === 'number' && Date.now() - pending.at < 10_000) {
        setOpen(true);
        if (typeof pending.text === 'string' && pending.text.trim())
          setInput(pending.text.trim().slice(0, MAX_USER_TEXT));
      }
    } catch {
      // storage off, or not ours
    }
    const onOpen = (e: Event) => {
      e.preventDefault(); // taken (openAgent)
      setOpen(true);
      const text = (e as CustomEvent<{ text?: unknown } | null>).detail?.text;
      if (typeof text !== 'string' || !text.trim()) return;
      // in the box first (never over words the host is typing there): sent at once, or left there to
      // send while the chat is still answering
      setInput((typing) => (typing.trim() ? typing : text.trim().slice(0, MAX_USER_TEXT)));
      setTimeout(() => sayRef.current(text, true), 0);
    };
    window.addEventListener(OPEN_AGENT, onOpen);
    return () => window.removeEventListener(OPEN_AGENT, onOpen);
  }, []);
  // the focus goes into the chat as it opens (not the box: on phones that would bring the keyboard up),
  // and back where it was when it closes
  useEffect(() => {
    if (page) return;
    if (open) {
      const was = document.activeElement;
      opener.current = was instanceof HTMLElement && was !== document.body ? was : null;
      dialog.current?.focus({ preventScroll: true });
      return;
    }
    const back = opener.current;
    opener.current = null;
    if (back?.isConnected) back.focus({ preventScroll: true });
  }, [open, page]);
  // the layout stays mounted across in-app moves: look for ?chat=open on every page, not only the first
  useEffect(() => {
    if (!askedOpen) return;
    const url = new URL(window.location.href);
    setOpen(true);
    url.searchParams.delete('chat');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, [askedOpen, path]);
  useEffect(() => {
    if (loadedOnce) persist(saved);
  }, [saved, loadedOnce]);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: 'smooth' });
  }, [saved.items.length, status, open]);

  const push = useCallback((item: Item) => setSaved((v) => ({ ...v, items: [...v.items, item] })), []);
  const patch = useCallback(
    (match: (i: Item) => boolean, next: (i: Item) => Item) =>
      setSaved((v) => ({ ...v, items: v.items.map((i) => (match(i) ? next(i) : i)) })),
    [],
  );
  const closeOnPhone = useCallback(() => {
    if (window.matchMedia('(max-width: 639px)').matches) setOpen(false);
  }, []);

  /**
   * What changed on the server: the studio's invitation reads its draft again (AGENT_CHANGED); the
   * editor reloads its draft; other screens refresh their data.
   */
  const applyChanges = useCallback(() => {
    const what = changed.current;
    if (!what.size) return;
    changed.current = new Set();
    if (page) {
      // (the invitation beside heard of each change as it came: changed())
      router.refresh();
    } else if (inEditor && what.has('draft')) {
      // the editor reloads its draft; the chat opens again where it was, beside the new preview
      try {
        sessionStorage.setItem(REOPEN, String(Date.now()));
      } catch {
        // storage off: the host opens it again
      }
      window.location.reload();
    } else router.refresh();
  }, [page, inEditor, router]);

  const run = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      setStatus(s.working);
      const ctrl = new AbortController();
      abort.current = ctrl;
      let again = false;
      let moved = false;
      try {
        const res = await fetch('/api/agent-exec/turn', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...body, surface: page ? 'studio' : 'bubble' }),
          signal: ctrl.signal,
        });
        if (!res.ok || !res.body) {
          push({ kind: 'error', text: res.status === 429 ? s.rate : s.failed });
          return;
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (value) buffer += decoder.decode(value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, nl).trim();
            buffer = buffer.slice(nl + 1);
            if (!line) continue;
            const e = JSON.parse(line) as AgentEvent;
            if (e.type === 'thread') {
              streamThread.current = e.threadId;
              setSaved((v) => ({ ...v, threadId: e.threadId }));
            } else if (e.type === 'text') push({ kind: 'assistant', text: e.text });
            else if (e.type === 'tool') setStatus(e.label);
            else if (e.type === 'card')
              push({ kind: 'card', card: e.card, ...(e.undo ? { undo: e.undo } : {}) });
            else if (e.type === 'proposal')
              push({ kind: 'proposal', proposal: e.proposal, state: 'pending' });
            else if (e.type === 'changed') {
              changed.current.add(e.what);
              // the studio's invitation shows each change as it is made, not at the turn's end
              if (page) {
                window.dispatchEvent(new CustomEvent(AGENT_CHANGED, { detail: { what: [e.what] } }));
                if (e.what === 'draft') setFresh(true);
              }
            } else if (e.type === 'error') push({ kind: 'error', text: e.message });
            else if (e.type === 'continue') again = true;
            else if (e.type === 'open') opening.current = { href: e.href, carryOn: e.carryOn };
          }
          if (done) break;
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') push({ kind: 'error', text: s.failed });
      } finally {
        abort.current = null;
        setBusy(false);
        setStatus(null);
        applyChanges();
        moved = goOn(again);
      }
      // the turn stopped at its time budget: go on where it stopped
      if (again && !moved)
        setTimeout(() => void runRef.current?.({ threadId: savedRef.current.threadId, continue: true }), 50);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- goOn reads refs only
    [push, s, applyChanges, page],
  );
  /**
   * The turn moved the conversation to a studio (open_studio, or a new event's own studio): it goes on
   * there — with the host's request (carryOn), or where a turn stopped at its time budget (`again`).
   */
  const goOn = (again: boolean) => {
    const go = opening.current;
    opening.current = null;
    if (!go || !go.href.startsWith('/app/') || go.href === window.location.pathname) return false;
    const mode = go.carryOn ? 'handoff' : again ? 'continue' : null;
    // after this render (the turn's last words and its thread are in the conversation), then the move
    setTimeout(() => {
      const now = savedRef.current;
      persist(now);
      try {
        const threadId = now.threadId ?? streamThread.current;
        if (mode && threadId)
          sessionStorage.setItem(HANDOFF, JSON.stringify({ at: Date.now(), href: go.href, threadId, mode }));
      } catch {
        // storage off: the studio opens with the conversation, and the host asks again
      }
      router.push(go.href);
    }, 0);
    return true;
  };
  const runRef = useRef<typeof run | null>(null);
  runRef.current = run;
  const savedRef = useRef(saved);
  savedRef.current = saved;

  /** The host's message (typed, or a choice tapped) goes to the agent. */
  const say = useCallback(
    (raw: string, typed: boolean, shown?: string) => {
      // a photo needs no words: "צירפתי תמונה", and the agent asks where it goes
      const text = raw.trim() || (file && 'media' in file ? s.photoSent : '');
      if (!text || busy) return;
      push({ kind: 'user', text: shown ?? text, ...(file ? { file: file.name } : {}) });
      if (typed) setInput('');
      const body = {
        threadId: saved.threadId,
        invitationId,
        text: text.slice(0, MAX_USER_TEXT),
        page: pageWithSection(path, invitationId, inEditor),
        uploadId: file && 'uploadId' in file ? file.uploadId : null,
        media: file && 'media' in file ? file.media : null,
      };
      setFile(null);
      void run(body);
    },
    [busy, push, file, saved.threadId, invitationId, path, inEditor, run, s.photoSent],
  );
  const send = useCallback(() => say(input, true), [say, input]);
  const sayRef = useRef(say);
  useEffect(() => {
    sayRef.current = say;
  });
  /** A choice tapped on a card: marked as picked, and its reply sent as the host's message. */
  const choose = useCallback(
    (itemIndex: number, choice: number) => {
      const item = saved.items[itemIndex];
      if (busy || item?.kind !== 'card' || item.picked !== undefined) return;
      const c = item.card.choices?.[choice];
      if (!c) return;
      setSaved((v) => ({
        ...v,
        items: v.items.map((it, i) =>
          i === itemIndex && it.kind === 'card' ? { ...it, picked: choice } : it,
        ),
      }));
      // the bubble shows what the host chose (the button's words); the agent gets the exact reply
      say(c.reply, false, c.label);
    },
    [busy, saved.items, say],
  );

  const act = useCallback(
    async (actionId: string, op: 'confirm' | 'cancel' | 'undo') => {
      const res = await fetch(`/api/agent-exec/actions/${actionId}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op }),
      }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as
        | {
            ok: true;
            status: string;
            card?: Card;
            undo?: { actionId: string; label: string };
            proposal?: Proposal;
            changed?: string[];
            open?: { href: string; carryOn: boolean };
          }
        | { ok: false; code: string; message?: string }
        | null;
      for (const w of body && body.ok ? (body.changed ?? []) : []) changed.current.add(w);
      applyChanges();
      return body;
    },
    [applyChanges],
  );

  const decide = useCallback(
    async (p: Proposal, op: 'confirm' | 'cancel') => {
      const same = (i: Item) => i.kind === 'proposal' && i.proposal.actionId === p.actionId;
      patch(same, (i) => ({ ...(i as Extract<Item, { kind: 'proposal' }>), state: 'busy' }));
      const body = await act(p.actionId, op);
      if (body?.ok) {
        patch(same, (i) => ({
          ...(i as Extract<Item, { kind: 'proposal' }>),
          state: op === 'confirm' ? 'done' : 'canceled',
        }));
        if (body.card) push({ kind: 'card', card: body.card, ...(body.undo ? { undo: body.undo } : {}) });
        // the assistant reads the note and says what's next — in a new event's studio, if this made one
        if (op === 'confirm') {
          if (body.open) opening.current = body.open;
          if (!goOn(true)) void run({ threadId: savedRef.current.threadId, continue: true });
        }
      } else {
        patch(same, (i) => ({
          ...(i as Extract<Item, { kind: 'proposal' }>),
          state: 'failed',
          message: body && !body.ok ? (body.message ?? s.failed) : s.failed,
        }));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- goOn reads refs only
    [act, patch, push, run, s.failed],
  );

  const undo = useCallback(
    async (actionId: string) => {
      const same = (i: Item) => i.kind === 'card' && i.undo?.actionId === actionId;
      patch(
        same,
        (i) => ({ ...i, undo: { ...(i as Extract<Item, { kind: 'card' }>).undo!, state: 'busy' } }) as Item,
      );
      const body = await act(actionId, 'undo');
      if (body?.ok) {
        patch(
          same,
          (i) => ({ ...i, undo: { ...(i as Extract<Item, { kind: 'card' }>).undo!, state: 'done' } }) as Item,
        );
        if (body.proposal) push({ kind: 'proposal', proposal: body.proposal, state: 'pending' });
        else push({ kind: 'card', card: body.card ?? { title: s.undone } });
      } else {
        patch(
          same,
          (i) =>
            ({ ...i, undo: { ...(i as Extract<Item, { kind: 'card' }>).undo!, state: undefined } }) as Item,
        );
        push({ kind: 'error', text: body && !body.ok ? (body.message ?? s.failed) : s.failed });
      }
    },
    [act, patch, push, s.failed, s.undone],
  );

  const attach = useCallback(
    async (f: File) => {
      if (f.type.startsWith('image/')) {
        // a photo goes to the event's media as the editor sends it (ready for phones, WebP), and the
        // agent puts it where the host says
        if (!invitationId) return push({ kind: 'error', text: s.photoNeedsEvent });
        setUploading(true);
        try {
          const { uploadFile } = await import('@/features/invitations/editor/fields/media');
          const up = await uploadFile(invitationId, f);
          if (up.kind !== 'image') throw new Error('kind');
          setFile({
            name: f.name,
            media: {
              ref: up.ref,
              kind: 'image',
              name: f.name.slice(0, 120),
              ...(up.width && up.height ? { width: up.width, height: up.height } : {}),
            },
          });
        } catch {
          push({ kind: 'error', text: s.photoError });
        } finally {
          setUploading(false);
        }
        return;
      }
      try {
        const table = await readTable(f);
        if (!table.rows.length) return push({ kind: 'error', text: s.empty });
        const res = await fetch('/api/agent-exec/uploads', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ threadId: saved.threadId, name: f.name, ...table }),
        });
        const body = (await res.json().catch(() => null)) as { ok: boolean; uploadId?: string } | null;
        if (!body?.ok || !body.uploadId) throw new Error('upload');
        setFile({ uploadId: body.uploadId, name: f.name });
      } catch {
        push({ kind: 'error', text: s.fileError });
      }
    },
    [push, s, saved.threadId, invitationId],
  );

  const reset = () => {
    abort.current?.abort();
    streamThread.current = null;
    setSaved({ threadId: null, items: [] });
    setFile(null);
  };

  const logView = (
    <div
      ref={log}
      className={cn('flex-1 space-y-3 overflow-y-auto px-4 py-4', page && 'sm:px-6')}
      aria-live="polite"
    >
      {saved.items.length === 0 && !page ? (
        <div className="rounded-[14px] bg-subtle p-3 text-[14px] text-ink">{s.hello}</div>
      ) : null}
      {saved.items.length === 0 && page ? (
        <div className="mx-auto flex max-w-[620px] flex-col items-center gap-3 py-6 text-center sm:py-12">
          <span
            aria-hidden
            className="grid size-14 place-items-center rounded-full bg-linear-to-br from-brand to-brand-strong text-white shadow-md"
          >
            <Sparkles className="size-7" />
          </span>
          <h2 className="font-display text-[26px] leading-tight font-bold sm:text-[32px]">
            {invitationId ? s.studioHelloEvent : s.studioHelloStart}
          </h2>
          <p className="max-w-[48ch] text-[15px] leading-relaxed text-muted">
            {invitationId ? s.studioBodyEvent : s.studioBodyStart}
          </p>
          <div className="mt-2 flex flex-wrap justify-center gap-2" data-testid="agent-starters">
            {(invitationId ? s.startersEvent : s.startersStart).map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={busy}
                onClick={() => say(chip, false)}
                className="min-h-11 rounded-full border border-line bg-surface px-4 py-2 text-[14px] font-medium shadow-xs transition-colors hover:border-brand-line hover:bg-brand-soft/50 disabled:opacity-60"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {saved.items.map((item, i) => {
        if (item.kind === 'user')
          return (
            <div
              key={i}
              className={cn(
                'ms-10 rounded-[14px] bg-brand/10 px-3 py-2 text-[14px]',
                page && 'ms-auto w-fit max-w-[85%]',
              )}
            >
              {item.file ? (
                <div className="mb-1 flex items-center gap-1 text-[12px] text-muted">
                  <Paperclip className="size-3" /> {item.file}
                </div>
              ) : null}
              <span className="whitespace-pre-wrap break-words">{item.text}</span>
            </div>
          );
        if (item.kind === 'assistant')
          return (
            <div key={i} className="me-6 text-[14px] leading-relaxed">
              <Rich text={item.text} onNavigate={closeOnPhone} />
            </div>
          );
        if (item.kind === 'error')
          return (
            <div key={i} role="alert" className="rounded-[12px] bg-red-50 px-3 py-2 text-[13px] text-red-800">
              {item.text}
            </div>
          );
        if (item.kind === 'card')
          return (
            <CardView
              locale={locale === 'he' ? 'he' : 'en'}
              key={i}
              card={item.card}
              here={path}
              onNavigate={closeOnPhone}
              picked={item.picked}
              onChoose={busy ? undefined : (c) => choose(i, c)}
            >
              {item.undo ? (
                <button
                  type="button"
                  disabled={!!item.undo.state}
                  onClick={() => void undo(item.undo!.actionId)}
                  className="mt-2 inline-flex items-center gap-1 rounded-full border border-line px-3 py-1 text-[12px] font-semibold hover:bg-subtle disabled:opacity-60"
                >
                  <RotateCcw className="size-3" />
                  {item.undo.state === 'done' ? s.undone : item.undo.label || s.undo}
                </button>
              ) : null}
            </CardView>
          );
        const p = item.proposal;
        return (
          <CardView locale={locale === 'he' ? 'he' : 'en'} key={i} card={p.card} onNavigate={closeOnPhone}>
            {item.state === 'pending' || item.state === 'busy' ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={item.state === 'busy'}
                  onClick={() => void decide(p, 'confirm')}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-4 py-1.5 text-[13px] font-bold text-white disabled:opacity-60',
                    p.risk === 'R3' ? 'bg-red-700' : 'bg-brand-strong',
                  )}
                  data-testid="agent-confirm"
                >
                  <Check className="size-4" /> {s.confirm}
                </button>
                <button
                  type="button"
                  disabled={item.state === 'busy'}
                  onClick={() => void decide(p, 'cancel')}
                  className="rounded-full border border-line px-4 py-1.5 text-[13px] font-semibold hover:bg-subtle disabled:opacity-60"
                >
                  {s.cancel}
                </button>
                <span className="text-[11px] text-muted">
                  {s.expires}{' '}
                  {new Date(p.expiresAt).toLocaleTimeString(locale, {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ) : (
              <div
                className={cn(
                  'mt-2 text-[12px] font-semibold',
                  item.state === 'failed' ? 'text-red-700' : 'text-muted',
                )}
              >
                {item.state === 'done'
                  ? s.done
                  : item.state === 'canceled'
                    ? s.canceled
                    : (item.message ?? s.failed)}
              </div>
            )}
          </CardView>
        );
      })}
      {status ? <div className="animate-pulse text-[13px] text-muted">{status}</div> : null}
    </div>
  );
  const composer = (
    <form
      className="shrink-0 border-t border-line bg-white p-3"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {uploading ? <div className="mb-2 animate-pulse text-[12px] text-muted">{s.uploading}</div> : null}
      {file ? (
        <div className="mb-2 flex items-center gap-2 text-[12px] text-muted">
          <Paperclip className="size-3" /> {s.attached}: {file.name}
          <button type="button" onClick={() => setFile(null)} aria-label={s.cancel}>
            <X className="size-3" />
          </button>
        </div>
      ) : null}
      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={uploading}
          className="rounded-full p-2 text-muted hover:bg-subtle disabled:opacity-50"
          aria-label={s.attach}
          title={s.attach}
        >
          <Paperclip className="size-5" />
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,image/jpeg,image/png,image/webp,image/heic,image/heif"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void attach(f);
          }}
        />
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          rows={2}
          maxLength={MAX_USER_TEXT}
          placeholder={s.placeholder}
          className="min-h-11 flex-1 resize-none rounded-[14px] border border-line px-3 py-2 text-[14px] outline-none focus:border-brand"
          data-testid="agent-input"
        />
        {busy ? (
          <button
            type="button"
            onClick={() => abort.current?.abort()}
            className="rounded-full bg-ink p-2.5 text-white"
            aria-label={s.stop}
          >
            <Square className="size-4" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() && !(file && 'media' in file)}
            className="rounded-full bg-brand-strong p-2.5 text-white disabled:opacity-50"
            aria-label={s.send}
          >
            <Send className="size-4 rtl:-scale-x-100" />
          </button>
        )}
      </div>
    </form>
  );

  if (page)
    return (
      <div className="flex h-dvh flex-col overflow-hidden bg-canvas text-ink" data-testid="agent-studio">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-2 sm:px-4">
          <Link
            href={invitationId ? `/app/invitations/${invitationId}` : '/app/invitations'}
            aria-label={invitationId ? s.back : s.backToEvents}
            title={invitationId ? s.back : s.backToEvents}
            data-testid="studio-back"
            className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:bg-subtle hover:text-ink"
          >
            <ArrowLeft aria-hidden className="icon-dir size-5" />
          </Link>
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-full bg-linear-to-br from-brand to-brand-strong text-white"
          >
            <Sparkles className={cn('size-4', busy && 'motion-safe:animate-pulse')} />
          </span>
          <div className="min-w-0 flex-1">
            <h1 id="agent-title" className="truncate text-[15px] leading-tight font-bold">
              {s.studio}
            </h1>
            <p className="truncate text-[12px] leading-tight text-muted">
              {eventName ? <bdi>{eventName}</bdi> : s.studioSubtitle}
            </p>
          </div>
          {aside ? (
            <button
              type="button"
              onClick={() => {
                setShowAside((v) => !v);
                setFresh(false);
              }}
              aria-controls="studio-aside"
              aria-expanded={showAside}
              data-testid="studio-toggle"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-semibold hover:bg-subtle lg:hidden"
            >
              {showAside ? (
                <MessageSquare aria-hidden className="size-4" />
              ) : (
                <Eye aria-hidden className="size-4" />
              )}
              {showAside ? s.showChat : s.showInvitation}
            </button>
          ) : null}
          <button
            type="button"
            onClick={reset}
            className="grid size-11 place-items-center rounded-full text-muted hover:bg-subtle hover:text-ink"
            aria-label={s.newChat}
            title={s.newChat}
            data-testid="studio-new-chat"
          >
            <RotateCcw className="size-4" />
          </button>
          <Link
            href="/app/support"
            className="grid size-11 place-items-center rounded-full text-muted hover:bg-subtle hover:text-ink max-sm:hidden"
            aria-label={s.help}
            title={s.help}
          >
            <LifeBuoy className="size-4" />
          </Link>
        </header>
        <div className="flex min-h-0 flex-1">
          <main
            aria-labelledby="agent-title"
            data-testid="agent-chat"
            className={cn('flex min-w-0 flex-1 flex-col', aside && showAside && 'max-lg:hidden')}
          >
            <div className="mx-auto flex min-h-0 w-full max-w-[780px] flex-1 flex-col">
              {logView}
              {composer}
            </div>
          </main>
          {aside ? (
            <aside
              id="studio-aside"
              tabIndex={-1}
              aria-label={s.showInvitation}
              className={cn(
                'min-h-0 outline-none flex-col border-line lg:flex lg:w-[clamp(380px,42%,600px)] lg:shrink-0 lg:border-s',
                showAside ? 'flex flex-1' : 'hidden',
              )}
            >
              {aside}
            </aside>
          ) : null}
        </div>
        {aside && fresh && !showAside ? (
          // a phone on the chat: the change is one tap away
          <button
            type="button"
            onClick={() => {
              setShowAside(true);
              setFresh(false);
              // the focus goes with the view (this button is gone)
              setTimeout(() => document.getElementById('studio-aside')?.focus({ preventScroll: true }), 0);
            }}
            data-testid="studio-see-change"
            className="fixed inset-x-0 bottom-[92px] z-20 mx-auto flex w-fit items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-[13px] font-semibold text-white shadow-lg lg:hidden"
          >
            <Eye aria-hidden className="size-4" />
            {s.seeChange}
          </button>
        ) : null}
      </div>
    );

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={s.launcher}
        data-testid="agent-launcher"
        className={cn(
          'fixed z-[55] flex items-center rounded-full bg-linear-to-br from-brand to-brand-strong text-white shadow-[0_14px_34px_-10px_rgba(122,82,48,0.75)] transition-transform hover:-translate-y-0.5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus print:hidden',
          // not over the seating map in full screen: it sat on the tables in the corner
          '[:root:has([data-fullscreen=seating])_&]:hidden',
          inEditor
            ? 'end-3 bottom-[68px] size-11 justify-center lg:end-5 lg:bottom-5'
            : 'end-4 bottom-4 h-13 gap-2.5 ps-1.5 pe-5 max-sm:w-13 max-sm:justify-center max-sm:p-0 sm:end-6 sm:bottom-6',
        )}
      >
        <span
          aria-hidden
          className={cn('grid place-items-center rounded-full', inEditor ? 'size-9' : 'size-10 bg-white/15')}
        >
          <Sparkles className={inEditor ? 'size-[18px]' : 'size-5'} />
        </span>
        {inEditor ? null : <span className="text-[14px] font-semibold max-sm:sr-only">{s.launcher}</span>}
      </button>

      {open ? (
        <div
          ref={dialog}
          role="dialog"
          aria-labelledby="agent-title"
          tabIndex={-1}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.stopPropagation();
              setOpen(false);
            }
          }}
          data-testid="agent-chat"
          className={cn(
            'fixed z-[65] flex flex-col overflow-hidden border outline-none border-line bg-surface text-ink shadow-[0_30px_80px_-20px_rgba(28,25,23,0.45)] print:hidden',
            // phones: the whole screen, so the cards and the keyboard fit
            'inset-0 h-dvh',
            'sm:inset-auto sm:end-6 sm:bottom-6 sm:h-[min(760px,calc(100dvh-48px))] sm:w-[460px] sm:rounded-[22px]',
          )}
        >
          <header className="flex shrink-0 items-center gap-3 bg-linear-to-br from-brand-strong via-brand to-[#c08a55] px-4 py-3 text-white">
            <span
              aria-hidden
              className="grid size-9 shrink-0 place-items-center rounded-full bg-white/15 ring-1 ring-white/25"
            >
              <Sparkles className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="agent-title" className="truncate text-[15px] font-bold">
                {s.title}
              </h2>
              <p className="truncate text-[12px] text-white/80">{s.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={reset}
              className="rounded-full p-2 hover:bg-white/15"
              aria-label={s.newChat}
              title={s.newChat}
            >
              <RotateCcw className="size-4" />
            </button>
            <Link
              href="/app/support"
              onClick={closeOnPhone}
              className="rounded-full p-2 hover:bg-white/15"
              aria-label={s.help}
              title={s.help}
            >
              <LifeBuoy className="size-4" />
            </Link>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-full p-2 hover:bg-white/15"
              aria-label={s.close}
            >
              <X className="size-4" />
            </button>
          </header>

          {logView}
          {composer}
        </div>
      ) : null}
    </>
  );
}
