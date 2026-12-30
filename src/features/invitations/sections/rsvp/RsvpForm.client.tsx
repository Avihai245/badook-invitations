'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useGuest } from '../../renderer/guest.client';
import {
  RSVP_UNCAPPED_MAX,
  type DietaryKey,
  type Locale,
  type RsvpResult,
  type RsvpSubmission,
} from '../../contracts/types';
import { burstFrom } from '../../renderer/fx/burst';
import { motionAllowed } from '../../renderer/fx/motion';
import type { BurstKind } from '../../renderer/fx/theme';
import { formatEntry } from '../../i18n/format';
import { CoreIcon } from '../../ui/core-icons';
import { CalendarMenu, type CalendarLinks } from '../venues/CalendarMenu.client';
import { PRIVACY_REQUEST_PATH } from '@/features/legal/versions';
import { showsAnswersNote, type RsvpNotes } from './notes';
import type { RsvpKey, RsvpStrings } from './strings';

/** Everything the form needs, already localized on the server. */
export interface RsvpFormConfig {
  slug: string;
  locale: Locale;
  /** the Intl locale of the page's language (plural forms) */
  intl: string;
  /** the form's system strings in the page's language (sections/rsvp/strings.ts) */
  strings: RsvpStrings;
  /** where the reply goes (+ the privacy policy), and the sample invitations' note */
  notes: RsvpNotes;
  /** version 2 of the legal documents is in force: the line on who sees the answers (notes.answers) */
  legalNotice?: boolean;
  askChildren: boolean;
  maxAdults: number;
  maxChildren: number;
  /** the hosts don't limit the count: up to RSVP_UNCAPPED_MAX of each, a personal link too */
  allowMoreGuests?: boolean;
  requirePhone: boolean;
  requireEmail: boolean;
  /** the host's form options: an email field at all, one full-name field, the message */
  askEmail: boolean;
  nameFormat: 'split' | 'full';
  askMessage: boolean;
  perAttendeeDetails: boolean;
  dietary: { enabled: boolean; options: DietaryKey[]; note: string | null };
  customQuestions: {
    id: string;
    type: 'text' | 'select' | 'boolean';
    required: boolean;
    label: string;
    options?: { value: string; label: string }[];
  }[];
  messageLabel: string;
  successMessage: string;
  declineMessage: string;
  closedMessage: string;
  calendar: {
    label: string;
    links: CalendarLinks;
    labels: { google: string; apple: string; outlook: string };
  } | null;
  /**
   * 'simulate' in the kitchen sink (P0); 'api' posts to /api/invitations/rsvp (P1); 'review': the
   * draft on the family's review link — nothing is sent, and the form says so.
   */
  submitMode: 'simulate' | 'api' | 'review';
  /** a "yes" bursts in the template's particles (renderer/fx) — none when absent */
  celebrate?: { kind: BurstKind; colors: string[] } | null;
}

interface Adult {
  firstName?: string;
  lastName?: string;
  fullName?: string;
  phone?: string;
  email?: string;
  dietary?: DietaryKey[];
  dietaryNotes?: string;
}
interface Child {
  fullName?: string;
  age?: number;
  dietary?: DietaryKey[];
  dietaryNotes?: string;
}
type Errors = Record<string, string>;

/**
 * What the browser keeps after a reply (§6.6): the edit token (+ the answers, to prefill an edit) —
 * under `rsvp:<slug>`, or `rsvp:<slug>:<guest token>` for a personal link, so guests sharing a browser
 * (or a host trying several personal links) never see or edit each other's reply.
 */
interface StoredReply {
  responseId: string;
  editToken: string;
  draft?: Pick<RsvpSubmission, 'answers' | 'message'> &
    (
      | { attending: true; adults: Adult[]; children: Child[]; extraRequested?: number }
      | { attending: false; contact: Contact }
    );
}
type Contact = { fullName?: string; phone?: string; email?: string };
const storageKey = (slug: string, guestToken?: string) =>
  guestToken ? `rsvp:${slug}:${guestToken}` : `rsvp:${slug}`;
function readReply(key: string): StoredReply | null {
  try {
    const raw = window.localStorage.getItem(key);
    const v = raw ? (JSON.parse(raw) as StoredReply) : null;
    return v && typeof v.editToken === 'string' ? v : null;
  } catch {
    return null;
  }
}
/**
 * What the guest has typed, kept in memory per invitation: the live language switch renders the form
 * again in the other locale, and nothing typed (or the "thank you" screen) may be lost on the way.
 */
interface Draft {
  attending: boolean | null;
  adults: Adult[];
  /** the guest chose how many adults (until then the form shows 0) */
  adultsPicked: boolean;
  children: Child[];
  stash: { adults: Adult[]; children: Child[] };
  answers: Record<string, string | boolean>;
  message: string;
  decline: Contact;
  /** a personal link's "we'd like to bring more people": how many more */
  extra: number;
  /** what the personal link filled in (see the prefill in RsvpForm) */
  prefill: Prefill | null;
  sent: boolean;
  /** the reply went to one of the site's sample invitations: nothing was kept */
  demo: boolean;
}
const drafts = new Map<string, Draft>();

/** A personal link's guest as the form was filled from them: the name, and the phone as it is typed. */
interface Prefill {
  name: string;
  phone: string | undefined;
}
const prefillOf = (guest: { name: string; phone: string | null }): Prefill => ({
  name: guest.name.trim(),
  phone: guest.phone?.startsWith('+972') ? `0${guest.phone.slice(4)}` : (guest.phone ?? undefined),
});

function writeReply(key: string, reply: StoredReply) {
  try {
    window.localStorage.setItem(key, JSON.stringify(reply));
  } catch {
    // private mode / storage full: editing later just creates a new reply
  }
}

const PHONE_OK = (s: string) => /^\d{9,15}$/.test(s.replace(/\D/g, ''));
const EMAIL_OK = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);

const ALLERGIES: DietaryKey[] = ['nut_allergy', 'other_allergy'];
const needsNotes = (p: { dietary?: DietaryKey[] }) => (p.dietary ?? []).some((k) => ALLERGIES.includes(k));

type StoredDraft = NonNullable<StoredReply['draft']>;
type FormShape = Pick<
  RsvpFormConfig,
  'askChildren' | 'maxAdults' | 'maxChildren' | 'nameFormat' | 'dietary' | 'customQuestions'
>;

/**
 * A stored reply refilled for an edit, fitted to the form as it is now: the hosts may have changed it
 * since the guest answered (fewer adults, no children, a dietary option or a question taken away).
 * Whatever the form can no longer show is left out, so the guest sees — and sends — only what it asks;
 * the server would refuse the rest, on fields the guest can neither see nor change.
 */
export function fitStoredReply(
  draft: StoredDraft,
  form: FormShape,
  party: number | null = null,
): StoredDraft {
  const answers: Record<string, string | boolean> = {};
  for (const q of form.customQuestions) {
    const v = draft.answers?.[q.id];
    if (v === undefined) continue;
    const fits =
      q.type === 'boolean'
        ? typeof v === 'boolean'
        : typeof v === 'string' && (q.type === 'text' || !!q.options?.some((o) => o.value === v));
    if (fits) answers[q.id] = v;
  }
  if (!draft.attending) return { ...draft, answers };

  const offered = new Set<DietaryKey>(form.dietary.enabled ? form.dietary.options : []);
  const diet = (p: { dietary?: DietaryKey[]; dietaryNotes?: string }) => {
    const dietary = (p.dietary ?? []).filter((k) => offered.has(k));
    // the allergy notes show (and are sent) only with an allergy still ticked
    return { dietary, dietaryNotes: needsNotes({ dietary }) ? p.dietaryNotes : undefined };
  };
  const name = (p: Adult): Adult => {
    const split = [p.firstName, p.lastName].map((s) => s?.trim()).filter(Boolean);
    if (form.nameFormat === 'full')
      return p.fullName?.trim() || !split.length ? p : { ...p, fullName: split.join(' ') };
    if (split.length || !p.fullName?.trim()) return p;
    const [first = '', ...rest] = p.fullName.trim().split(/\s+/);
    return { ...p, firstName: first, lastName: rest.join(' ') };
  };
  // "we'd like to bring more" that the hosts approved: they counted those people as adults and invited
  // the guest with them all (owner_extra_decision) — the edit comes back with them, as people without
  // details, not with the request the server no longer has (sent again, the reply lost them: r12-n0)
  const asked = draft.extraRequested ?? 0;
  const approved =
    asked > 0 && party !== null && party >= draft.adults.length + draft.children.length + asked;
  const people = approved
    ? [...draft.adults, ...Array.from({ length: asked }, (): Adult => ({}))]
    : draft.adults;
  // a personal link counts as many as the guest was invited with (as the form's steppers do)
  const adults = (people.length ? people : [{}])
    .slice(0, Math.max(1, party ?? form.maxAdults))
    .map((p) => ({ ...name(p), ...diet(p) }));
  const maxChildren = !form.askChildren
    ? 0
    : party !== null
      ? Math.max(0, party - adults.length)
      : form.maxChildren;
  const children = draft.children.slice(0, maxChildren).map((c) => ({ ...c, ...diet(c) }));
  return { ...draft, answers, adults, children, ...(approved ? { extraRequested: 0 } : {}) };
}

/** The notes under the form and in its "thank you": the invitation's own quiet UI text. */
const NOTE_STYLE: CSSProperties = {
  fontFamily: 'var(--f-ui)',
  fontSize: 13,
  lineHeight: 1.55,
  color: 'var(--inv-ink-muted)',
  maxWidth: '44ch',
  marginInline: 'auto',
  textAlign: 'center',
};

function Field({
  id,
  label,
  required,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className={error ? 'field err' : 'field'}>
      <label htmlFor={id}>
        {label}
        {required ? <span className="req"> *</span> : null}
      </label>
      {children}
      <span className="msg" id={`${id}-err`} role={error ? 'alert' : undefined}>
        {error ?? ''}
      </span>
    </div>
  );
}

export function RsvpForm({ config }: { config: RsvpFormConfig }) {
  const L = config.locale;
  /** a system string of the form, in the page's language (`_l` keeps the call sites of the dictionary) */
  const t = (_l: Locale, key: RsvpKey, vars?: Record<string, string | number>) =>
    formatEntry(config.strings[key], config.intl, vars);
  const uid = useId();
  const fid = (path: string) => `${uid}-${path}`;
  const renderedAt = useRef(0);
  const formRef = useRef<HTMLDivElement>(null);
  const [kept] = useState(() => drafts.get(config.slug));
  const [attending, setAttending] = useState<boolean | null>(kept?.attending ?? null);
  const [adults, setAdults] = useState<Adult[]>(kept?.adults ?? [{}]);
  const [children, setChildren] = useState<Child[]>(kept?.children ?? []);
  // How many adults come is the guest's own choice: the form starts at 0 (never at the number the
  // hosts invited them with, nor at a count a WhatsApp button assumed) until they pick one. The list
  // keeps the person answering (their name and phone) all along.
  const [adultsPicked, setAdultsPicked] = useState(kept?.adultsPicked ?? false);
  // Removed attendee cards are stashed so decreasing then increasing keeps what was typed (§6.2).
  const stash = useRef<{ adults: Adult[]; children: Child[] }>(kept?.stash ?? { adults: [], children: [] });
  const [answers, setAnswers] = useState<Record<string, string | boolean>>(kept?.answers ?? {});
  const [message, setMessage] = useState(kept?.message ?? '');
  const [decline, setDecline] = useState<Contact>(kept?.decline ?? {});
  const [errors, setErrors] = useState<Errors>({});
  /** an error the form has no field for (the server's `adults`, `children`, `a0.dietary`…): said by Send */
  const [formError, setFormError] = useState(false);
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>(kept?.sent ? 'sent' : 'idle');
  const [demo, setDemo] = useState(kept?.demo ?? false);
  const [focusFirstError, setFocusFirstError] = useState(0);
  const [closed, setClosed] = useState(false);
  const [reply, setReply] = useState<StoredReply | null>(null);
  /** the "thank you" of a reply sent just now (celebrated) — not one shown again after a language switch */
  const [fresh, setFresh] = useState(false);
  const badge = useRef<HTMLSpanElement>(null);
  const hpRef = useRef<HTMLInputElement>(null);
  // The form changes face under the guest's hand: after Send the thank-you takes the focus (it is read
  // out, and "add to calendar" is the next Tab), after "edit my answer" the form's first choice does —
  // not <body>, from where a keyboard starts again at the top of the invitation.
  const thanks = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<'thanks' | 'form' | null>(null);
  useEffect(() => {
    const to = focusNext.current;
    if (!to || status === 'sending') return;
    focusNext.current = null;
    if (to === 'thanks' && status === 'sent') thanks.current?.focus();
    else if (to === 'form' && status === 'idle') {
      const form = formRef.current;
      (
        form?.querySelector<HTMLElement>('.choice input:checked') ??
        form?.querySelector<HTMLElement>('.choice input')
      )?.focus();
    }
  }, [status]);
  // A personal link (?g=): the guest's name and phone fill whatever is still empty — and follow the
  // hosts' fresh details while a field still holds what the link filled in: a reload shows the guest
  // kept for the visit first, then the server's (renamed since?), and a guest the hosts deleted takes
  // their details away. What the guest typed is theirs and stays.
  const guest = useGuest();
  const prefilled = useRef<Prefill | null>(kept?.prefill ?? null);
  useEffect(() => {
    const before = prefilled.current;
    const after = guest ? prefillOf(guest) : null;
    if (!before && !after) return;
    prefilled.current = after;
    /** untouched by the guest: empty, or still as the link filled it */
    const untouched = (value: string | undefined, filled: string | undefined) =>
      !value || (before !== null && value === filled);
    const split = (name: string | undefined) => {
      const [first = '', ...rest] = (name ?? '').split(/\s+/);
      return { first, last: rest.join(' ') };
    };
    const was = split(before?.name);
    const is = split(after?.name);
    setAdults((list) => {
      const p = { ...(list[0] ?? {}) };
      if (config.nameFormat === 'full') {
        if (untouched(p.fullName, before?.name)) p.fullName = after?.name;
      } else if (untouched(p.firstName, was.first) && untouched(p.lastName, was.last)) {
        // the first and last name go together: one typed over keeps the other as it is
        p.firstName = is.first;
        p.lastName = is.last;
      }
      if (untouched(p.phone, before?.phone)) p.phone = after?.phone;
      return [p, ...list.slice(1)];
    });
    setDecline((d) => ({
      ...d,
      fullName: untouched(d.fullName, before?.name) ? after?.name : d.fullName,
      phone: untouched(d.phone, before?.phone) ? after?.phone : d.phone,
    }));
  }, [guest, config.nameFormat]);

  // the answer the guest gave another way (a WhatsApp button, the hosts) starts the form: coming or
  // not. How many is chosen here: a "yes" on WhatsApp counted the invitation, which the guest never chose.
  const known = guest?.answer ?? null;
  const presetFromKnown = useRef(false);
  useEffect(() => {
    if (!known || presetFromKnown.current || kept) return;
    presetFromKnown.current = true;
    setAttending((a) => (a === null ? known.attending : a));
  }, [known, kept]);

  // a personal link counts as many as the guest was invited with — whatever the section's maximum —
  // and no more: anyone beyond it is a request the hosts approve (submit_rsvp keeps it apart). When
  // the hosts don't limit it, the guest counts whoever comes (the whole family), on any link.
  const uncapped = !!config.allowMoreGuests;
  const party = uncapped ? null : (guest?.partySize ?? null);
  const maxAdults = uncapped
    ? RSVP_UNCAPPED_MAX
    : party !== null
      ? Math.max(1, party - children.length)
      : config.maxAdults;
  const maxChildren = !config.askChildren
    ? 0
    : uncapped
      ? RSVP_UNCAPPED_MAX
      : party !== null
        ? Math.max(0, party - (adultsPicked ? adults.length : 0))
        : config.maxChildren;
  // a language switch renders the form again: the request stays with the rest of the draft
  const [extra, setExtra] = useState(kept?.extra ?? 0);
  const full = party !== null && adultsPicked && adults.length + children.length >= party;
  useEffect(() => {
    if (party === null) return;
    // a draft from before the link was known: no more than the invitation
    setAdults((list) => (list.length > party ? list.slice(0, Math.max(1, party)) : list));
    setChildren((list) => list.slice(0, Math.max(0, party - 1)));
  }, [party]);

  useEffect(() => {
    renderedAt.current = Date.now();
  }, []);
  // the reply this browser sent — through this guest's personal link, or the general link
  const replyKey = storageKey(config.slug, guest?.token);
  useEffect(() => {
    if (config.submitMode === 'api') setReply(readReply(replyKey));
  }, [config.submitMode, replyKey]);

  useEffect(() => {
    drafts.set(config.slug, {
      attending,
      adults,
      adultsPicked,
      children,
      stash: stash.current,
      answers,
      message,
      decline,
      extra,
      prefill: prefilled.current,
      sent: status === 'sent',
      demo,
    });
  }, [
    config.slug,
    attending,
    adults,
    adultsPicked,
    children,
    answers,
    message,
    decline,
    extra,
    status,
    demo,
  ]);

  // A reply just sent: the (much shorter) "thank you" replaces the form — bring it into view, then a
  // "yes" bursts in the template's particles from the badge as its ring closes.
  const celebrateKind = config.celebrate?.kind;
  const celebrateColors = config.celebrate?.colors.join(',') ?? '';
  useEffect(() => {
    if (status !== 'sent' || !fresh) return;
    const el = badge.current?.parentElement;
    const r = el?.getBoundingClientRect();
    if (el && r && (r.top < 0 || r.bottom > window.innerHeight))
      el.scrollIntoView?.({ block: 'center', behavior: motionAllowed() ? 'smooth' : 'auto' });
    if (!attending || !celebrateKind || !celebrateColors) return;
    const id = window.setTimeout(
      () => burstFrom(badge.current, celebrateKind, celebrateColors.split(','), { x: 0.5, y: 0.5 }),
      480,
    );
    return () => window.clearTimeout(id);
  }, [status, fresh, attending, celebrateKind, celebrateColors]);

  /**
   * "You already replied — edit": refill the form from the stored answers, fitted to the form as it is
   * now (the hosts may have changed it since); the next send replaces the reply.
   */
  const editStoredReply = () => {
    if (!reply?.draft) return;
    const d = fitStoredReply(reply.draft, config, party);
    setAnswers(d.answers ?? {});
    setMessage(d.message ?? '');
    setErrors({});
    setFormError(false);
    if (d.attending) {
      setAttending(true);
      setAdults(d.adults.length ? d.adults : [{}]);
      // the guest's own earlier reply, brought back at their click
      setAdultsPicked(d.adults.length > 0);
      setChildren(d.children);
      // a personal link's "we'd like to bring more" comes back too (sent again with the edit)
      setExtra(d.extraRequested ?? 0);
    } else {
      setAttending(false);
      setDecline(d.contact);
    }
  };

  useEffect(() => {
    if (!focusFirstError) return;
    const el = formRef.current?.querySelector<HTMLElement>(
      '.err-count, .field.err input, .field.err select, .field.err textarea',
    );
    // the number of adults has no field of its own: its "+" is where the answer is given
    const target = el?.matches('.err-count')
      ? el.previousElementSibling?.querySelector<HTMLElement>('.stepper button:last-of-type')
      : el;
    target?.focus();
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [focusFirstError]);

  const clearError = (path: string) =>
    setErrors((e) => {
      if (!(path in e)) return e;
      const next = { ...e };
      delete next[path];
      return next;
    });

  const updateAdult = (i: number, patch: Partial<Adult>) => {
    setAdults((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  };
  const updateChild = (i: number, patch: Partial<Child>) => {
    setChildren((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  };

  const step = (kind: 'adults' | 'children', delta: 1 | -1) => {
    // the first "+" on the adults turns the 0 shown into the one answering
    if (kind === 'adults' && !adultsPicked) {
      if (delta > 0) {
        setAdultsPicked(true);
        setErrors(({ adults: _cleared, ...rest }) => rest);
      }
      return;
    }
    const [list, set, min, max] =
      kind === 'adults'
        ? ([adults, setAdults, 1, maxAdults] as const)
        : ([children, setChildren, 0, maxChildren] as const);
    if (delta > 0 && list.length < max) {
      const restored = stash.current[kind][list.length] ?? {};
      (set as (v: (Adult | Child)[]) => void)([...list, restored]);
    } else if (delta < 0 && list.length > min) {
      stash.current[kind][list.length - 1] = list[list.length - 1]!;
      (set as (v: (Adult | Child)[]) => void)(list.slice(0, -1));
    }
  };

  const toggleDiet = (current: DietaryKey[] | undefined, key: DietaryKey, checked: boolean): DietaryKey[] => {
    let next = new Set(current ?? []);
    if (checked) {
      // `none` is mutually exclusive with every other key (§3 validation rules)
      if (key === 'none') next = new Set<DietaryKey>(['none']);
      else {
        next.delete('none');
        next.add(key);
      }
    } else next.delete(key);
    return [...next];
  };

  function validate(): Errors {
    const e: Errors = {};
    const req = t(L, 'rsvp.error.required');
    if (attending) {
      if (!adultsPicked) e.adults = t(L, 'rsvp.error.count');
      adults.forEach((p, i) => {
        // without per-attendee details only the primary contact is asked for a name (§3)
        if (i === 0 || config.perAttendeeDetails) {
          if (config.nameFormat === 'full') {
            if (!p.fullName?.trim()) e[`a${i}.fullName`] = req;
          } else {
            if (!p.firstName?.trim()) e[`a${i}.firstName`] = req;
            if (!p.lastName?.trim()) e[`a${i}.lastName`] = req;
          }
        }
        if (needsNotes(p) && !p.dietaryNotes?.trim()) e[`a${i}.dietaryNotes`] = req;
      });
      const p0 = adults[0] ?? {};
      const phone = p0.phone?.trim() ?? '';
      const email = config.askEmail ? (p0.email?.trim() ?? '') : '';
      if (phone ? !PHONE_OK(phone) : config.requirePhone)
        e['a0.phone'] = phone ? t(L, 'rsvp.error.phone') : req;
      if (config.askEmail && (email ? !EMAIL_OK(email) : config.requireEmail))
        e['a0.email'] = email ? t(L, 'rsvp.error.email') : req;
      if (config.perAttendeeDetails) {
        children.forEach((c, i) => {
          if (!c.fullName?.trim()) e[`c${i}.fullName`] = req;
          if (needsNotes(c) && !c.dietaryNotes?.trim()) e[`c${i}.dietaryNotes`] = req;
        });
      }
      for (const q of config.customQuestions) {
        const v = answerOf(q);
        if (q.required && (v === undefined || v === '' || v === false)) e[`q.${q.id}`] = req;
      }
    } else {
      const phone = decline.phone?.trim() ?? '';
      const email = config.askEmail ? (decline.email?.trim() ?? '') : '';
      if (!decline.fullName?.trim()) e['d.fullName'] = req;
      // a way to reach them: phone or email — just the phone when email isn't asked
      if (!phone && !email) e['d.phone'] = config.askEmail ? t(L, 'rsvp.error.contact') : req;
      if (phone && !PHONE_OK(phone)) e['d.phone'] = t(L, 'rsvp.error.phone');
      if (email && !EMAIL_OK(email)) e['d.email'] = t(L, 'rsvp.error.email');
    }
    return e;
  }

  /**
   * What the guest answered. A select starts on "choose an answer", not on its first option: an option
   * the guest never picked would reach the hosts' counts (a shuttle seat, a meal) as theirs. A yes/no
   * is a box the guest saw: left unticked, the answer is "no" — sent as such, so the hosts can tell it
   * from a reply that never had the question.
   */
  const answerOf = (q: RsvpFormConfig['customQuestions'][number]) =>
    answers[q.id] ?? (q.type === 'boolean' ? false : undefined);

  function payload(): RsvpSubmission {
    const answered = Object.fromEntries(
      config.customQuestions.flatMap((q) => {
        const v = answerOf(q);
        return v === undefined || v === '' ? [] : [[q.id, v]];
      }),
    );
    const base = {
      invitationSlug: config.slug,
      locale: L,
      hp: hpRef.current?.value ?? '',
      renderedAt: renderedAt.current,
      answers: attending ? answered : {},
      message: config.askMessage ? message.trim() || null : null,
      ...(reply ? { editToken: reply.editToken } : {}),
      ...(guest ? { guestToken: guest.token } : {}),
    };
    // asked to bring more than the invitation (the personal link only): a request for the hosts
    const more = attending && full && extra > 0 ? { extraRequested: extra } : {};
    const nullable = (v: string | undefined) => (v?.trim() ? v.trim() : null);
    if (!attending) {
      return {
        ...base,
        attending: false,
        contact: {
          fullName: decline.fullName?.trim() ?? '',
          phone: nullable(decline.phone),
          email: config.askEmail ? nullable(decline.email) : null,
        },
      };
    }
    return {
      ...base,
      attending: true,
      ...more,
      adults: adults.map((p, i) => ({
        firstName: config.nameFormat === 'full' ? '' : (p.firstName?.trim() ?? ''),
        lastName: config.nameFormat === 'full' ? '' : (p.lastName?.trim() ?? ''),
        ...(config.nameFormat === 'full' ? { fullName: p.fullName?.trim() ?? '' } : {}),
        phone: i === 0 ? nullable(p.phone) : null,
        email: i === 0 && config.askEmail ? nullable(p.email) : null,
        dietary: p.dietary ?? [],
        dietaryNotes: nullable(p.dietaryNotes),
      })),
      children: children.map((c) => ({
        fullName: c.fullName?.trim() ?? '',
        age: c.age ?? 0,
        dietary: c.dietary ?? [],
        dietaryNotes: nullable(c.dietaryNotes),
      })),
    };
  }

  /**
   * Some error has no field on screen to show it (every field has its `<id>-err` message; the number of
   * adults says its own under the stepper, whenever the guest is coming).
   */
  const unshown = (e: Errors) =>
    Object.keys(e).some((k) => !(k === 'adults' && attending) && !document.getElementById(`${fid(k)}-err`));

  async function submit() {
    const e = validate();
    setErrors(e);
    setFormError(unshown(e));
    if (Object.keys(e).length) {
      setFocusFirstError((n) => n + 1);
      return;
    }
    focusNext.current = 'thanks';
    setStatus('sending');
    if (config.submitMode === 'simulate' || config.submitMode === 'review') {
      await new Promise((r) => setTimeout(r, 700));
      if (config.submitMode === 'review') setDemo(true);
      setFresh(true);
      setStatus('sent');
      return;
    }
    // the server rejects replies sent less than 3s after the form appeared (§4)
    const wait = 3100 - (Date.now() - renderedAt.current);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const body = payload();
    let result: (RsvpResult & { demo?: boolean }) | null = null;
    try {
      const res = await fetch('/api/invitations/rsvp', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      result = (await res.json().catch(() => null)) as (RsvpResult & { demo?: boolean }) | null;
    } catch {
      result = null;
    }
    if (result?.ok) {
      // a sample invitation keeps nothing: neither does the browser
      if ('demo' in result && result.demo) {
        setDemo(true);
        setFresh(true);
        setStatus('sent');
        return;
      }
      const { hp: _hp, renderedAt: _r, invitationSlug: _s, locale: _l, editToken: _t, ...rest } = body;
      const draft = (
        rest.attending ? { ...rest, adults, children } : { ...rest, contact: decline }
      ) as StoredReply['draft'];
      const stored = { responseId: result.responseId, editToken: result.editToken, draft };
      writeReply(replyKey, stored);
      setReply(stored);
      setFresh(true);
      setStatus('sent');
      // the invitation's insights count the reply (features/insights: nothing listens without them)
      window.dispatchEvent(new CustomEvent('badook:insight', { detail: 'rsvp_sent' }));
      return;
    }
    if (result && !result.ok && result.code === 'closed') {
      setClosed(true);
      setStatus('idle');
      return;
    }
    if (result && !result.ok && result.fieldErrors) {
      // a refusal is never silent: what no field can show (the form changed since the page opened)
      // is said by Send
      setErrors(result.fieldErrors);
      setFormError(unshown(result.fieldErrors));
      setStatus('idle');
      setFocusFirstError((n) => n + 1);
      return;
    }
    // network error / rate limited / server error: keep everything typed (§6.5)
    setStatus('error');
  }

  if (status === 'sent') {
    return (
      <div className="success" role="status" aria-live="polite" data-fresh={fresh ? '' : undefined}>
        <span className="success-badge" ref={badge}>
          <svg
            width="64"
            height="64"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" fill="currentColor" stroke="none" opacity=".07" />
            <circle cx="12" cy="12" r="10" opacity=".25" />
            <circle className="ring" cx="12" cy="12" r="10" pathLength={1} transform="rotate(-90 12 12)" />
            <path className="draw" d="m7.5 12.5 3 3 6-6.5" />
          </svg>
        </span>
        <h3 ref={thanks} tabIndex={-1}>
          {attending ? config.successMessage : config.declineMessage}
        </h3>
        {demo ? (
          <p className="demo-note" style={NOTE_STYLE}>
            {config.submitMode === 'review' ? config.notes.draft : config.notes.demo}
          </p>
        ) : null}
        {attending && config.calendar ? (
          <div className="actions">
            <CalendarMenu
              label={config.calendar.label}
              links={config.calendar.links}
              labels={config.calendar.labels}
            />
          </div>
        ) : null}
        <button
          className="linkbtn"
          type="button"
          onClick={() => {
            setFresh(false);
            focusNext.current = 'form';
            setStatus('idle');
          }}
        >
          {t(L, 'rsvp.editResponse')}
        </button>
      </div>
    );
  }

  const dietChips = (
    who: string,
    selected: DietaryKey[] | undefined,
    onChange: (next: DietaryKey[]) => void,
  ) => (
    <div className="chips">
      {config.dietary.options.map((k) => {
        const on = (selected ?? []).includes(k);
        return (
          <label className="chip" key={k}>
            <input
              type="checkbox"
              value={k}
              checked={on}
              onChange={(ev) => onChange(toggleDiet(selected, k, ev.target.checked))}
              data-diet={who}
            />
            <span>
              {on ? <CoreIcon name="check" size={14} strokeWidth={2} /> : null}
              {t(L, `diet.${k}`)}
            </span>
          </label>
        );
      })}
    </div>
  );

  const input = (
    path: string,
    label: string,
    value: string | undefined,
    onChange: (v: string) => void,
    opts: {
      required?: boolean;
      type?: string;
      ltr?: boolean;
      inputMode?: 'tel' | 'email';
      placeholder?: string;
      autoComplete?: string;
    } = {},
  ) => (
    <Field id={fid(path)} label={label} required={opts.required} error={errors[path]}>
      <input
        id={fid(path)}
        value={value ?? ''}
        type={opts.type ?? 'text'}
        dir={opts.ltr ? 'ltr' : undefined}
        inputMode={opts.inputMode}
        placeholder={opts.placeholder}
        autoComplete={opts.autoComplete ?? 'off'}
        aria-invalid={errors[path] ? true : undefined}
        aria-describedby={errors[path] ? `${fid(path)}-err` : undefined}
        onChange={(ev) => {
          onChange(ev.target.value);
          clearError(path);
        }}
      />
    </Field>
  );

  // named by its question: "how many adults? — fewer, 2, more" (not two unnamed "fewer" buttons)
  const stepper = (kind: 'adults' | 'children', value: number, min: number, max: number) => (
    <div className="stepper" role="group" aria-labelledby={fid(`${kind}-q`)}>
      <button
        type="button"
        onClick={() => step(kind, -1)}
        disabled={value <= min}
        aria-label={t(L, 'rsvp.decrease')}
      >
        <CoreIcon name="minus" size={18} />
      </button>
      <output aria-live="polite">
        {/* a new number bumps in (invitation.css) — the live region itself stays */}
        <span className="bump" key={value}>
          {value}
        </span>
      </output>
      <button
        type="button"
        onClick={() => step(kind, 1)}
        disabled={value >= max}
        aria-label={t(L, 'rsvp.increase')}
      >
        <CoreIcon name="plus" size={18} />
      </button>
    </div>
  );

  if (closed) return <p className="closed">{config.closedMessage}</p>;

  return (
    // data-insight-area: the invitation's insights count the form's first touch (features/insights)
    <div ref={formRef} data-insight-area="rsvp">
      {/* a personal link whose guest answered another way (a WhatsApp button, the hosts): said too */}
      {(reply || guest?.answer) && status !== 'sending' ? (
        <p className="replied" role="status">
          <CoreIcon name="check" size={16} strokeWidth={2} />
          {reply?.draft ? (
            <button type="button" className="linkbtn" onClick={editStoredReply}>
              {t(L, 'rsvp.alreadyReplied')}
            </button>
          ) : (
            t(L, 'rsvp.alreadyReplied')
          )}
        </p>
      ) : null}
      <p className="q" id={fid('att')}>
        {t(L, 'rsvp.willAttend')} <span className="req">*</span>
      </p>
      <div className="choice" role="radiogroup" aria-labelledby={fid('att')}>
        {([true, false] as const).map((v) => (
          <label className={attending === v ? 'opt on' : 'opt'} key={String(v)}>
            <input
              type="radio"
              name={fid('attending')}
              checked={attending === v}
              onChange={() => {
                setAttending(v);
                setErrors({});
                setFormError(false);
              }}
            />
            <span className="radio" aria-hidden="true">
              {attending === v ? <CoreIcon name="check" size={12} strokeWidth={3} /> : null}
            </span>
            {t(L, v ? 'rsvp.yes' : 'rsvp.no')}
          </label>
        ))}
      </div>

      {attending === true ? (
        <>
          <div className="grp steppers">
            <div className="srow">
              <p className="q" id={fid('adults-q')}>
                <CoreIcon name="users" size={18} />
                {t(L, 'rsvp.adults')}
              </p>
              {stepper('adults', adultsPicked ? adults.length : 0, adultsPicked ? 1 : 0, maxAdults)}
            </div>
            {errors.adults ? (
              <p className="msg err-count" role="alert" data-testid="rsvp-count-error">
                {errors.adults}
              </p>
            ) : null}
            {config.askChildren ? (
              <div className="srow">
                <p className="q" id={fid('children-q')}>
                  <CoreIcon name="baby" size={18} />
                  {t(L, 'rsvp.children')}
                </p>
                {stepper('children', children.length, 0, maxChildren)}
              </div>
            ) : null}
            {/* how many the hosts invited the guest with is never shown: the guest chooses who comes
                (Avihai, Dec 18 2026). Past it, the steppers stop and "bring more" asks the hosts. */}
            {full ? (
              <>
                <div className="srow" data-testid="rsvp-bring-more">
                  <p className="q" id={fid('extra-q')}>
                    <CoreIcon name="plus" size={18} />
                    {t(L, 'rsvp.bringMore')}
                  </p>
                  <div className="stepper" role="group" aria-labelledby={fid('extra-q')}>
                    <button
                      type="button"
                      onClick={() => setExtra((n) => Math.max(0, n - 1))}
                      disabled={extra <= 0}
                      aria-label={t(L, 'rsvp.decrease')}
                    >
                      <CoreIcon name="minus" size={18} />
                    </button>
                    <output aria-live="polite">
                      <span className="bump" key={extra}>
                        {extra}
                      </span>
                    </output>
                    <button
                      type="button"
                      onClick={() => setExtra((n) => Math.min(20, n + 1))}
                      disabled={extra >= 20}
                      aria-label={t(L, 'rsvp.increase')}
                    >
                      <CoreIcon name="plus" size={18} />
                    </button>
                  </div>
                </div>
                {extra > 0 ? <p className="note">{t(L, 'rsvp.bringMoreHint')}</p> : null}
              </>
            ) : null}
          </div>

          <div className="grp">
            {/* Without details per guest, only the person answering is asked: their name and phone as
                plain fields, the same as when declining — no "the adults' details" heading and no
                "guest 1" card (which read as if the hosts' setting were ignored). */}
            {config.perAttendeeDetails ? <p className="q">{t(L, 'rsvp.adultDetails')}</p> : null}
            {adults.map((p, i) =>
              i > 0 && !config.perAttendeeDetails ? null : (
                <div className={config.perAttendeeDetails ? 'person' : undefined} key={i}>
                  {config.perAttendeeDetails ? (
                    <h4>
                      {t(L, 'rsvp.person', { n: i + 1 })}
                      {i === 0 ? <span className="tag">{t(L, 'rsvp.primaryContact')}</span> : null}
                    </h4>
                  ) : null}
                  {config.nameFormat === 'full' ? (
                    input(
                      `a${i}.fullName`,
                      t(L, 'rsvp.fullName'),
                      p.fullName,
                      (v) => updateAdult(i, { fullName: v }),
                      {
                        required: true,
                        autoComplete: i === 0 ? 'name' : 'off',
                      },
                    )
                  ) : (
                    <div className="row2">
                      {input(
                        `a${i}.firstName`,
                        t(L, 'rsvp.firstName'),
                        p.firstName,
                        (v) => updateAdult(i, { firstName: v }),
                        {
                          required: true,
                          autoComplete: i === 0 ? 'given-name' : 'off',
                        },
                      )}
                      {input(
                        `a${i}.lastName`,
                        t(L, 'rsvp.lastName'),
                        p.lastName,
                        (v) => updateAdult(i, { lastName: v }),
                        {
                          required: true,
                          autoComplete: i === 0 ? 'family-name' : 'off',
                        },
                      )}
                    </div>
                  )}
                  {i === 0 ? (
                    <div className={config.askEmail ? 'row2' : undefined}>
                      {input('a0.phone', t(L, 'rsvp.phone'), p.phone, (v) => updateAdult(0, { phone: v }), {
                        required: config.requirePhone,
                        type: 'tel',
                        ltr: true,
                        inputMode: 'tel',
                        placeholder: t(L, 'rsvp.phonePlaceholder'),
                        autoComplete: 'tel',
                      })}
                      {config.askEmail
                        ? input(
                            'a0.email',
                            t(L, 'rsvp.email'),
                            p.email,
                            (v) => updateAdult(0, { email: v }),
                            {
                              required: config.requireEmail,
                              type: 'email',
                              ltr: true,
                              inputMode: 'email',
                              placeholder: 'name@example.com',
                              autoComplete: 'email',
                            },
                          )
                        : null}
                    </div>
                  ) : null}
                  {config.dietary.enabled ? (
                    <>
                      <div className="field">
                        <label>{t(L, 'rsvp.dietary')}</label>
                        {i === 0 && config.dietary.note ? (
                          <p className="note">{config.dietary.note}</p>
                        ) : null}
                        {dietChips(`a${i}`, p.dietary, (next) => {
                          updateAdult(i, { dietary: next });
                          if (!next.some((k) => ALLERGIES.includes(k))) clearError(`a${i}.dietaryNotes`);
                        })}
                      </div>
                      {needsNotes(p)
                        ? input(
                            `a${i}.dietaryNotes`,
                            t(L, 'rsvp.dietaryNotes'),
                            p.dietaryNotes,
                            (v) => updateAdult(i, { dietaryNotes: v }),
                            {
                              required: true,
                            },
                          )
                        : null}
                    </>
                  ) : null}
                </div>
              ),
            )}
          </div>

          {children.length && config.perAttendeeDetails ? (
            <div className="grp">
              <p className="q">{t(L, 'rsvp.childDetails')}</p>
              {children.map((c, i) => (
                <div className="person" key={i}>
                  <h4>{t(L, 'rsvp.child', { n: i + 1 })}</h4>
                  <div className="row2">
                    {input(
                      `c${i}.fullName`,
                      t(L, 'rsvp.fullName'),
                      c.fullName,
                      (v) => updateChild(i, { fullName: v }),
                      {
                        required: true,
                      },
                    )}
                    <Field id={fid(`c${i}.age`)} label={t(L, 'rsvp.age')} required>
                      <select
                        id={fid(`c${i}.age`)}
                        value={c.age ?? 0}
                        onChange={(ev) => updateChild(i, { age: Number(ev.target.value) })}
                      >
                        {Array.from({ length: 18 }, (_, n) => (
                          <option key={n} value={n}>
                            {n}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                  {config.dietary.enabled ? (
                    <>
                      <div className="field">
                        <label>{t(L, 'rsvp.dietary')}</label>
                        {dietChips(`c${i}`, c.dietary, (next) => updateChild(i, { dietary: next }))}
                      </div>
                      {needsNotes(c)
                        ? input(
                            `c${i}.dietaryNotes`,
                            t(L, 'rsvp.dietaryNotes'),
                            c.dietaryNotes,
                            (v) => updateChild(i, { dietaryNotes: v }),
                            {
                              required: true,
                            },
                          )
                        : null}
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {config.customQuestions.map((q) => {
            // wired like every other field: answering clears its error; the error is announced and
            // named by the control it belongs to
            const path = `q.${q.id}`;
            const error = errors[path];
            const answer = (v: string | boolean) => {
              setAnswers((a) => ({ ...a, [q.id]: v }));
              clearError(path);
            };
            const aria = {
              'aria-invalid': error ? true : undefined,
              'aria-describedby': error ? `${fid(path)}-err` : undefined,
            };
            return (
              <div className={error ? 'grp field err' : 'grp field'} key={q.id}>
                {q.type === 'boolean' ? (
                  <label className="chip">
                    <input
                      id={fid(path)}
                      type="checkbox"
                      checked={answers[q.id] === true}
                      onChange={(ev) => answer(ev.target.checked)}
                      {...aria}
                    />
                    <span>
                      {answers[q.id] === true ? <CoreIcon name="check" size={14} strokeWidth={2} /> : null}
                      {q.label}
                      {q.required ? <span className="req"> *</span> : null}
                    </span>
                  </label>
                ) : (
                  <>
                    <label className="q" htmlFor={fid(path)}>
                      {q.label}
                      {q.required ? <span className="req"> *</span> : null}
                    </label>
                    {q.type === 'select' ? (
                      <select
                        id={fid(path)}
                        value={String(answerOf(q) ?? '')}
                        onChange={(ev) => answer(ev.target.value)}
                        {...aria}
                      >
                        <option value="">{t(L, 'rsvp.choose')}</option>
                        {q.options?.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={fid(path)}
                        value={String(answers[q.id] ?? '')}
                        onChange={(ev) => answer(ev.target.value)}
                        {...aria}
                      />
                    )}
                  </>
                )}
                <span className="msg" id={`${fid(path)}-err`} role={error ? 'alert' : undefined}>
                  {error ?? ''}
                </span>
              </div>
            );
          })}
        </>
      ) : null}

      {attending === false ? (
        <div className="grp">
          {input(
            'd.fullName',
            t(L, 'rsvp.fullName'),
            decline.fullName,
            (v) => setDecline((d) => ({ ...d, fullName: v })),
            {
              required: true,
              autoComplete: 'name',
            },
          )}
          <div className={config.askEmail ? 'row2' : undefined}>
            {input(
              'd.phone',
              t(L, 'rsvp.phone'),
              decline.phone,
              (v) => setDecline((d) => ({ ...d, phone: v })),
              {
                // without an email field the phone is the only way to reach them
                required: !config.askEmail,
                type: 'tel',
                ltr: true,
                inputMode: 'tel',
                placeholder: t(L, 'rsvp.phonePlaceholder'),
                autoComplete: 'tel',
              },
            )}
            {config.askEmail
              ? input(
                  'd.email',
                  t(L, 'rsvp.email'),
                  decline.email,
                  (v) => setDecline((d) => ({ ...d, email: v })),
                  {
                    type: 'email',
                    ltr: true,
                    inputMode: 'email',
                    placeholder: 'name@example.com',
                    autoComplete: 'email',
                  },
                )
              : null}
          </div>
        </div>
      ) : null}

      {attending !== null ? (
        <>
          {config.askMessage ? (
            <div className="grp field">
              <label className="q" htmlFor={fid('message')}>
                {config.messageLabel || t(L, 'rsvp.message')}
              </label>
              <textarea
                id={fid('message')}
                maxLength={500}
                value={message}
                onChange={(ev) => setMessage(ev.target.value)}
              />
            </div>
          ) : null}
          <div className="grp">
            <button
              className="btn btn-primary"
              type="button"
              onClick={submit}
              disabled={status === 'sending'}
            >
              {status === 'sending' ? (
                t(L, 'rsvp.sending')
              ) : (
                <>
                  <CoreIcon name="send" size={18} />
                  {t(L, 'rsvp.submit')}
                </>
              )}
            </button>
            {formError ? (
              <p className="form-status" role="alert" data-testid="rsvp-form-error">
                {t(L, 'rsvp.error.changed')}
              </p>
            ) : null}
            <p
              className="form-status"
              role="status"
              aria-live="polite"
              style={{ display: status === 'error' ? 'block' : 'none' } as CSSProperties}
            >
              {status === 'error' ? t(L, 'rsvp.error.network') : ''}
            </p>
            <p className="privacy-note" style={{ ...NOTE_STYLE, marginTop: 14 }}>
              {config.notes.privacy}{' '}
              <a
                href="/privacy"
                target="_blank"
                rel="noopener"
                style={{ color: 'inherit', textDecoration: 'underline' }}
              >
                {config.notes.privacyLink}
              </a>
            </p>
            {showsAnswersNote(config) ? (
              <p
                className="privacy-note"
                data-testid="rsvp-answers-note"
                style={{ ...NOTE_STYLE, marginTop: 8 }}
              >
                {config.notes.answers}{' '}
                <a
                  href={PRIVACY_REQUEST_PATH}
                  target="_blank"
                  rel="noopener"
                  style={{ color: 'inherit', textDecoration: 'underline' }}
                >
                  {config.notes.answersLink}
                </a>
              </p>
            ) : null}
          </div>
          {/* honeypot: visually hidden, not display:none (§6.4) */}
          <input
            className="hp"
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            defaultValue=""
            ref={hpRef}
          />
        </>
      ) : null}
    </div>
  );
}
