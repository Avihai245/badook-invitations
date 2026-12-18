import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { RsvpSubmissionSchema } from '../contracts/schemas';
import {
  RSVP_UNCAPPED_MAX,
  type DietaryKey,
  type InvitationDocument,
  type RsvpConfig,
  type RsvpResult,
  type RsvpSubmission,
} from '../contracts/types';
import { t } from '../i18n/dictionary';
import { endOfDayUtc } from '../lib/dates';
import type { ReplySummary } from '../lib/notify-email';
import { toE164 } from '../lib/phone';
import type { PublishedInvitation } from './published';

/**
 * POST /api/invitations/rsvp (§4, §6, §9): everything except I/O, so it is unit-testable.
 * Order: size → JSON → schema → honeypot (fake success) → timing → invitation → rate limit →
 * deadline → rules of the invitation's RSVP section → sanitize → one-transaction write. The site's
 * sample invitations go through the same checks but store nothing (`demo: true` in the answer).
 */

export const MAX_BODY_BYTES = 20 * 1024;
export const MIN_FILL_MS = 3000;
export const RATE_LIMIT = { count: 10, windowSeconds: 60 };

export interface ResponseRow {
  attending: boolean;
  locale: string;
  primary_name: string;
  phone: string | null;
  email: string | null;
  adults_count: number;
  children_count: number;
  message: string | null;
  answers: Record<string, string | boolean>;
  ip_hash: string | null;
  /** the guest whose personal link this reply came through (submit_rsvp links it) */
  guest_id?: string | null;
  /** people beyond the guest's invitation they asked to bring (waits for the host's approval) */
  extra_requested?: number | null;
  /** the hosts don't limit the count (rsvp.allowMoreGuests): nobody beyond the invitation waits */
  uncapped?: boolean;
}

export interface AttendeeRow {
  kind: 'adult' | 'child';
  position: number;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  age: number | null;
  phone: string | null;
  email: string | null;
  dietary: DietaryKey[];
  dietary_notes: string | null;
}

export interface RsvpDeps {
  loadInvitation(slug: string): Promise<PublishedInvitation | null>;
  /** records the attempt; false once over the limit */
  rateHit(invitationId: string, ipHash: string): Promise<boolean>;
  submit(input: {
    invitationId: string;
    response: ResponseRow;
    attendees: AttendeeRow[];
    existingTokenHash: string | null;
    newTokenHash: string;
  }): Promise<{ id: string; replaced: boolean }>;
  now(): number;
  ipHashSalt: string;
  /**
   * a personal link's guest in this invitation, with the people they were invited with (null: not one
   * of its tokens)
   */
  guest?(invitationId: string, token: string): Promise<{ id: string; partySize: number | null } | null>;
  /** one of the site's sample invitations: replies are checked, never stored (INVITES_DEMO_RSVP) */
  isDemo?(invitationId: string): Promise<boolean>;
}

/** The answer; `demo`: a sample invitation's reply — the form thanks the guest, nothing was kept. */
export type RsvpReply = RsvpResult | (Extract<RsvpResult, { ok: true }> & { demo: true });

export interface RsvpOutcome {
  status: number;
  body: RsvpReply;
  /** a reply really saved (not the honeypot's fake success): what the host notification needs */
  saved?: { invitationId: string; doc: InvitationDocument; reply: ReplySummary };
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');

const fail = (
  status: number,
  code: 'closed' | 'invalid' | 'rate_limited' | 'not_found',
  fieldErrors?: Record<string, string>,
): RsvpOutcome => ({
  status,
  body:
    fieldErrors && Object.keys(fieldErrors).length ? { ok: false, code, fieldErrors } : { ok: false, code },
});

/** Render as text, never HTML (§9): drop tags and control characters, trim. */
export function sanitize(s: string): string {
  return s
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}
const clean = (s: string | null | undefined): string | null => {
  const v = s == null ? '' : sanitize(s);
  return v === '' ? null : v;
};
/** Stored in E.164 when it parses (Israeli numbers without +972 included) — hosts call and export them. */
const cleanPhone = (s: string | null | undefined): string | null => {
  const v = clean(s);
  return v === null ? null : toE164(v);
};

const PHONE_OK = (s: string) => /^\d{9,15}$/.test(s.replace(/\D/g, '')) && /^[\d\s()+.-]+$/.test(s);
const EMAIL_OK = (s: string) => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(s);
const ALLERGIES: DietaryKey[] = ['nut_allergy', 'other_allergy'];

/**
 * Rules of the invitation's RSVP section (§3, §6), with localized messages keyed like the form. A
 * personal link's guest (`partySize`) may confirm as many as they were invited with — whatever the
 * section's own maximum — and no more (the database counts no more: the rest is a request). When the
 * hosts don't limit it (`allowMoreGuests`), any link counts up to RSVP_UNCAPPED_MAX of each kind.
 */
export function validateAgainstConfig(
  sub: RsvpSubmission,
  config: RsvpConfig,
  partySize: number | null = null,
): Record<string, string> {
  const L = sub.locale;
  const e: Record<string, string> = {};
  const req = t(L, 'rsvp.error.required');
  const allowedDiet = new Set<DietaryKey>(config.dietary.options);
  const checkDiet = (path: string, dietary: DietaryKey[], notes: string | null) => {
    // an invitation that doesn't ask about dietary needs ignores them (toRows keeps none), as it does
    // an email: the guest has no chips to see or change
    if (!config.dietary.enabled) return;
    if (dietary.some((k) => !allowedDiet.has(k)) || (dietary.includes('none') && dietary.length > 1)) {
      e[`${path}.dietary`] = req;
    }
    if (dietary.some((k) => ALLERGIES.includes(k)) && !clean(notes)) e[`${path}.dietaryNotes`] = req;
  };

  if (sub.attending) {
    const uncapped = !!config.allowMoreGuests;
    const party = uncapped ? null : partySize;
    const maxAdults = uncapped ? RSVP_UNCAPPED_MAX : (party ?? config.maxAdults);
    const maxChildren = !config.askChildren
      ? 0
      : uncapped
        ? RSVP_UNCAPPED_MAX
        : (party ?? config.maxChildren);
    if (sub.adults.length < 1 || sub.adults.length > maxAdults) e.adults = req;
    if (sub.children.length > maxChildren) e.children = req;
    if (party !== null && sub.adults.length + sub.children.length > party) e.adults = req;
    // a request to bring more: only beyond a personal link's invitation (with no limit, all count)
    if (sub.extraRequested !== undefined && party === null) e.extraRequested = req;
    sub.adults.forEach((a, i) => {
      if (i === 0 || config.perAttendeeDetails) {
        if (config.nameFormat === 'full') {
          if (!clean(a.fullName)) e[`a${i}.fullName`] = req;
        } else {
          if (!clean(a.firstName)) e[`a${i}.firstName`] = req;
          if (!clean(a.lastName)) e[`a${i}.lastName`] = req;
        }
      }
      checkDiet(`a${i}`, a.dietary, a.dietaryNotes);
    });
    const p0 = sub.adults[0];
    const phone = clean(p0?.phone);
    // an invitation that doesn't ask for email ignores one
    const email = config.askEmail ? clean(p0?.email) : null;
    if (phone ? !PHONE_OK(phone) : config.requirePhone)
      e['a0.phone'] = phone ? t(L, 'rsvp.error.phone') : req;
    if (config.askEmail && (email ? !EMAIL_OK(email) : config.requireEmail))
      e['a0.email'] = email ? t(L, 'rsvp.error.email') : req;
    sub.children.forEach((c, i) => {
      if (config.perAttendeeDetails && !clean(c.fullName)) e[`c${i}.fullName`] = req;
      checkDiet(`c${i}`, c.dietary, c.dietaryNotes);
    });
    for (const q of config.customQuestions) {
      const v = sub.answers[q.id];
      const missing = v === undefined || v === '' || v === false;
      if (q.required && missing) e[`q.${q.id}`] = req;
      if (v === undefined) continue;
      const wrongType = q.type === 'boolean' ? typeof v !== 'boolean' : typeof v !== 'string';
      const unknownOption = q.type === 'select' && v !== '' && !q.options?.some((o) => o.value === v);
      if (wrongType || unknownOption) e[`q.${q.id}`] = req;
    }
  } else {
    const { fullName, phone, email } = sub.contact;
    if (!clean(fullName)) e['d.fullName'] = req;
    const p = clean(phone);
    const m = config.askEmail ? clean(email) : null;
    // a way to reach them: phone or email — just the phone when email isn't asked
    if (!p && !m) e['d.phone'] = config.askEmail ? t(L, 'rsvp.error.contact') : req;
    if (p && !PHONE_OK(p)) e['d.phone'] = t(L, 'rsvp.error.phone');
    if (m && !EMAIL_OK(m)) e['d.email'] = t(L, 'rsvp.error.email');
  }
  return e;
}

/** Sanitized rows for submit_rsvp. Unknown answer keys are dropped. */
export function toRows(
  sub: RsvpSubmission,
  config: RsvpConfig,
  ipHash: string | null,
): { response: ResponseRow; attendees: AttendeeRow[] } {
  const questionIds = new Set(config.customQuestions.map((q) => q.id));
  const answers = Object.fromEntries(
    Object.entries(sub.answers)
      .filter(([k]) => questionIds.has(k))
      .map(([k, v]) => [k, typeof v === 'string' ? sanitize(v) : v]),
  );
  const message = config.askMessage ? clean(sub.message) : null;
  if (!sub.attending) {
    return {
      response: {
        attending: false,
        locale: sub.locale,
        primary_name: sanitize(sub.contact.fullName),
        phone: cleanPhone(sub.contact.phone),
        email: config.askEmail ? clean(sub.contact.email) : null,
        adults_count: 0,
        children_count: 0,
        message,
        answers: {},
        ip_hash: ipHash,
      },
      attendees: [],
    };
  }
  const details = config.perAttendeeDetails;
  const full = config.nameFormat === 'full';
  // dietary needs the invitation doesn't ask about are not kept (validateAgainstConfig ignores them)
  const diet = config.dietary.enabled;
  const adults: AttendeeRow[] = sub.adults.map((a, i) => ({
    kind: 'adult',
    position: i,
    first_name: (i === 0 || details) && !full ? clean(a.firstName) : null,
    last_name: (i === 0 || details) && !full ? clean(a.lastName) : null,
    full_name: (i === 0 || details) && full ? clean(a.fullName) : null,
    age: null,
    phone: i === 0 ? cleanPhone(a.phone) : null,
    email: i === 0 && config.askEmail ? clean(a.email) : null,
    dietary: diet ? a.dietary : [],
    dietary_notes: diet ? clean(a.dietaryNotes) : null,
  }));
  const children: AttendeeRow[] = sub.children.map((c, i) => ({
    kind: 'child',
    position: i,
    first_name: null,
    last_name: null,
    full_name: details ? clean(c.fullName) : null,
    age: details ? c.age : null,
    phone: null,
    email: null,
    dietary: diet ? c.dietary : [],
    dietary_notes: diet ? clean(c.dietaryNotes) : null,
  }));
  const p0 = adults[0]!;
  return {
    response: {
      attending: true,
      locale: sub.locale,
      primary_name: p0.full_name ?? [p0.first_name, p0.last_name].filter(Boolean).join(' '),
      phone: p0.phone,
      email: p0.email,
      adults_count: adults.length,
      children_count: children.length,
      message,
      answers,
      ip_hash: ipHash,
      extra_requested: sub.extraRequested ?? null,
      // the hosts don't limit the count: submit_rsvp counts everyone, nobody waits as a request
      ...(config.allowMoreGuests ? { uncapped: true } : {}),
    },
    attendees: [...adults, ...children],
  };
}

export async function handleRsvp(raw: string, ip: string | null, deps: RsvpDeps): Promise<RsvpOutcome> {
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) return fail(413, 'invalid');
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return fail(400, 'invalid');
  }
  const parsed = RsvpSubmissionSchema.safeParse(json);
  if (!parsed.success) return fail(400, 'invalid');
  const sub = parsed.data as RsvpSubmission;

  // Honeypot filled → pretend it worked, store nothing (§12.6).
  if (sub.hp !== '')
    return { status: 200, body: { ok: true, responseId: randomUUID(), editToken: newToken() } };

  // Faster than a human (§4). A client clock ahead of ours gives a negative elapsed: nothing to judge.
  const elapsed = deps.now() - sub.renderedAt;
  if (elapsed >= 0 && elapsed < MIN_FILL_MS) return fail(400, 'invalid');

  const invitation = await deps.loadInvitation(sub.invitationSlug);
  const section = invitation?.doc.sections.find((s) => s.type === 'rsvp' && s.enabled);
  if (!invitation || !section || section.type !== 'rsvp') return fail(404, 'not_found');
  const { doc } = invitation;
  if (!doc.locales.includes(sub.locale)) return fail(400, 'invalid');

  // visitors try the samples with their real names and phones: nothing of it is kept (not even a hit)
  const demo = (await deps.isDemo?.(invitation.id)) ?? false;
  const ipHash = ip && deps.ipHashSalt ? sha256(`${deps.ipHashSalt}:${ip}`) : null;
  if (!demo && !(await deps.rateHit(invitation.id, ipHash ?? 'unknown'))) return fail(429, 'rate_limited');

  if (doc.event.rsvpDeadline && deps.now() > endOfDayUtc(doc.event.rsvpDeadline, doc.timezone).getTime()) {
    return fail(409, 'closed');
  }

  // a personal link: its guest, and the people they were invited with
  const guest = sub.guestToken && deps.guest ? await deps.guest(invitation.id, sub.guestToken) : null;
  const fieldErrors = validateAgainstConfig(sub, section.data, guest?.partySize ?? null);
  if (Object.keys(fieldErrors).length) return fail(400, 'invalid', fieldErrors);

  const token = newToken();
  if (demo)
    return { status: 200, body: { ok: true, responseId: randomUUID(), editToken: token, demo: true } };

  const { response, attendees } = toRows(sub, section.data, ipHash);
  if (guest) response.guest_id = guest.id;
  // A personal link finds its guest's reply by itself. The browser's edit token only serves replies
  // through the general link: on a shared browser it may be another guest's reply.
  const existingTokenHash = sub.editToken && !response.guest_id ? sha256(sub.editToken) : null;
  const saved = await deps.submit({
    invitationId: invitation.id,
    response,
    attendees,
    existingTokenHash,
    newTokenHash: sha256(token),
  });
  return {
    status: 200,
    body: {
      ok: true,
      responseId: saved.id,
      editToken: saved.replaced && existingTokenHash && sub.editToken ? sub.editToken : token,
    },
    saved: {
      invitationId: invitation.id,
      doc,
      reply: {
        name: response.primary_name,
        attending: response.attending,
        adults: response.adults_count,
        children: response.children_count,
        message: response.message,
        replaced: saved.replaced,
      },
    },
  };
}
