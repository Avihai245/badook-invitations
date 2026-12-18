import { describe, expect, it } from 'vitest';
import { addDaysISO } from '@/features/invitations/lib/dates';
import { MESSAGE_KINDS, MESSAGE_TEXT, renderMessage, type EventValues } from '@/features/whatsapp/catalog';
import { LOCALES } from '@/features/invitations/contracts/types';
import {
  defaultStages,
  estimateStage,
  followupDates,
  fullSequenceDays,
  presetAllowed,
  presetFits,
  PRESET_STAGES,
  PRESETS,
  recommendedPreset,
  stageInstant,
  STAGE_MESSAGES,
  validateSchedule,
  zonedParts,
  type EstimateGuest,
  type ScheduleContext,
  type StageDraft,
  type ValidateContext,
} from '@/features/whatsapp/schedule';

// Smart scheduling as plain math (features/whatsapp/schedule.ts) and the messages as guests see them
// (features/whatsapp/catalog.ts).

const ctx = (over: Partial<ScheduleContext> = {}): ScheduleContext => ({
  today: '2026-10-10',
  now: '10:00',
  eventDate: '2026-11-18',
  startTime: '19:30',
  rsvpDeadline: null,
  album: false,
  ...over,
});
const dates = (stages: StageDraft[]) => Object.fromEntries(stages.map((s) => [s.key, `${s.date} ${s.time}`]));

describe('the presets', () => {
  it('have 2, 4, 6 and 8 stages', () => {
    expect(PRESET_STAGES.basic).toHaveLength(2);
    expect(PRESET_STAGES.advanced).toHaveLength(4);
    expect(PRESET_STAGES.smart).toHaveLength(6);
    expect(PRESET_STAGES.premium).toHaveLength(8);
  });

  it('come with the plans: Smart from Pro, Premium from Business; admins have all', () => {
    expect(presetAllowed('basic', 'free')).toBe(true);
    expect(presetAllowed('advanced', 'free')).toBe(true);
    expect(presetAllowed('smart', 'free')).toBe(false);
    expect(presetAllowed('smart', 'pro')).toBe(true);
    expect(presetAllowed('premium', 'pro')).toBe(false);
    expect(presetAllowed('premium', 'business')).toBe(true);
    expect(presetAllowed('premium', 'free', true)).toBe(true);
  });
});

describe('the suggested dates', () => {
  it('Smart: tomorrow, +3, +7, five days before, the event’s morning, the day after', () => {
    const { stages, notes } = defaultStages('smart', ctx());
    expect(notes).toEqual([]);
    expect(dates(stages)).toEqual({
      invitation: '2026-10-11 11:00',
      followup1: '2026-10-14 11:00',
      followup2: '2026-10-18 11:00',
      followup3: '2026-11-13 11:00',
      event_reminder: '2026-11-18 10:00',
      thanks: '2026-11-19 12:00',
    });
    expect(stages.every((s) => s.enabled)).toBe(true);
    expect(stages.find((s) => s.key === 'followup1')).toMatchObject({
      message: 'reminder',
      audience: 'unanswered',
    });
    expect(stages.find((s) => s.key === 'event_reminder')).toMatchObject({ audience: 'attending' });
    expect(stages.find((s) => s.key === 'thanks')).toMatchObject({ message: 'thanks' });
  });

  it('the thank-you carries the album when there is one', () => {
    const { stages } = defaultStages('smart', ctx({ album: true }));
    expect(stages.find((s) => s.key === 'thanks')!.message).toBe('album');
  });

  it('squeezes the follow-ups when the event is close, never closer than 3 days apart', () => {
    // late in the evening nothing goes today: the invitation tomorrow
    const { stages, notes } = defaultStages('smart', ctx({ eventDate: '2026-10-20', now: '21:30' }));
    // invitation on the 11th, follow-ups until the 19th: room for two
    expect(notes).toEqual([{ code: 'tooClose', disabled: 1 }]);
    const on = stages.filter((s) => s.kind === 'followup' && s.enabled).map((s) => s.date);
    expect(on).toEqual(['2026-10-15', '2026-10-19']);
  });

  it('sends the invitation today when that lets one more message go out', () => {
    // ten days away: from tomorrow two follow-ups fit, from today all three
    const { stages, notes } = defaultStages('smart', ctx({ eventDate: '2026-10-20' }));
    expect(notes).toEqual([{ code: 'inviteToday' }, { code: 'compressed' }]);
    expect(stages.find((s) => s.key === 'invitation')).toMatchObject({ date: '2026-10-10', time: '10:30' });
    const on = stages.filter((s) => s.kind === 'followup' && s.enabled).map((s) => s.date);
    expect(on).toEqual(['2026-10-13', '2026-10-16', '2026-10-19']);
    // four days away: no follow-up from tomorrow, one from today
    const four = defaultStages('advanced', ctx({ eventDate: '2026-10-14' }));
    expect(four.notes).toEqual([{ code: 'inviteToday' }, { code: 'tooClose', disabled: 1 }]);
    expect(four.stages.filter((s) => s.enabled).map((s) => `${s.key} ${s.date}`)).toEqual([
      'invitation 2026-10-10',
      'followup1 2026-10-13',
      'event_reminder 2026-10-14',
    ]);
  });

  it('keeps the invitation for tomorrow when today gains nothing, the host chose a day, or it is Shabbat', () => {
    // five days away: one follow-up either way
    const five = defaultStages('advanced', ctx({ eventDate: '2026-10-15' }));
    expect(five.notes).toEqual([{ code: 'tooClose', disabled: 1 }]);
    expect(five.stages[0]).toMatchObject({ date: '2026-10-11', time: '11:00' });
    // far away: as always
    expect(defaultStages('smart', ctx()).stages[0]).toMatchObject({ date: '2026-10-11' });
    // the host's own day stays
    const own = defaultStages('smart', ctx({ eventDate: '2026-10-20', inviteDate: '2026-10-12' }));
    expect(own.stages[0]).toMatchObject({ date: '2026-10-12' });
    expect(own.notes).not.toContainEqual({ code: 'inviteToday' });
    // the 10th of October 2026 is a Saturday: in Israel nothing is suggested for Saturday morning
    const shabbat = defaultStages('smart', ctx({ eventDate: '2026-10-20', shabbat: true }));
    expect(shabbat.stages[0]!.date).not.toBe('2026-10-10');
    expect(shabbat.notes).not.toContainEqual({ code: 'inviteToday' });
  });

  it('days away from the event the invitation goes today: every day of notice counts', () => {
    for (const eventDate of ['2026-10-11', '2026-10-12', '2026-10-13']) {
      const { stages, notes } = defaultStages('basic', ctx({ eventDate }));
      expect(stages[0], eventDate).toMatchObject({ date: '2026-10-10', time: '10:30', enabled: true });
      // tomorrow's event had it today already (no note: nothing moved)
      expect(notes, eventDate).toEqual(eventDate === '2026-10-11' ? [] : [{ code: 'inviteToday' }]);
    }
  });

  it('an event today is reminded three hours before it starts, not right after the invitation', () => {
    const { stages } = defaultStages('basic', ctx({ eventDate: '2026-10-10', now: '11:32' }));
    expect(dates(stages)).toEqual({ invitation: '2026-10-10 12:30', event_reminder: '2026-10-10 16:30' });
    // an event that starts sooner than that: as soon as possible
    const soon = defaultStages('basic', ctx({ eventDate: '2026-10-10', now: '11:32', startTime: '14:00' }));
    expect(dates(soon.stages)).toEqual({
      invitation: '2026-10-10 12:30',
      event_reminder: '2026-10-10 12:30',
    });
  });

  it('turns follow-ups off when there is no room for them', () => {
    const { stages, notes } = defaultStages('smart', ctx({ eventDate: '2026-10-13' }));
    // invitation tomorrow (11th): no follow-up can be 3 days after it and before the event
    expect(notes).toContainEqual({ code: 'tooClose', disabled: 3 });
    expect(stages.filter((s) => s.kind === 'followup' && s.enabled)).toHaveLength(0);
  });

  it('keeps the last call 3 days after the last follow-up, or leaves it off', () => {
    const far = defaultStages('premium', ctx());
    const call = far.stages.find((s) => s.key === 'custom2')!;
    expect(call).toMatchObject({ date: '2026-11-16', time: '10:00', enabled: true, message: 'reminder' });
    const near = defaultStages('premium', ctx({ eventDate: '2026-10-20' }));
    expect(near.stages.find((s) => s.key === 'custom2')!.enabled).toBe(false);
  });

  it('keeps Shabbat in Israel: a Saturday follow-up moves, a Saturday event is reminded on Friday', () => {
    // the 17th of October 2026 is a Saturday: invitation on the 14th (Wednesday), follow-up at +3
    const { stages } = defaultStages(
      'smart',
      ctx({ today: '2026-10-13', eventDate: '2026-11-21', shabbat: true }),
    );
    const f1 = stages.find((s) => s.key === 'followup1')!;
    expect(f1.date).toBe('2026-10-18');
    // the 21st of November is a Saturday
    expect(stages.find((s) => s.key === 'event_reminder')).toMatchObject({
      date: '2026-11-20',
      time: '12:00',
    });
    expect(stages.find((s) => s.key === 'thanks')!.date).toBe('2026-11-22');
    // without it, as suggested
    const plain = defaultStages('smart', ctx({ today: '2026-10-13', eventDate: '2026-11-21' }));
    expect(plain.stages.find((s) => s.key === 'followup1')!.date).toBe('2026-10-17');
  });

  it('sends the invitation today when the event is tomorrow, soon after now', () => {
    const { stages } = defaultStages('basic', ctx({ eventDate: '2026-10-11', now: '10:10' }));
    expect(stages[0]).toMatchObject({ date: '2026-10-10', time: '11:00' });
  });

  it('respects the RSVP deadline', () => {
    const { stages } = defaultStages('smart', ctx({ rsvpDeadline: '2026-11-01' }));
    const f3 = stages.find((s) => s.key === 'followup3')!;
    expect(f3.date <= '2026-10-31').toBe(true);
  });

  it('reminds the evening before an event that starts in the morning', () => {
    const { stages, notes } = defaultStages('basic', ctx({ startTime: '10:30' }));
    expect(notes).toContainEqual({ code: 'eveReminder' });
    expect(stages[1]).toMatchObject({ date: '2026-11-17', time: '19:00' });
  });

  it('after the event only the thank-you is left', () => {
    const { stages, notes } = defaultStages('smart', ctx({ eventDate: '2026-10-01' }));
    expect(notes).toContainEqual({ code: 'eventPast' });
    expect(stages.filter((s) => s.enabled).map((s) => s.key)).toEqual(['thanks']);
  });

  it('spreads evenly, 3 days apart at least', () => {
    expect(followupDates('2026-10-11', '2026-10-17', 3, '2026-10-12')).toEqual({
      dates: ['2026-10-14', '2026-10-17', '2026-10-17'],
      enabled: 2,
      compressed: true,
    });
    expect(followupDates('2026-10-11', '2026-10-25', 3, '2026-10-24')).toEqual({
      dates: ['2026-10-14', '2026-10-18', '2026-10-24'],
      enabled: 3,
      compressed: false,
    });
  });
});

describe('a sequence for this event (the choice of a sequence)', () => {
  it('far from the event every sequence goes out whole', () => {
    const fits = presetFits(ctx());
    for (const p of PRESETS) {
      expect(fits[p], p).toMatchObject({
        total: PRESET_STAGES[p].length,
        sending: PRESET_STAGES[p].length,
        dropped: [],
        fullFromDays: null,
        sameAs: null,
      });
    }
    expect(recommendedPreset(fits)).toBe('smart');
  });

  it('three days before: the invitation, the reminder and the thank-you, whatever the sequence', () => {
    const fits = presetFits(ctx({ eventDate: '2026-10-13' }));
    expect(Object.fromEntries(PRESETS.map((p) => [p, `${fits[p].sending}/${fits[p].total}`]))).toEqual({
      basic: '2/2',
      advanced: '2/4',
      smart: '3/6',
      premium: '3/8',
    });
    expect(fits.advanced.dropped).toEqual(['followup1', 'followup2']);
    expect(fits.smart.stages.filter((s) => s.enabled).map((s) => s.key)).toEqual([
      'invitation',
      'event_reminder',
      'thanks',
    ]);
    // a bigger sequence that sends nothing more says which smaller one does the same
    expect(fits.basic.sameAs).toBeNull();
    expect(fits.advanced.sameAs).toBe('basic');
    expect(fits.smart.sameAs).toBeNull();
    expect(fits.premium.sameAs).toBe('smart');
    // Smart still adds the thank-you: recommended as always
    expect(recommendedPreset(fits)).toBe('smart');
  });

  it('a week before: two follow-ups, so Advanced is whole and Smart misses its last call', () => {
    const fits = presetFits(ctx({ eventDate: '2026-10-17' }));
    expect(fits.advanced).toMatchObject({ sending: 4, dropped: [], fullFromDays: null });
    expect(fits.smart).toMatchObject({ sending: 5, dropped: ['followup3'] });
    expect(fits.premium.sending).toBe(6);
  });

  it('says from how many days ahead the whole sequence fits', () => {
    const fits = presetFits(ctx({ eventDate: '2026-10-13' }));
    expect(fits.basic.fullFromDays).toBeNull();
    expect(fits.advanced.fullFromDays).toBe(7);
    expect(fits.smart.fullFromDays).toBe(10);
    expect(fits.premium.fullFromDays).toBeGreaterThan(10);
    // and that is true: at that distance nothing is left off, a day closer something is
    for (const p of ['advanced', 'smart', 'premium'] as const) {
      const d = fits[p].fullFromDays!;
      const at = (days: number) =>
        defaultStages(p, ctx({ eventDate: addDaysISO('2026-10-10', days) })).stages.every((s) => s.enabled);
      expect(at(d), `${p} at ${d}`).toBe(true);
      expect(at(d - 1), `${p} at ${d - 1}`).toBe(false);
    }
    expect(fullSequenceDays('basic', ctx())).toBe(39);
  });

  it('the RSVP deadline keeps its distance when counting the days a whole sequence needs', () => {
    // answers close a week before the event: the follow-ups must end before that
    const fits = presetFits(ctx({ eventDate: '2026-10-22', rsvpDeadline: '2026-10-15' }));
    expect(fits.smart.dropped.length).toBeGreaterThan(0);
    expect(fits.smart.fullFromDays).toBeGreaterThanOrEqual(17);
  });

  it('after the event only the sequences with a thank-you have anything to send', () => {
    const fits = presetFits(ctx({ eventDate: '2026-10-01' }));
    expect(PRESETS.map((p) => fits[p].sending)).toEqual([0, 0, 1, 1]);
    expect(fits.basic.sameAs).toBeNull();
    expect(fits.premium.sameAs).toBe('smart');
    expect(fits.smart.fullFromDays).toBeNull();
    expect(recommendedPreset(fits)).toBe('smart');
  });

  it('every sequence for a close event can be turned on as suggested', () => {
    for (let d = 0; d <= 16; d++)
      for (const now of ['08:10', '11:32', '15:55', '20:40', '21:40'] as const)
        for (const p of PRESETS) {
          const eventDate = addDaysISO('2026-10-12', d);
          const c = ctx({ today: '2026-10-12', now, eventDate, shabbat: true });
          const { stages } = defaultStages(p, c);
          const start = stageInstant({ date: eventDate, time: c.startTime }, 'Asia/Jerusalem');
          const errors = validateSchedule(p, stages, {
            now: stageInstant({ date: c.today, time: now }, 'Asia/Jerusalem'),
            timeZone: 'Asia/Jerusalem',
            eventStart: start,
            eventEnd: start + 5 * 3_600_000,
            approved: ['invitation', 'reminder', 'event_reminder', 'thanks', 'album'],
            album: false,
            plan: 'business',
            admin: false,
            published: true,
            configured: true,
            checkins: false,
          }).filter((i) => i.level === 'error' && i.code !== 'none');
          expect(errors, `${p} ${d} days away at ${now}`).toEqual([]);
        }
  });
});

describe('time zones', () => {
  it('a stage’s moment is its date and time in the event’s zone', () => {
    const at = stageInstant({ date: '2026-11-18', time: '10:00' }, 'Asia/Jerusalem');
    expect(new Date(at).toISOString()).toBe('2026-11-18T08:00:00.000Z');
    expect(zonedParts(at, 'Asia/Jerusalem')).toEqual({ date: '2026-11-18', time: '10:00', weekday: 3 });
    // summer time
    expect(
      new Date(stageInstant({ date: '2026-07-01', time: '10:00' }, 'Asia/Jerusalem')).toISOString(),
    ).toBe('2026-07-01T07:00:00.000Z');
  });
});

describe('validation', () => {
  const now = Date.parse('2026-10-10T07:00:00Z');
  const v = (over: Partial<ValidateContext> = {}): ValidateContext => ({
    now,
    timeZone: 'Asia/Jerusalem',
    eventStart: Date.parse('2026-11-18T17:30:00Z'),
    eventEnd: Date.parse('2026-11-18T22:00:00Z'),
    approved: ['invitation', 'reminder', 'event_reminder', 'thanks', 'album'],
    album: false,
    plan: 'pro',
    admin: false,
    published: true,
    configured: true,
    checkins: false,
    ...over,
  });

  it('the suggested Smart sequence is fine', () => {
    const { stages } = defaultStages('smart', ctx());
    expect(validateSchedule('smart', stages, v()).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('every suggested sequence keeps 3 days between marketing messages', () => {
    for (const preset of ['basic', 'advanced', 'smart', 'premium'] as const)
      for (const eventDate of ['2026-10-20', '2026-10-30', '2026-11-18'])
        expect(
          validateSchedule(
            preset,
            defaultStages(preset, ctx({ eventDate })).stages,
            v({ plan: 'business' }),
          ).filter((i) => i.code === 'spacing'),
          `${preset} ${eventDate}`,
        ).toEqual([]);
  });

  it('refuses two marketing messages under 60 hours apart (as they go), the one that ran included', () => {
    const { stages } = defaultStages('smart', ctx());
    const inv = stages.find((s) => s.key === 'invitation')!;
    const at = (days: number, time = inv.time) => ({ date: addDaysISO(inv.date, days), time });
    const codes = (x: StageDraft[], over = {}) => validateSchedule('smart', x, v(over)).map((i) => i.code);
    // 2 days and 22 hours: the server sends it
    expect(codes(stages.map((s) => (s.key === 'followup1' ? { ...s, ...at(3, '09:00') } : s)))).not.toContain(
      'tooClose',
    );
    // at 07:00 it waits for 08:30: still fine; at 23:00 two days later it goes at 08:30 — 69.5 hours
    expect(codes(stages.map((s) => (s.key === 'followup1' ? { ...s, ...at(2, '23:00') } : s)))).not.toContain(
      'tooClose',
    );
    // 2 days: the server would skip who got the invitation (an error)
    const close = stages.map((s) => (s.key === 'followup1' ? { ...s, ...at(2) } : s));
    expect(validateSchedule('smart', close, v())).toContainEqual({
      level: 'error',
      code: 'tooClose',
      key: 'followup1',
    });
    // the stage that ran counts too
    const ran = close.map((s) => (s.key === 'invitation' ? { ...s, status: 'done' as const } : s));
    expect(
      validateSchedule('smart', ran, v({ now: stageInstant(inv, 'Asia/Jerusalem') + 3_600_000 })),
    ).toContainEqual({
      level: 'error',
      code: 'tooClose',
      key: 'followup1',
    });
  });

  it('the reminder before the event goes only to who said they’re coming', () => {
    const { stages } = defaultStages('premium', ctx());
    const all = stages.map((s) => (s.key === 'custom1' ? { ...s, audience: 'all' as const } : s));
    expect(validateSchedule('premium', all, v({ plan: 'business' }))).toContainEqual({
      level: 'error',
      code: 'audience',
      key: 'custom1',
    });
  });

  it('refuses what can’t be sent', () => {
    const { stages } = defaultStages('smart', ctx());
    const codes = (issues: ReturnType<typeof validateSchedule>) =>
      issues.map((i) => `${i.key ?? '*'}:${i.code}`);
    expect(codes(validateSchedule('smart', stages, v({ plan: 'free' })))).toContain('*:plan');
    expect(codes(validateSchedule('smart', stages, v({ approved: ['invitation'] })))).toEqual(
      expect.arrayContaining(['followup1:template', 'event_reminder:template', 'thanks:template']),
    );
    const moved = stages.map((s) =>
      s.key === 'followup1'
        ? { ...s, date: '2026-10-11', time: '09:00' }
        : s.key === 'event_reminder'
          ? { ...s, time: '20:00' }
          : s.key === 'thanks'
            ? { ...s, date: '2026-11-18', time: '21:00' }
            : s.key === 'invitation'
              ? { ...s, date: '2026-10-09' }
              : s,
    );
    expect(codes(validateSchedule('smart', moved, v()))).toEqual(
      expect.arrayContaining([
        'invitation:past',
        'event_reminder:reminderAfterStart',
        'thanks:thanksBeforeEnd',
      ]),
    );
    expect(
      codes(
        validateSchedule(
          'smart',
          moved.map((s) => ({ ...s, enabled: false })),
          v(),
        ),
      ),
    ).toContain('*:none');
    expect(codes(validateSchedule('smart', stages, v({ published: false, configured: false })))).toEqual(
      expect.arrayContaining(['*:notPublished', '*:notConfigured']),
    );
  });

  it('a follow-up can’t come before the invitation', () => {
    const { stages } = defaultStages('advanced', ctx());
    const early = stages.map((s) =>
      s.key === 'followup1' ? { ...s, date: '2026-10-11', time: '10:00' } : s,
    );
    expect(validateSchedule('advanced', early, v())).toContainEqual({
      level: 'error',
      code: 'beforeInvitation',
      key: 'followup1',
    });
  });

  it('the album falls back to the thank-you, or blocks without one', () => {
    const { stages } = defaultStages('smart', ctx({ album: true }));
    expect(validateSchedule('smart', stages, v())).toContainEqual({
      level: 'warning',
      code: 'albumFallback',
      key: 'thanks',
    });
    expect(
      validateSchedule(
        'smart',
        stages,
        v({ approved: ['invitation', 'reminder', 'event_reminder', 'album'] }),
      ),
    ).toContainEqual({ level: 'error', code: 'album', key: 'thanks' });
  });

  it('warns about the night and Shabbat; stages that ran are left alone', () => {
    const base = defaultStages('basic', ctx()).stages;
    // 2026-10-17 is a Saturday
    const night = base.map((s) => (s.key === 'invitation' ? { ...s, time: '23:00' } : s));
    expect(validateSchedule('basic', night, v())).toContainEqual({
      level: 'warning',
      code: 'night',
      key: 'invitation',
    });
    const shabbat = base.map((s) =>
      s.key === 'invitation' ? { ...s, date: '2026-10-17', time: '12:00' } : s,
    );
    expect(validateSchedule('basic', shabbat, v())).toContainEqual({
      level: 'warning',
      code: 'shabbat',
      key: 'invitation',
    });
    const ran = base.map((s) =>
      s.key === 'invitation' ? { ...s, date: '2026-10-01', status: 'done' as const } : s,
    );
    expect(validateSchedule('basic', ran, v()).filter((i) => i.key === 'invitation')).toEqual([]);
  });

  it('refuses a message or an audience a stage can’t have', () => {
    const base = defaultStages('basic', ctx()).stages;
    const wrong = base.map((s) =>
      s.key === 'invitation' ? { ...s, message: 'thanks' as const, audience: 'attending' as const } : s,
    );
    expect(validateSchedule('basic', wrong, v()).map((i) => i.code)).toEqual(
      expect.arrayContaining(['message', 'audience']),
    );
  });
});

describe('the estimate', () => {
  const g = (over: Partial<EstimateGuest>): EstimateGuest => ({
    reachable: true,
    received: false,
    answer: null,
    ...over,
  });
  const guests = [
    g({}),
    g({ received: true }),
    g({ received: true, answer: 'yes' }),
    g({ received: true, answer: 'no' }),
    g({ reachable: false }),
  ];
  const stage = (audience: StageDraft['audience']) => ({
    audience,
    enabled: true,
    status: 'scheduled' as const,
  });

  it('counts the reachable audience now, and the most it may become', () => {
    expect(estimateStage(stage('not_received'), guests, true)).toEqual({ now: 1, upTo: 1 });
    expect(estimateStage(stage('unanswered'), guests, true)).toEqual({ now: 1, upTo: 2 });
    expect(estimateStage(stage('unanswered'), guests, false)).toEqual({ now: 1, upTo: 1 });
    expect(estimateStage(stage('attending'), guests, true)).toEqual({ now: 1, upTo: 3 });
    expect(estimateStage(stage('all'), guests, true)).toEqual({ now: 4, upTo: 4 });
  });

  it('a stage that’s off or ran counts nothing', () => {
    expect(estimateStage({ audience: 'all', enabled: false }, guests, true)).toEqual({ now: 0, upTo: 0 });
    expect(estimateStage({ audience: 'all', enabled: true, status: 'done' }, guests, true)).toEqual({
      now: 0,
      upTo: 0,
    });
  });
});

describe('the messages', () => {
  const values: EventValues = {
    hosts: 'דנה & איתי',
    event: 'לחתונה',
    date: 'יום רביעי, 18 בנובמבר 2026',
    when: 'יום רביעי, 18 בנובמבר · 19:30 · גן האירועים',
    phrase: 'בחתונה שלנו',
  };

  it('every template has every language, with all its values used and no leftover placeholder', () => {
    for (const kind of MESSAGE_KINDS)
      for (const l of LOCALES) {
        const t = MESSAGE_TEXT[kind][l];
        expect(t.body.length).toBeGreaterThan(10);
        const rendered = renderMessage(kind, l, 'דניאל', values, true).body;
        expect(rendered).not.toMatch(/\{\{\d\}\}/);
        expect(rendered).toContain('דניאל');
      }
  });

  it('fills the follow-up, the reminder and the thank-you like guests will see them', () => {
    const followup = renderMessage('reminder', 'he', 'דניאל', values, true);
    expect(followup.body).toContain('עוד לא קיבלנו את תשובתכם לגבי ההגעה לחתונה של דנה & איתי');
    expect(followup.replies).toEqual(['כן, אגיע!', 'לצערי לא אוכל', 'עוד לא יודע/ת']);
    // the reminder before the event: a reminder of what the guest confirmed (Meta's Utility)
    const reminder = renderMessage('event_reminder', 'he', 'דניאל', values, true);
    expect(reminder.body).toContain('תזכורת: אישרתם הגעה לחתונה של דנה & איתי.');
    expect(reminder.body).toContain('מועד ומקום: יום רביעי, 18 בנובמבר · 19:30 · גן האירועים');
    expect(reminder.replies).toBeUndefined();
    expect(reminder.button).toBe('ניווט לאירוע');
    expect(reminder.link).toBe('way');
    const thanks = renderMessage('thanks', 'he', 'דניאל', values, true);
    expect(thanks.body).toContain('תודה שחגגתם איתנו בחתונה שלנו!');
    expect(thanks.button).toBeNull();
    expect(renderMessage('album', 'he', 'דניאל', values, true).link).toBe('album');
  });

  it('fills the update with the new details and leads to the guest’s own invitation', () => {
    const update = renderMessage('event_update', 'he', 'דניאל', values, true);
    expect(update.body).toContain('חל שינוי בפרטי ההזמנה לחתונה של דנה & איתי.');
    expect(update.body).toContain('📅 יום רביעי, 18 בנובמבר · 19:30 · גן האירועים');
    expect(update.button).toBe('לפרטים המעודכנים');
    expect(update.link).toBe('invitation');
    // never a stage: a change isn't scheduled ahead
    expect(Object.values(STAGE_MESSAGES).some((m) => m.includes('event_update'))).toBe(false);
  });

  it('no template starts or ends with a value (Meta refuses that)', () => {
    for (const kind of MESSAGE_KINDS)
      for (const l of LOCALES) {
        const body = MESSAGE_TEXT[kind][l].body.trim();
        expect(body).not.toMatch(/^\{\{\d\}\}/);
        expect(body).not.toMatch(/\{\{\d\}\}$/);
      }
  });

  it('no template puts two values side by side (Meta refuses that)', () => {
    for (const kind of MESSAGE_KINDS)
      for (const l of LOCALES) expect(MESSAGE_TEXT[kind][l].body).not.toMatch(/\}\}\s*\{\{/);
  });
});
