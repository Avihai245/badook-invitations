import { planRank, type PlanId } from '@/features/billing/plans';
import type { HHmm, ISODate } from '@/features/invitations/contracts/types';
import { addDaysISO, zonedTimeToUtc } from '@/features/invitations/lib/dates';
import type { MessageKind } from './catalog';

/**
 * Smart scheduling for an event's WhatsApp messages, as plain math (tests/unit/whatsapp-schedule.test.ts):
 * the four ready sequences, the dates each stage suggests from the event's own dates (squeezed, or
 * fewer follow-ups, when the event is close), what a host's sequence must respect before it is turned
 * on, and how many messages it may take. Isomorphic: the screen shows exactly what the server checks.
 * A stage is one approved template (catalog.ts) sent at a moment to an audience the system picks when
 * the moment comes — the RSVP answers as they are then.
 */

export const PRESETS = ['basic', 'advanced', 'smart', 'premium'] as const;
export type Preset = (typeof PRESETS)[number];
export const isPreset = (v: unknown): v is Preset => PRESETS.includes(v as Preset);
/** The sequence the screen recommends (and opens on). */
export const RECOMMENDED_PRESET: Preset = 'smart';

/** The lowest plan each sequence comes with (the admins have every plan). */
export const PRESET_MIN_PLAN: Record<Preset, PlanId> = {
  basic: 'free',
  advanced: 'free',
  smart: 'pro',
  premium: 'business',
};
export const presetAllowed = (preset: Preset, plan: PlanId, admin = false) =>
  admin || planRank(plan) >= planRank(PRESET_MIN_PLAN[preset]);

/**
 * Whether a stage of a sequence may still run on the host's plan: the whole sequence when the plan has
 * it; after a downgrade, the stages of the largest sequence the plan has (on the free plan: advanced's
 * invitation, two follow-ups and reminder keep going; the last call, the thank-you and the extra
 * messages stop).
 */
export function stageAllowed(preset: Preset, key: string, plan: PlanId, admin = false): boolean {
  if (presetAllowed(preset, plan, admin)) return true;
  const best = [...PRESETS].reverse().find((p) => presetAllowed(p, plan, admin));
  return !!best && PRESET_STAGES[best].includes(key);
}

export const STAGE_KINDS = ['invitation', 'followup', 'event_reminder', 'thanks', 'custom'] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

/**
 * Who a stage goes to, decided when it is sent: everyone; who the invitation hasn't reached yet; who
 * got it and hasn't answered; who said they're coming; who said they aren't; who arrived (checked in).
 */
export const AUDIENCES = ['not_received', 'unanswered', 'attending', 'declined', 'all', 'arrived'] as const;
/** (A send by hand also has 'no_answer': whoever hasn't answered, also a guest the invitation never reached.) */
export type Audience = (typeof AUDIENCES)[number];

/** The messages and audiences each kind of stage may use (the extra stages of Premium: any). */
export const STAGE_MESSAGES: Record<StageKind, readonly MessageKind[]> = {
  invitation: ['invitation'],
  followup: ['reminder'],
  event_reminder: ['event_reminder'],
  thanks: ['thanks', 'album'],
  custom: ['invitation', 'reminder', 'event_reminder', 'thanks', 'album'],
};
export const STAGE_AUDIENCES: Record<StageKind, readonly Audience[]> = {
  invitation: ['not_received'],
  followup: ['unanswered'],
  // a reminder of what the guest confirmed (Meta's Utility): only to who said they're coming
  event_reminder: ['attending'],
  thanks: ['attending', 'all', 'arrived'],
  custom: AUDIENCES,
};
/**
 * The audiences each message may go to — the same pairs the server checks (SQL
 * whatsapp_message_audience_ok): an RSVP reminder never to who already answered, the reminder before
 * the event only to who's coming, a thank-you never to who declined.
 */
export const MESSAGE_AUDIENCES: Record<MessageKind, readonly Audience[]> = {
  invitation: ['not_received'],
  reminder: ['unanswered'],
  event_reminder: ['attending'],
  event_update: ['all', 'attending', 'unanswered'],
  thanks: ['attending', 'all', 'arrived'],
  album: ['attending', 'all', 'arrived'],
};
/** The audiences a stage may choose: its kind's that suit its message. */
export const stageAudiences = (kind: StageKind, message: MessageKind): readonly Audience[] =>
  STAGE_AUDIENCES[kind].filter((a) => MESSAGE_AUDIENCES[message].includes(a));
/** The audience a message suits best (a custom stage changing its message moves to it). */
export const MESSAGE_AUDIENCE: Record<MessageKind, Audience> = {
  invitation: 'not_received',
  reminder: 'unanswered',
  event_reminder: 'attending',
  // sent from the screen only (never a stage): a change isn't scheduled ahead
  event_update: 'all',
  thanks: 'attending',
  album: 'attending',
};

/** Each sequence's stages, by key (a key names a stage within the event). */
export const PRESET_STAGES: Record<Preset, readonly string[]> = {
  basic: ['invitation', 'event_reminder'],
  advanced: ['invitation', 'followup1', 'followup2', 'event_reminder'],
  smart: ['invitation', 'followup1', 'followup2', 'followup3', 'event_reminder', 'thanks'],
  premium: [
    'invitation',
    'followup1',
    'followup2',
    'followup3',
    'event_reminder',
    'thanks',
    'custom1',
    'custom2',
  ],
};
export const kindOfKey = (key: string): StageKind =>
  key.startsWith('followup') ? 'followup' : key.startsWith('custom') ? 'custom' : (key as StageKind);

export type StageStatus = 'scheduled' | 'done' | 'failed' | 'missed' | 'canceled';

/** A stage as the screen edits it: its moment in the event's own time zone. */
export interface StageDraft {
  key: string;
  kind: StageKind;
  message: MessageKind;
  audience: Audience;
  /** the host's own name for an extra stage (null: the kind's name) */
  label: string | null;
  date: ISODate;
  time: HHmm;
  enabled: boolean;
  /** stored stages: where they stand (a new one is 'scheduled') */
  status?: StageStatus;
}

/** Why the suggested dates moved: the event is close. */
export type ScheduleNote =
  | { code: 'compressed' }
  | { code: 'tooClose'; disabled: number }
  | { code: 'inviteToday' }
  | { code: 'eveReminder' }
  | { code: 'eventPast' };

export interface ScheduleContext {
  /** today and now in the event's time zone */
  today: ISODate;
  now: HHmm;
  eventDate: ISODate;
  startTime: HHmm;
  rsvpDeadline: ISODate | null;
  /** the host's choice for the invitation's day (else: tomorrow) */
  inviteDate?: ISODate | null;
  /** the album can go with the thank-you (the plan has it and it's on) */
  album: boolean;
  /** keep the suggested times off Shabbat (an event in Israel) */
  shabbat?: boolean;
}

export const DEFAULT_TIME: HHmm = '11:00';
const FOLLOWUP_GAPS = [3, 7] as const;
/**
 * The fewest days between two marketing messages to the same guest (the invitation, the RSVP
 * follow-ups, the last call): Meta holds back marketing messages from a person who gets many
 * (131049), and guests tire of them.
 */
export const MIN_MARKETING_GAP_DAYS = 3;
/** The last follow-up's distance from the event (and from the RSVP deadline, one day). */
const LAST_FOLLOWUP_BEFORE_EVENT = 5;

/** Whole days from a to b (b − a). */
export function daysBetween(a: ISODate, b: ISODate): number {
  const t = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
  return Math.round((t(b) - t(a)) / 86_400_000);
}
const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b);
const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b);

/** The next half hour at least 30 minutes from `now` (a send today), never before 09:00. */
function soonTime(now: HHmm): HHmm | null {
  const [h, m] = now.split(':').map(Number) as [number, number];
  const t = Math.max(9 * 60, Math.ceil((h * 60 + m + 30) / 30) * 30);
  if (t > 21 * 60) return null;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * Spreads `n` follow-ups over the days after the invitation up to `last`: the usual gaps when they fit
 * in order, else evenly — and never closer than MIN_MARKETING_GAP_DAYS to the invitation or to each
 * other: what doesn't fit is off (the last ones), at the last day.
 */
export function followupDates(
  invite: ISODate,
  last: ISODate,
  n: number,
  idealLast: ISODate,
): { dates: ISODate[]; enabled: number; compressed: boolean } {
  if (n === 0) return { dates: [], enabled: 0, compressed: false };
  const gap = MIN_MARKETING_GAP_DAYS;
  // three days after the invitation, a week after it, and (a third) a few days before the event
  const ideal = [...FOLLOWUP_GAPS.map((g) => addDaysISO(invite, g)), idealLast].slice(0, n);
  const ordered = ideal.every((d, i) => daysBetween(i ? ideal[i - 1]! : invite, d) >= gap && d <= last);
  if (ordered) return { dates: ideal, enabled: n, compressed: false };
  const window = Math.max(0, daysBetween(invite, last));
  const fit = Math.min(n, Math.floor(window / gap));
  // floor keeps every step at least window / fit ≥ gap days; the last one lands on `last`
  const dates = Array.from({ length: n }, (_, i) =>
    i < fit ? addDaysISO(invite, Math.floor(((i + 1) * window) / fit)) : last,
  );
  return { dates, enabled: fit, compressed: true };
}

/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (d: ISODate) =>
  new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay();
/** Night: nothing automatic goes out from QUIET_START to QUIET_END (the event's local time). */
export const QUIET_START: HHmm = '22:00';
export const QUIET_END: HHmm = '08:00';

/** Friday from 16:00 to Saturday 20:00: many guests in Israel keep Shabbat. */
export const onShabbat = (date: ISODate, time: HHmm) => {
  const w = weekdayOf(date);
  return (w === 5 && time >= '16:00') || (w === 6 && time < '20:00');
};
/** A Saturday's date and time moved off Shabbat (Saturday evening, after it ends). */
const AFTER_SHABBAT: HHmm = '20:30';
/** A Friday afternoon's suggestion, before Shabbat begins. */
const BEFORE_SHABBAT: HHmm = '15:30';
/** The zones that keep Shabbat (Israel's, by any of its names). */
export const SHABBAT_ZONES: readonly string[] = ['Asia/Jerusalem', 'Israel', 'Asia/Tel_Aviv'];

/**
 * When a message due at `ms` actually goes: the server waits out the night (to 08:30) and, in Israel,
 * Shabbat (to Saturday 20:30) — SQL whatsapp_quiet_until, the same rule.
 */
export function quietUntil(ms: number, timeZone: string): number {
  let at = ms;
  for (let i = 0; i < 3; i++) {
    const { date, time, weekday } = zonedParts(at, timeZone);
    if (
      SHABBAT_ZONES.includes(timeZone) &&
      ((weekday === 5 && time >= '16:00') || (weekday === 6 && time < '20:00'))
    )
      at = zonedTimeToUtc(weekday === 5 ? addDaysISO(date, 1) : date, AFTER_SHABBAT, timeZone).getTime();
    else if (time >= QUIET_START) at = zonedTimeToUtc(addDaysISO(date, 1), '08:30', timeZone).getTime();
    else if (time < QUIET_END) at = zonedTimeToUtc(date, '08:30', timeZone).getTime();
    else return at;
  }
  return at;
}
/**
 * The fewest hours between two marketing stages (the screen and a moved event keep it). The server skips
 * a guest only under 56 hours (whatsapp_notice_claim): the four between are for a stage's messages that
 * go out over a while.
 */
export const SERVER_SPACING_HOURS = 60;

/** How long before the event starts its reminder goes, when the event's morning is already behind. */
const REMINDER_HOURS_BEFORE = 3;
/** `hours` before a time of day, on the half hour (null: that is the day before). */
function hoursBefore(time: HHmm, hours: number): HHmm | null {
  const [h, m] = time.split(':').map(Number) as [number, number];
  const t = Math.floor((h * 60 + m - hours * 60) / 30) * 30;
  if (t < 0) return null;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

/**
 * A sequence's stages with dates suggested from the event, and why they moved (notes). The invitation
 * goes tomorrow morning; when the event is close and sending it today, soon, lets more of the sequence
 * go out with its days between messages kept, it goes today (the note 'inviteToday').
 */
export function defaultStages(
  preset: Preset,
  ctx: ScheduleContext,
): { stages: StageDraft[]; notes: ScheduleNote[] } {
  const usual = suggest(preset, ctx, false);
  if (ctx.inviteDate || ctx.eventDate <= ctx.today) return usual;
  if (usual.stages.find((s) => s.kind === 'invitation')?.date === ctx.today) return usual;
  const soon = soonTime(ctx.now);
  if (!soon || (ctx.shabbat && onShabbat(ctx.today, soon))) return usual;
  const today = suggest(preset, ctx, true);
  const on = (r: { stages: StageDraft[] }) => r.stages.filter((s) => s.enabled).length;
  // days away from the event every day of notice counts; farther, today only for one more message
  const veryClose = daysBetween(ctx.today, ctx.eventDate) <= MIN_MARKETING_GAP_DAYS;
  if (on(today) < on(usual) || (on(today) === on(usual) && !veryClose)) return usual;
  if (today.stages.find((s) => s.kind === 'invitation')?.date !== ctx.today) return usual;
  return { stages: today.stages, notes: [{ code: 'inviteToday' }, ...today.notes] };
}

function suggest(
  preset: Preset,
  ctx: ScheduleContext,
  inviteToday: boolean,
): { stages: StageDraft[]; notes: ScheduleNote[] } {
  const notes: ScheduleNote[] = [];
  const keys = PRESET_STAGES[preset];
  const eventPast = ctx.eventDate < ctx.today;
  if (eventPast) notes.push({ code: 'eventPast' });
  const tomorrow = addDaysISO(ctx.today, 1);
  // the invitation: the host's day, else tomorrow — today when tomorrow is the event's day
  let invite = inviteToday
    ? ctx.today
    : ctx.inviteDate && ctx.inviteDate >= ctx.today
      ? ctx.inviteDate
      : tomorrow;
  // tomorrow is Saturday: Sunday, when the event is later than that
  if (
    ctx.shabbat &&
    !ctx.inviteDate &&
    !inviteToday &&
    weekdayOf(invite) === 6 &&
    addDaysISO(invite, 1) < ctx.eventDate
  )
    invite = addDaysISO(invite, 1);
  if (invite >= ctx.eventDate) invite = ctx.today;
  const inviteTime = invite === ctx.today ? (soonTime(ctx.now) ?? DEFAULT_TIME) : DEFAULT_TIME;
  // follow-ups end the day before the event, or the day before the RSVP deadline
  const dayBefore = addDaysISO(ctx.eventDate, -1);
  const last = ctx.rsvpDeadline
    ? minDate(dayBefore, maxDate(addDaysISO(ctx.rsvpDeadline, -1), invite))
    : dayBefore;
  const idealLast = minDate(addDaysISO(ctx.eventDate, -LAST_FOLLOWUP_BEFORE_EVENT), last);
  const followupKeys = keys.filter((k) => k.startsWith('followup'));
  const f = followupDates(invite, last, followupKeys.length, idealLast);
  // a follow-up on a Saturday: the Sunday after, or the Friday before, when the gaps allow it
  if (ctx.shabbat)
    for (let i = 0; i < f.enabled; i++) {
      const d = f.dates[i]!;
      if (weekdayOf(d) !== 6) continue;
      const prev = i ? f.dates[i - 1]! : invite;
      const next = i + 1 < f.enabled ? f.dates[i + 1]! : null;
      const fits = (c: ISODate) =>
        c <= last &&
        daysBetween(prev, c) >= MIN_MARKETING_GAP_DAYS &&
        (!next || daysBetween(c, next) >= MIN_MARKETING_GAP_DAYS);
      const sunday = addDaysISO(d, 1);
      const friday = addDaysISO(d, -1);
      if (fits(sunday)) f.dates[i] = sunday;
      else if (fits(friday)) f.dates[i] = friday;
    }
  const lastFollowup = f.enabled ? f.dates[f.enabled - 1]! : invite;
  // (an event already behind says so itself: nothing about follow-ups that didn't fit)
  if (eventPast) void 0;
  else if (f.enabled < followupKeys.length)
    notes.push({ code: 'tooClose', disabled: followupKeys.length - f.enabled });
  else if (f.compressed) notes.push({ code: 'compressed' });
  // the reminder: the event's morning — or the evening before, for an event that starts before noon
  const morningEvent = ctx.startTime < '12:00';
  if (morningEvent && keys.includes('event_reminder')) notes.push({ code: 'eveReminder' });

  /** A suggested moment moved off Shabbat (when asked): Saturday to its evening, Friday's afternoon earlier. */
  const offShabbat = (date: ISODate, time: HHmm): { date: ISODate; time: HHmm } => {
    if (!ctx.shabbat || !onShabbat(date, time)) return { date, time };
    return weekdayOf(date) === 6 ? { date, time: AFTER_SHABBAT } : { date, time: '12:00' };
  };

  // the moment a suggestion is for must still be ahead: today's passed ones move to soon, or are off
  const ahead = (date: ISODate, time: HHmm) => date > ctx.today || (date === ctx.today && time > ctx.now);

  const stages = keys.map((key): StageDraft => {
    const kind = kindOfKey(key);
    const base = { key, kind, label: null, enabled: true };
    switch (kind) {
      case 'invitation':
        return {
          ...base,
          message: 'invitation',
          audience: 'not_received',
          ...offShabbat(invite, inviteTime),
        };
      case 'followup': {
        const i = followupKeys.indexOf(key);
        return {
          ...base,
          message: 'reminder',
          audience: 'unanswered',
          ...offShabbat(f.dates[i]!, DEFAULT_TIME),
          enabled: i < f.enabled,
        };
      }
      case 'event_reminder': {
        let at = offShabbat(morningEvent ? dayBefore : ctx.eventDate, morningEvent ? '19:00' : '10:00');
        // an event on Saturday: its reminder before Shabbat begins, on Friday
        if (ctx.shabbat && !morningEvent && weekdayOf(ctx.eventDate) === 6)
          at = { date: dayBefore, time: '12:00' };
        return { ...base, message: 'event_reminder', audience: 'attending', ...at };
      }
      case 'thanks': {
        // the day after; a Saturday thank-you waits for Sunday
        const day = addDaysISO(ctx.eventDate, 1);
        const date = ctx.shabbat && weekdayOf(day) === 6 ? addDaysISO(day, 1) : day;
        return {
          ...base,
          message: ctx.album ? 'album' : 'thanks',
          audience: 'attending',
          date,
          time: '12:00',
        };
      }
      case 'custom':
        // two extra touches before the event: an early reminder to who's coming, a last call to who hasn't answered
        if (key === 'custom1')
          return {
            ...base,
            message: 'event_reminder',
            audience: 'attending',
            ...offShabbat(maxDate(addDaysISO(ctx.eventDate, -3), addDaysISO(invite, 1)), '19:00'),
            enabled: daysBetween(invite, ctx.eventDate) > 3,
          };
        {
          // the last call: a marketing message too — MIN_MARKETING_GAP_DAYS after the last follow-up
          const date = maxDate(
            addDaysISO(ctx.eventDate, -2),
            addDaysISO(lastFollowup, MIN_MARKETING_GAP_DAYS),
          );
          return {
            ...base,
            message: 'reminder',
            audience: 'unanswered',
            ...offShabbat(date, '10:00'),
            enabled: date < ctx.eventDate && date <= last,
          };
        }
    }
  });
  // a moment already behind (the event is close, it's late in the day): soon today, else tomorrow
  // morning (Saturday: its evening) — before the event when it's for before it; else off
  const soon = soonTime(ctx.now);
  const candidates = [
    ...(soon ? [{ date: ctx.today, time: soon }] : []),
    offShabbat(tomorrow, '09:00'),
  ].filter((c) => !(ctx.shabbat && onShabbat(c.date, c.time)));
  for (const s of stages) {
    if (!s.enabled || ahead(s.date, s.time)) continue;
    const before = s.kind !== 'thanks';
    const fit = candidates.find(
      (c) => !before || c.date < ctx.eventDate || (c.date === ctx.eventDate && c.time < ctx.startTime),
    );
    if (fit) {
      s.date = fit.date;
      s.time = fit.time;
      // the event is today: its reminder a few hours before it starts, not minutes after the invitation
      if (s.kind === 'event_reminder' && s.date === ctx.eventDate) {
        const late = [
          hoursBefore(ctx.startTime, REMINDER_HOURS_BEFORE),
          // a Friday evening's event: before Shabbat begins
          ctx.shabbat && weekdayOf(s.date) === 5 ? BEFORE_SHABBAT : null,
        ].find((t) => t && t > s.time && t < QUIET_START && !(ctx.shabbat && onShabbat(s.date, t)));
        if (late) s.time = late;
      }
    } else s.enabled = false;
  }
  // two marketing messages too close once moved: the later one is off
  const sent = stages
    .filter((s) => s.enabled && (s.message === 'invitation' || s.message === 'reminder'))
    .sort((a, b) => (`${a.date} ${a.time}` < `${b.date} ${b.time}` ? -1 : 1));
  for (let i = 1, prev = sent[0]; i < sent.length; i++) {
    const s = sent[i]!;
    if (prev && daysBetween(prev.date, s.date) < MIN_MARKETING_GAP_DAYS && s.kind !== 'invitation')
      s.enabled = false;
    else prev = s;
  }
  // an event already behind: only what comes after it is left
  if (eventPast) for (const s of stages) if (s.kind !== 'thanks') s.enabled = false;
  return { stages, notes };
}

/**
 * What a sequence comes to for this event, today: how many of its messages go out, and which have no
 * room before the event (the days kept between messages aren't given up to fit them all in).
 */
export interface PresetFit {
  preset: Preset;
  /** the sequence's messages */
  total: number;
  /** those that go out for this event */
  sending: number;
  /** the stages left off, by key */
  dropped: string[];
  stages: StageDraft[];
  notes: ScheduleNote[];
  /**
   * The fewest days ahead the event must be for the whole sequence to go out, as of today (null: it
   * all goes; -1: no such distance within two months)
   */
  fullFromDays: number | null;
  /** a smaller sequence that sends as many messages for this event (this one adds nothing now) */
  sameAs: Preset | null;
}

/** Days ahead looked at for a sequence that fits whole. */
const FULL_FIT_HORIZON = 60;

/** The fewest days ahead an event must be, counted from today, for every stage of a sequence to go out. */
export function fullSequenceDays(preset: Preset, ctx: ScheduleContext): number {
  // the RSVP deadline keeps its distance from the event
  const deadlineBefore = ctx.rsvpDeadline ? daysBetween(ctx.rsvpDeadline, ctx.eventDate) : null;
  for (let d = Math.max(0, daysBetween(ctx.today, ctx.eventDate)); d <= FULL_FIT_HORIZON; d++) {
    const eventDate = addDaysISO(ctx.today, d);
    const { stages } = defaultStages(preset, {
      ...ctx,
      eventDate,
      rsvpDeadline: deadlineBefore === null ? null : addDaysISO(eventDate, -deadlineBefore),
    });
    if (stages.every((s) => s.enabled)) return d;
  }
  return -1;
}

/** Every sequence as it comes out for this event (the screen's choice of a sequence reads this). */
export function presetFits(ctx: ScheduleContext): Record<Preset, PresetFit> {
  const out = {} as Record<Preset, PresetFit>;
  for (const preset of PRESETS) {
    const { stages, notes } = defaultStages(preset, ctx);
    const dropped = stages.filter((s) => !s.enabled).map((s) => s.key);
    const sending = stages.length - dropped.length;
    const smaller = PRESETS.slice(0, PRESETS.indexOf(preset)).find((p) => out[p].sending >= sending);
    out[preset] = {
      preset,
      total: stages.length,
      sending,
      dropped,
      stages,
      notes,
      fullFromDays: dropped.length && ctx.eventDate >= ctx.today ? fullSequenceDays(preset, ctx) : null,
      sameAs: sending > 0 && smaller ? smaller : null,
    };
  }
  return out;
}

/**
 * The sequence to recommend for this event: the usual one (Smart) — or, when the event is so close that
 * a smaller sequence sends just as many messages, that smaller one.
 */
export function recommendedPreset(fits: Record<Preset, PresetFit>): Preset {
  const usual = fits[RECOMMENDED_PRESET];
  return usual.sameAs ?? RECOMMENDED_PRESET;
}

/** The UTC moment of a stage's date and time in the event's time zone. */
export const stageInstant = (s: Pick<StageDraft, 'date' | 'time'>, timeZone: string): number =>
  zonedTimeToUtc(s.date, s.time, timeZone).getTime();

/** A UTC moment as a date, a time and a weekday (0 = Sunday) in a time zone. */
export function zonedParts(ms: number, timeZone: string): { date: ISODate; time: HHmm; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday ?? 'Sun');
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}`,
    weekday,
  };
}

export type IssueCode =
  | 'plan'
  | 'none'
  | 'past'
  | 'template'
  | 'album'
  | 'albumFallback'
  | 'afterEvent'
  | 'reminderAfterStart'
  | 'thanksBeforeEnd'
  | 'beforeInvitation'
  | 'audience'
  | 'message'
  | 'notPublished'
  | 'notConfigured'
  | 'night'
  | 'shabbat'
  | 'spacing'
  | 'tooClose'
  | 'noCheckins';

export interface Issue {
  level: 'error' | 'warning';
  code: IssueCode;
  /** the stage it is about (none: the whole sequence) */
  key?: string;
}

export interface ValidateContext {
  now: number;
  timeZone: string;
  /** the event's start and end (UTC ms) */
  eventStart: number;
  eventEnd: number;
  approved: readonly MessageKind[];
  /** the album can be sent (the plan has it and it's on) */
  album: boolean;
  plan: PlanId;
  admin: boolean;
  published: boolean;
  configured: boolean;
  /** the event has check-ins (the "arrived" audience means something) */
  checkins: boolean;
}

/** A stage that will still run: on, and not run yet. */
export const pendingStage = (s: Pick<StageDraft, 'enabled' | 'status'>) =>
  s.enabled && (!s.status || s.status === 'scheduled');

/** What keeps a sequence from being turned on (errors) and what the host should look at (warnings). */
export function validateSchedule(
  preset: Preset,
  stages: readonly StageDraft[],
  ctx: ValidateContext,
): Issue[] {
  const issues: Issue[] = [];
  if (!ctx.configured) issues.push({ level: 'error', code: 'notConfigured' });
  if (!ctx.published) issues.push({ level: 'error', code: 'notPublished' });
  const live = stages.filter(pendingStage);
  // after a downgrade the stages the plan still has keep going: only the others stop the sequence
  if (!presetAllowed(preset, ctx.plan, ctx.admin)) {
    const off = live.filter((s) => !stageAllowed(preset, s.key, ctx.plan, ctx.admin));
    if (off.length) issues.push({ level: 'error', code: 'plan' });
  }
  if (!live.length) issues.push({ level: 'error', code: 'none' });
  const invitation = live.find((s) => s.kind === 'invitation');
  const inviteAt = invitation ? stageInstant(invitation, ctx.timeZone) : null;
  for (const s of live) {
    const at = stageInstant(s, ctx.timeZone);
    // when it actually goes (night and Shabbat wait)
    const goes = Number.isFinite(at) ? quietUntil(at, ctx.timeZone) : at;
    const add = (level: Issue['level'], code: IssueCode) => issues.push({ level, code, key: s.key });
    if (!STAGE_MESSAGES[s.kind].includes(s.message)) add('error', 'message');
    // the message to the guests it suits (the server refuses any other pair too)
    if (!stageAudiences(s.kind, s.message).includes(s.audience)) add('error', 'audience');
    if (!Number.isFinite(at) || at < ctx.now + 60_000) add('error', 'past');
    if (s.message === 'album' && !ctx.album)
      add(
        ctx.approved.includes('thanks') ? 'warning' : 'error',
        ctx.approved.includes('thanks') ? 'albumFallback' : 'album',
      );
    else if (!ctx.approved.includes(s.message)) add('error', 'template');
    if ((s.kind === 'invitation' || s.kind === 'followup') && goes >= ctx.eventStart)
      add('error', 'afterEvent');
    if (s.kind === 'event_reminder' && goes >= ctx.eventStart) add('error', 'reminderAfterStart');
    if (
      s.kind === 'custom' &&
      ['invitation', 'reminder', 'event_reminder'].includes(s.message) &&
      goes >= ctx.eventStart
    )
      add('error', 'afterEvent');
    if (s.kind === 'thanks' && at < ctx.eventEnd) add('error', 'thanksBeforeEnd');
    if (s.kind === 'followup' && inviteAt !== null && at <= inviteAt) add('error', 'beforeInvitation');
    if (s.audience === 'arrived' && !ctx.checkins) add('warning', 'noCheckins');
    if (Number.isFinite(at)) {
      // the server never sends at night (22:00–08:00) or on Shabbat in Israel: such a stage waits for
      // the morning / Saturday night (SQL whatsapp_quiet_until) — said here so it's no surprise
      const { date, time } = zonedParts(at, ctx.timeZone);
      if (time < QUIET_END || time >= QUIET_START) add('warning', 'night');
      else if (SHABBAT_ZONES.includes(ctx.timeZone) && onShabbat(date, time)) add('warning', 'shabbat');
    }
  }
  // two marketing messages to the same guests (the invitation and those who haven't answered: one guest
  // may get both), the ones that ran included, at the times they actually go: under 60 hours apart the
  // server doesn't send the later one to who got the earlier (an error)
  const marketing = stages
    .filter(
      (s) =>
        (pendingStage(s) || s.status === 'done') && (s.message === 'invitation' || s.message === 'reminder'),
    )
    .map((s) => {
      const at = stageInstant(s, ctx.timeZone);
      return {
        key: s.key,
        pending: pendingStage(s),
        at: s.status === 'done' ? at : quietUntil(at, ctx.timeZone),
      };
    })
    .filter((s) => Number.isFinite(s.at))
    .sort((a, b) => a.at - b.at);
  for (let i = 1; i < marketing.length; i++) {
    const m = marketing[i]!;
    if (!m.pending) continue;
    const gap = m.at - marketing[i - 1]!.at;
    if (gap < SERVER_SPACING_HOURS * 3_600_000) issues.push({ level: 'error', code: 'tooClose', key: m.key });
  }
  return issues;
}

/** A guest as the estimate sees them. */
export interface EstimateGuest {
  /** the system's number can reach them (a mobile, not opted out) */
  reachable: boolean;
  /** the invitation reached them (sent, delivered, read or opened) */
  received: boolean;
  answer: 'yes' | 'no' | null;
  arrived?: boolean;
}

/**
 * How many messages a stage may take: `now` — its audience today; `upTo` — the most it could be
 * when it runs (a guest who hasn't answered may still say yes; the invitation stage reaches who it
 * reaches before the follow-ups). A stage that ran counts nothing.
 */
export function estimateStage(
  s: Pick<StageDraft, 'audience' | 'enabled' | 'status'>,
  guests: readonly EstimateGuest[],
  invitationFirst: boolean,
): { now: number; upTo: number } {
  if (!pendingStage(s)) return { now: 0, upTo: 0 };
  const r = guests.filter((g) => g.reachable);
  const count = (f: (g: EstimateGuest) => boolean) => r.filter(f).length;
  const open = (g: EstimateGuest) => g.answer === null;
  switch (s.audience) {
    case 'all':
      return { now: r.length, upTo: r.length };
    case 'not_received': {
      const n = count((g) => !g.received && open(g));
      return { now: n, upTo: n };
    }
    case 'unanswered':
      // with the sequence's invitation on, a follow-up also brings it to who hasn't got it: those count
      return {
        now: count((g) => g.received && open(g)),
        upTo: count((g) => open(g) && (g.received || invitationFirst)),
      };
    case 'attending':
    case 'declined': {
      const answer = s.audience === 'attending' ? 'yes' : 'no';
      return { now: count((g) => g.answer === answer), upTo: count((g) => g.answer === answer || open(g)) };
    }
    case 'arrived':
      return { now: count((g) => !!g.arrived), upTo: count((g) => g.answer === 'yes' || !!g.arrived) };
  }
}
