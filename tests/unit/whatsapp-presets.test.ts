import { describe, expect, it } from 'vitest';
import { addDaysISO } from '@/features/invitations/lib/dates';
import {
  defaultStages,
  onShabbat,
  PRESET_STAGES,
  PRESETS,
  quietUntil,
  SERVER_SPACING_HOURS,
  stageAllowed,
  stageAudiences,
  stageInstant,
  validateSchedule,
  type Preset,
} from '@/features/whatsapp/schedule';
import type { HHmm, ISODate } from '@/features/invitations/contracts/types';

// Every package (basic, advanced, smart, premium), for events 2 to 60 days away, on every weekday, in
// the morning and the evening: the suggested timeline is one the server will run as planned — every
// stage valid, the invitation first, the follow-ups 3 days apart, nothing at night or on Shabbat, the
// reminder before the event and only to who's coming, the thank-you after it.

const TZ = 'Asia/Jerusalem';
const SUNDAY: ISODate = '2026-12-20';
const TODAY: ISODate = SUNDAY;
const EVENT_HOURS = (date: ISODate, start: HHmm) => {
  const s = stageInstant({ date, time: start }, TZ);
  return { start: s, end: s + 5 * 3_600_000 };
};

function plan(
  preset: Preset,
  daysAway: number,
  start: HHmm,
  today: ISODate = TODAY,
  now: HHmm = '10:00',
  rsvpDeadline: ISODate | null = null,
) {
  const eventDate = addDaysISO(today, daysAway);
  const { stages, notes } = defaultStages(preset, {
    today,
    now,
    eventDate,
    startTime: start,
    rsvpDeadline,
    album: false,
    shabbat: true,
  });
  const { start: eventStart, end: eventEnd } = EVENT_HOURS(eventDate, start);
  const issues = validateSchedule(preset, stages, {
    now: stageInstant({ date: today, time: now }, TZ),
    timeZone: TZ,
    eventStart,
    eventEnd,
    approved: ['invitation', 'reminder', 'event_reminder', 'event_update', 'thanks', 'album'],
    album: false,
    plan: 'business',
    admin: false,
    published: true,
    configured: true,
    checkins: false,
  });
  return { stages, notes, issues, eventStart, eventEnd, eventDate };
}

/** Everything a suggested timeline must be, wherever and whenever it is made. */
function check(r: ReturnType<typeof plan>, preset: Preset, label: string) {
  const { stages, issues, eventStart, eventEnd } = r;
  expect(
    stages.map((s) => s.key),
    label,
  ).toEqual([...PRESET_STAGES[preset]]);
  for (const s of stages) expect(stageAudiences(s.kind, s.message), label).toContain(s.audience);
  const on = stages.filter((s) => s.enabled);
  // nothing that stops it from being turned on (when anything is left to send)
  const errors = issues.filter((i) => i.level === 'error').map((i) => `${i.code}:${i.key ?? ''}`);
  expect(errors, label).toEqual(on.length ? [] : ['none:']);
  for (const s of on) {
    // never at night, never on Shabbat: nothing is moved when it runs
    const at = stageInstant(s, TZ);
    expect(quietUntil(at, TZ), `${label} ${s.key} ${s.date} ${s.time}`).toBe(at);
    expect(onShabbat(s.date, s.time), `${label} ${s.key} on Shabbat`).toBe(false);
    if (s.message === 'thanks' || s.message === 'album') expect(at, label).toBeGreaterThanOrEqual(eventEnd);
    else expect(at, `${label} ${s.key} before the event`).toBeLessThan(eventStart);
  }
  // the invitation goes first; the marketing messages 60 hours or more apart (the server's rule)
  const marketing = on
    .filter((s) => s.message === 'invitation' || s.message === 'reminder')
    .sort((a, b) => stageInstant(a, TZ) - stageInstant(b, TZ));
  if (marketing.length) expect(marketing[0]!.kind, label).toBe('invitation');
  for (let i = 1; i < marketing.length; i++)
    expect(
      stageInstant(marketing[i]!, TZ) - stageInstant(marketing[i - 1]!, TZ),
      label,
    ).toBeGreaterThanOrEqual(SERVER_SPACING_HOURS * 3_600_000);
}

describe('every package’s suggested timeline', () => {
  const cases: [Preset, number, HHmm][] = [];
  for (const p of PRESETS)
    for (let d = 2; d <= 60; d++) for (const t of ['10:00', '19:30'] as HHmm[]) cases.push([p, d, t]);

  it.each(cases)('%s, event in %i days at %s', (preset, daysAway, start) => {
    check(plan(preset, daysAway, start), preset, `${preset} ${daysAway} ${start}`);
    // the reminder before the event is there whenever the event is at least a day away
    if (PRESET_STAGES[preset].includes('event_reminder'))
      expect(plan(preset, daysAway, start).stages.find((s) => s.key === 'event_reminder')!.enabled).toBe(
        true,
      );
  });

  const days: [Preset, number][] = [];
  for (const p of PRESETS) for (let w = 0; w < 7; w++) days.push([p, w]);
  it.each(days)(
    '%s from weekday %i, morning to night, events 1 to 14 days away, with or without a deadline',
    (p, w) => {
      const today = addDaysISO(SUNDAY, w);
      let n = 0;
      for (const now of ['08:00', '15:45', '20:40', '23:50'] as HHmm[])
        for (let d = 1; d <= 14; d++)
          for (const start of ['08:00', '13:00', '19:30', '21:00'] as HHmm[])
            for (const deadline of [null, addDaysISO(today, Math.max(0, d - 2))]) {
              check(
                plan(p, d, start, today, now, deadline),
                p,
                `${p} today=${today} ${now} +${d}d ${start} dl=${deadline}`,
              );
              n++;
            }
      expect(n).toBe(4 * 14 * 4 * 2);
    },
    120_000,
  );

  it('each package has what it says: basic 2, advanced 4, smart 6, premium 8 stages', () => {
    expect(PRESETS.map((p) => PRESET_STAGES[p].length)).toEqual([2, 4, 6, 8]);
    const { stages } = plan('premium', 30, '19:30');
    expect(stages.map((s) => `${s.key}:${s.message}:${s.audience}`)).toEqual([
      'invitation:invitation:not_received',
      'followup1:reminder:unanswered',
      'followup2:reminder:unanswered',
      'followup3:reminder:unanswered',
      'event_reminder:event_reminder:attending',
      'thanks:thanks:attending',
      'custom1:event_reminder:attending',
      'custom2:reminder:unanswered',
    ]);
  });

  it('an event tomorrow evening, opened late at night: the invitation goes tomorrow morning', () => {
    const { stages } = plan('basic', 1, '19:30', TODAY, '22:30');
    expect(stages.find((s) => s.key === 'invitation')).toMatchObject({
      enabled: true,
      date: addDaysISO(TODAY, 1),
      time: '09:00',
    });
  });

  it('a close event drops the follow-ups that don’t fit, and says so', () => {
    const { stages, notes } = plan('smart', 5, '19:30');
    expect(stages.filter((s) => s.kind === 'followup' && s.enabled).length).toBeLessThan(3);
    expect(notes.some((n) => n.code === 'tooClose')).toBe(true);
  });
});

describe('a package after a downgrade', () => {
  it('keeps the stages the plan still has', () => {
    expect(stageAllowed('premium', 'invitation', 'free')).toBe(true);
    expect(stageAllowed('premium', 'event_reminder', 'free')).toBe(true);
    expect(stageAllowed('premium', 'followup2', 'free')).toBe(true); // advanced is free
    expect(stageAllowed('premium', 'followup3', 'free')).toBe(false);
    expect(stageAllowed('premium', 'custom1', 'pro')).toBe(false);
    expect(stageAllowed('premium', 'custom1', 'business')).toBe(true);
    expect(stageAllowed('smart', 'thanks', 'free', true)).toBe(true); // admins: everything
  });
});
