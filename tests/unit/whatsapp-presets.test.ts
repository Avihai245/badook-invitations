import { describe, expect, it } from 'vitest';
import { addDaysISO } from '@/features/invitations/lib/dates';
import {
  defaultStages,
  MIN_MARKETING_GAP_DAYS,
  onShabbat,
  PRESET_STAGES,
  PRESETS,
  QUIET_END,
  QUIET_START,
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
const TODAY: ISODate = '2026-12-20'; // a Sunday
const EVENT_HOURS = (date: ISODate, start: HHmm) => {
  const s = stageInstant({ date, time: start }, TZ);
  return { start: s, end: s + 5 * 3_600_000 };
};

function plan(preset: Preset, daysAway: number, start: HHmm) {
  const eventDate = addDaysISO(TODAY, daysAway);
  const { stages, notes } = defaultStages(preset, {
    today: TODAY,
    now: '10:00',
    eventDate,
    startTime: start,
    rsvpDeadline: null,
    album: false,
    shabbat: true,
  });
  const { start: eventStart, end: eventEnd } = EVENT_HOURS(eventDate, start);
  const issues = validateSchedule(preset, stages, {
    now: stageInstant({ date: TODAY, time: '10:00' }, TZ),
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

describe('every package’s suggested timeline', () => {
  const cases: [Preset, number, HHmm][] = [];
  for (const p of PRESETS)
    for (let d = 2; d <= 60; d++) for (const t of ['10:00', '19:30'] as HHmm[]) cases.push([p, d, t]);

  it.each(cases)('%s, event in %i days at %s', (preset, daysAway, start) => {
    const { stages, issues, eventStart, eventEnd } = plan(preset, daysAway, start);
    // the package's stages, each the right kind of message to the right guests
    expect(stages.map((s) => s.key)).toEqual([...PRESET_STAGES[preset]]);
    for (const s of stages) expect(stageAudiences(s.kind, s.message)).toContain(s.audience);
    // nothing that stops it from being turned on
    expect(issues.filter((i) => i.level === 'error')).toEqual([]);
    const on = stages.filter((s) => s.enabled);
    const at = (key: string) =>
      stageInstant(
        on.find((s) => s.key === key)!,
        TZ,
      );
    for (const s of on) {
      // never at night, never on Shabbat (so nothing is moved when it runs)
      expect(s.time >= QUIET_END && s.time < QUIET_START, `${s.key} ${s.date} ${s.time}`).toBe(true);
      expect(onShabbat(s.date, s.time), `${s.key} ${s.date} ${s.time} on Shabbat`).toBe(false);
    }
    // the invitation goes first; every marketing message 3 days after the one before
    const invite = at('invitation');
    const marketing = on
      .filter((s) => s.message === 'invitation' || s.message === 'reminder')
      .map((s) => stageInstant(s, TZ))
      .sort((a, b) => a - b);
    expect(marketing[0]).toBe(invite);
    for (let i = 1; i < marketing.length; i++)
      expect(marketing[i]! - marketing[i - 1]!).toBeGreaterThanOrEqual(
        (MIN_MARKETING_GAP_DAYS - 0.5) * 86_400_000,
      );
    // everything before the event goes before it; the thank-you after it ends
    for (const s of on)
      if (s.message === 'thanks' || s.message === 'album')
        expect(stageInstant(s, TZ)).toBeGreaterThanOrEqual(eventEnd);
      else expect(stageInstant(s, TZ)).toBeLessThan(eventStart);
    // the reminder before the event is there whenever the event is at least a day away
    if (PRESET_STAGES[preset].includes('event_reminder'))
      expect(on.some((s) => s.key === 'event_reminder')).toBe(true);
  });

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
