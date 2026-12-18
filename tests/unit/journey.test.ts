import { describe, expect, it } from 'vitest';
import { journey, type HomeFacts } from '@/features/invitations/app/home/journey';
import type { ToolKey } from '@/features/invitations/lib/tools';

const ID = '11111111-1111-4111-8111-111111111111';
const base: HomeFacts = {
  daysLeft: 40,
  status: 'draft',
  unpublishedChanges: false,
  guests: 0,
  sent: 0,
  notAnswered: 0,
  unmatched: 0,
  responses: 0,
  planning: null,
  seating: null,
  eventDay: true,
  gallery: true,
};
const tools = (...t: ToolKey[]) => new Set<ToolKey>(t);
const run = (f: Partial<HomeFacts>, t = tools('invite')) => journey(ID, { ...base, ...f }, t);
const keys = (f: Partial<HomeFacts>, t?: Set<ToolKey>) => run(f, t).steps.map((s) => s.key);
const current = (f: Partial<HomeFacts>, t?: Set<ToolKey>) => {
  const c = run(f, t).current;
  return c ? `${c.key}:${c.variant}` : null;
};

describe('journey — the event’s path by the tools the host chose', () => {
  it('a digital invitation only: four steps, nothing about planning, seating or the day', () => {
    expect(keys({})).toEqual(['invitation', 'guests', 'send', 'rsvp']);
    expect(current({})).toBe('invitation:publish');
  });

  it('only planning: one step, the plan', () => {
    expect(keys({}, tools('plan'))).toEqual(['plan']);
    expect(current({}, tools('plan'))).toBe('plan:setup');
    expect(current({ planning: { planned: true, totalBudget: null, week: 0, open: 3 } }, tools('plan'))).toBe(
      'plan:budget',
    );
  });

  it('every tool: the plan first when the event is far, the invitation first when it is near', () => {
    const all = tools('invite', 'plan', 'seating', 'day');
    expect(keys({ daysLeft: 120 }, all)).toEqual([
      'plan',
      'invitation',
      'guests',
      'send',
      'rsvp',
      'seating',
      'day',
    ]);
    expect(keys({ daysLeft: 20 }, all)).toEqual([
      'invitation',
      'guests',
      'send',
      'rsvp',
      'plan',
      'seating',
      'day',
    ]);
    expect(current({ daysLeft: 120 }, all)).toBe('plan:setup');
  });

  it('walks the invitation: publish → guests → send → replies', () => {
    expect(current({ status: 'published' })).toBe('guests:add');
    expect(current({ status: 'published', guests: 40, sent: 10, notAnswered: 40 })).toBe('send:send');
    expect(run({ status: 'published', guests: 40, sent: 10 }).current?.n).toBe(30);
    expect(current({ status: 'published', guests: 40, sent: 40, notAnswered: 12, responses: 28 })).toBe(
      'rsvp:remind',
    );
    const all = run({ status: 'published', guests: 40, sent: 40, notAnswered: 0, responses: 40 });
    expect(all.current).toBeNull();
    expect(all.done).toBe(all.total);
  });

  it('guests can be added before publishing; sending waits for it', () => {
    const j = run({ guests: 20 });
    expect(j.current?.key).toBe('invitation');
    expect(j.steps.find((s) => s.key === 'guests')?.state).toBe('done');
    expect(j.steps.find((s) => s.key === 'send')?.state).toBe('waiting');
  });

  it('no list, only a general link: sharing it is the way, and its replies finish it', () => {
    expect(current({ status: 'published' })).toBe('guests:add');
    expect(run({ status: 'published' }).steps.find((s) => s.key === 'guests')?.alt?.key).toBe('shareLink');
    const viaLink = run({ status: 'published', responses: 12 });
    expect(viaLink.steps.find((s) => s.key === 'guests')?.variant).toBe('link');
    expect(viaLink.steps.find((s) => s.key === 'send')?.state).toBe('done');
  });

  // council m20-d0: a general-link reply belongs to no guest — with no list there is nobody to match it
  // to, and the guests screen (where matching happens) shows only "build your list": no dead-end step
  it('general-link replies with no list are followed, not "waiting to be matched"', () => {
    const viaLink = run({ status: 'published', responses: 1, unmatched: 1 });
    expect(viaLink.current).toBeNull();
    expect(viaLink.steps.find((s) => s.key === 'rsvp')).toMatchObject({
      variant: 'follow',
      state: 'waiting',
    });
    // with a list, the same reply waits to be matched (the guests screen's banner)
    expect(current({ status: 'published', guests: 5, sent: 5, responses: 1, unmatched: 1 })).toBe(
      'rsvp:match',
    );
  });

  it('changes the guests don’t see yet come first', () => {
    expect(current({ status: 'published', unpublishedChanges: true, guests: 5, sent: 1 })).toBe(
      'invitation:changes',
    );
  });

  it('planning shows this week, never "thirty open tasks"', () => {
    const plan = tools('plan');
    expect(current({ planning: { planned: true, totalBudget: 1, week: 3, open: 33 } }, plan)).toBe(
      'plan:tasks',
    );
    const calm = run({ planning: { planned: true, totalBudget: 1, week: 0, open: 33 } }, plan);
    expect(calm.current).toBeNull();
    expect(calm.steps[0]).toMatchObject({ variant: 'onTrack', state: 'waiting' });
  });

  it('a finished plan is done and opens its tasks (the bare plan page leads back home)', () => {
    const done = run({ planning: { planned: true, totalBudget: 1, week: 0, open: 0 } }, tools('plan'));
    expect(done.steps[0]).toMatchObject({
      key: 'plan',
      variant: 'done',
      state: 'done',
      href: `/app/invitations/${ID}/plan/tasks`,
    });
  });

  it('seating alone: the host seats their own list; with the invitation it waits for replies', () => {
    expect(current({}, tools('seating'))).toBe('seating:start');
    const both = run(
      { status: 'published', guests: 10, sent: 10, notAnswered: 10 },
      tools('invite', 'seating'),
    );
    expect(both.steps.find((s) => s.key === 'seating')?.state).toBe('waiting');
    expect(current({ seating: { tables: 5, unseated: 4 } }, tools('seating'))).toBe('seating:open');
  });

  it('the event day: waiting until two weeks before, the one step on the day, the film after', () => {
    const day = tools('invite', 'day');
    expect(run({ daysLeft: 40 }, day).steps.at(-1)).toMatchObject({ key: 'day', state: 'waiting' });
    expect(current({ daysLeft: 0, status: 'draft' }, day)).toBe('day:today');
    const after = run(
      { daysLeft: -3, status: 'published', guests: 5, sent: 5, responses: 5, film: true },
      day,
    );
    expect(after.current?.variant).toBe('after');
    expect(after.current?.href).toBe(`/app/invitations/${ID}/gallery/film`);
    expect(run({ daysLeft: -3 }, day).steps.map((s) => s.key)).toEqual(['day']);
  });

  // council m75-d4: the film is Business's — on Basic and Premium the home promised "your moments film
  // is waiting" and its button led to a plan lock
  it('after the event without the film in the package: no film is promised, the day is simply behind', () => {
    const day = tools('invite', 'day');
    const after = run(
      { daysLeft: -2, status: 'published', guests: 5, sent: 5, responses: 5, film: false },
      day,
    );
    expect(after.current).toBeNull();
    expect(after.steps.find((s) => s.key === 'day')).toMatchObject({ variant: 'over', state: 'done' });
    expect(after.steps.some((s) => s.href.endsWith('/gallery/film'))).toBe(false);
    // the deployment's gallery alone is not the film
    expect(run({ daysLeft: -2, gallery: true }, day).current).toBeNull();
  });

  // council m75-d1: once the RSVP deadline has passed the guests' form is closed — a reminder leads them
  // to "replies are closed", so it is not the one thing to do now
  it('after the RSVP deadline: no reminder to send, the replies are closed and the path moves on', () => {
    const open = { status: 'published', guests: 5, sent: 5, notAnswered: 2, responses: 3 } as const;
    expect(current(open)).toBe('rsvp:remind');
    const closed = run({ ...open, rsvpClosed: true });
    expect(closed.current).toBeNull();
    expect(closed.steps.find((s) => s.key === 'rsvp')).toMatchObject({ variant: 'closed', state: 'done' });
    // with the seating, the tables come next
    expect(current({ ...open, rsvpClosed: true }, tools('invite', 'seating'))).toBe('seating:start');
    // everyone answered before it closed: still "every guest answered"
    expect(run({ ...open, notAnswered: 0, rsvpClosed: true }).steps.at(-1)?.variant).toBe('done');
  });
});
