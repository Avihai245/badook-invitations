import { describe, expect, it } from 'vitest';
import { journey, type HomeFacts } from '@/features/invitations/app/home/journey';
import { barNow, summaryFacts } from '@/features/invitations/app/home/now';
import type { ToolKey } from '@/features/invitations/lib/tools';

const ID = '11111111-1111-4111-8111-111111111111';
const BASE = `/app/invitations/${ID}`;
const base: HomeFacts = {
  daysLeft: 40,
  status: 'published',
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
const ALL: ToolKey[] = ['invite', 'seating', 'day'];

/** The step the strip names ("key:variant"), or null. */
function now(
  f: Partial<HomeFacts>,
  o: { tools?: ToolKey[]; shown?: ToolKey[]; pathname?: string; archived?: boolean } = {},
) {
  const tools = o.tools ?? ALL;
  const step = barNow(journey(ID, { ...base, ...f }, new Set(tools)), {
    archived: o.archived ?? false,
    tools: o.shown ?? tools,
    pathname: o.pathname ?? `${BASE}/responses`,
  });
  return step ? `${step.key}:${step.variant}` : null;
}

describe('barNow — the one step the event’s strip names', () => {
  it('names adding the guests, sending, matching replies and the seating', () => {
    expect(now({})).toBe('guests:add');
    expect(now({ guests: 40, sent: 10, notAnswered: 40 })).toBe('send:send');
    expect(now({}, { pathname: `${BASE}/seating` })).toBe('guests:add');
    expect(now({ guests: 40, sent: 40, notAnswered: 30, responses: 12, unmatched: 2 })).toBe('rsvp:match');
    // everything sent and answered: the tables are the thing to do
    expect(
      now({ guests: 40, sent: 40, notAnswered: 0, responses: 40, seating: { tables: 0, unseated: 12 } }),
    ).toBe('seating:start');
    expect(
      now({ guests: 40, sent: 40, notAnswered: 0, responses: 40, seating: { tables: 4, unseated: 3 } }),
    ).toBe('seating:open');
  });

  it('carries the step’s link and count (the words use them)', () => {
    const step = barNow(
      journey(ID, { ...base, guests: 40, sent: 10, notAnswered: 40 }, new Set<ToolKey>(ALL)),
      { archived: false, tools: ALL, pathname: `${BASE}/responses` },
    );
    expect(step?.href).toBe(`${BASE}/guests?send=1`);
    expect(step?.n).toBe(30);
  });

  it('says nothing about the other steps: publishing, reminders, the plan, the event day', () => {
    expect(now({ status: 'draft' })).toBeNull();
    expect(now({ unpublishedChanges: true, guests: 40, sent: 10 })).toBeNull();
    expect(now({ guests: 40, sent: 40, notAnswered: 12, responses: 28 })).toBeNull();
    expect(now({ daysLeft: 120 }, { tools: ['invite', 'plan'] })).toBeNull();
    expect(now({ daysLeft: 0, guests: 40, sent: 10 })).toBeNull();
    // nothing to do now at all
    expect(now({ guests: 40, sent: 40, notAnswered: 0, responses: 40 }, { tools: ['invite'] })).toBeNull();
  });

  it('is not shown on the step’s own screen (the query and a closing slash don’t count)', () => {
    expect(now({}, { pathname: `${BASE}/guests` })).toBeNull();
    expect(now({}, { pathname: `${BASE}/guests/` })).toBeNull();
    expect(now({ guests: 40, sent: 10 }, { pathname: `${BASE}/guests` })).toBeNull();
    expect(now({ guests: 40, sent: 10 }, { pathname: `${BASE}/guests/whatsapp` })).toBe('send:send');
    const seated = {
      guests: 40,
      sent: 40,
      notAnswered: 0,
      responses: 40,
      seating: { tables: 4, unseated: 3 },
    };
    expect(now(seated, { pathname: `${BASE}/seating` })).toBeNull();
    expect(now(seated, { pathname: `${BASE}/guests` })).toBe('seating:open');
  });

  it('not for an archived event, and not for a tool the event doesn’t show', () => {
    expect(now({}, { archived: true })).toBeNull();
    const seated = {
      guests: 40,
      sent: 40,
      notAnswered: 0,
      responses: 40,
      seating: { tables: 4, unseated: 3 },
    };
    expect(now(seated, { shown: ['invite', 'day'] })).toBeNull();
    expect(barNow(null, { archived: false, tools: ALL, pathname: BASE })).toBeNull();
  });
});

describe('summaryFacts — the path’s facts from an event’s summary', () => {
  const item = {
    status: 'published' as const,
    unpublishedChanges: false,
    guests: 40,
    sent: 25,
    responses: 12,
    answered: 10,
  };

  it('counts who hasn’t answered by the guests’ own replies, and knows no unmatched replies', () => {
    const f = summaryFacts(item, 30, null);
    expect(f).toMatchObject({
      daysLeft: 30,
      guests: 40,
      sent: 25,
      responses: 12,
      notAnswered: 30,
      unmatched: 0,
    });
    expect(f).toMatchObject({ planning: null, seating: null, eventDay: false, gallery: false });
    // an older database has no count of the guests' own replies: every reply counts
    expect(summaryFacts({ ...item, answered: undefined }, 30, null).notAnswered).toBe(28);
  });

  it('takes the seating and what the day offers from whoever knows them', () => {
    const f = summaryFacts(item, 30, null, {
      seating: { tables: 3, unseated: 2 },
      eventDay: true,
      gallery: true,
    });
    expect(f.seating).toEqual({ tables: 3, unseated: 2 });
    expect(f.eventDay && f.gallery).toBe(true);
  });
});
