import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EventSnapshot, SnapshotGuest } from '@/features/agent/model/digest';
import { EVENT_PROMPT_OPENING, START_PROMPT_OPENING } from '@/features/agent/model/prompt';
import { AGENT, type AgentAnswer, type AgentCard } from '@/features/agent/model/protocol';
import { AGENT_EVENT_SCHEMA, AGENT_START_SCHEMA } from '@/features/agent/model/schema';
import type { CatalogTemplate } from '@/features/agent/model/tidy';
import { guestRefs, type WhoGuest } from '@/features/agent/model/who';
import type { AskAgentInput, AskAgentResult } from '@/features/agent/server/ai';
import { agentTurn, type AgentDeps, type AgentEvent } from '@/features/agent/server/turn';

vi.mock('server-only', () => ({}));

/**
 * POST /api/agent as a function over faked dependencies (features/agent/server/turn.ts): no network,
 * no database. The order of its checks, each failure's status, and that the model is never asked — and
 * no counter touched — when an earlier check fails.
 */

const USER = { id: '9b1f2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d', email: 'host@mail.example' };
const EVENT_ID = '3f2c1d7e-8a4b-4c6d-9e1f-2a3b4c5d6e7f';
const OTHER_EVENT = '7a7a7a7a-1b1b-4c1c-8d1d-2e2e2e2e2e2e';
const ARCHIVED_EVENT = '5c5c5c5c-2d2d-4e2e-9f2f-3a3a3a3a3a3a';
const NOW = new Date('2026-12-12T10:00:00Z');

/** Guests as the database has them: with everything the model must never be sent. */
const SEEDED = [
  {
    id: 'a1a1a1a1-0000-4000-8000-00000000000a',
    name: 'דנה כהן',
    group: 'צד הכלה',
    phone: '+972501112233',
    email: 'dana@mail.example',
    token: 'tok_dana_Zx9Qw7Lm',
  },
  {
    id: 'b2b2b2b2-0000-4000-8000-00000000000b',
    name: 'יוסי כהן',
    group: 'צד החתן',
    phone: '0527654321',
    email: 'yossi@mail.example',
    token: 'tok_yossi_Pq4Rt8Vn',
  },
  {
    id: 'c3c3c3c3-0000-4000-8000-00000000000c',
    name: 'משפחת לוי',
    group: null,
    phone: '03-6543210',
    email: 'levi@mail.example',
    token: 'tok_levi_Ab2Cd6Ef',
  },
];
const REFS = guestRefs(SEEDED);
const ref = (i: number) => REFS.get(SEEDED[i]!.id)!;

function snapshotOf(seeded: typeof SEEDED, plan: Partial<EventSnapshot['plan']> = {}) {
  const refs = guestRefs(seeded);
  // the whole record goes in, as a careless loader might pass it: the digest must still say nothing of it
  const guests = seeded.map((g, i) => ({
    ...g,
    ref: refs.get(g.id)!,
    party: 2,
    status: i === 0 ? 'coming' : 'no_answer',
    people: i === 0 ? 2 : 0,
    sent: i !== 2,
    table: null,
  })) as SnapshotGuest[];
  const snapshot: EventSnapshot = {
    event: {
      type: 'wedding',
      names: 'דנה & יוסי',
      date: '2027-06-17',
      weekday: 'Thursday',
      startTime: '19:30',
      venue: null,
      status: 'draft',
      design: 'קלאסי זהב',
      premiumDesign: false,
      languages: ['he'],
      sections: ['hero', 'rsvp'],
      blockers: [],
    },
    plan: {
      name: 'free',
      guestLimit: 50,
      publishesPremium: false,
      seating: true,
      seatingAuto: false,
      ...plan,
    },
    guests,
    seating: { tables: [], unseated: 1 },
  };
  const who: WhoGuest[] = guests.map((g) => ({
    id: g.id,
    name: g.name,
    group: g.group,
    status: g.status,
    sent: g.sent,
  }));
  return { snapshot, guests: who, refs };
}

const CATALOG: CatalogTemplate[] = [
  { id: 'gold', name: 'קלאסי זהב', categories: ['wedding'], premium: true, animated: false },
  { id: 'linen', name: 'פשתן', categories: ['wedding', 'birthday'], premium: false, animated: false },
  { id: 'olive', name: 'זית', categories: ['wedding'], premium: false, animated: true },
  { id: 'sky', name: 'שמיים', categories: ['wedding'], premium: false, animated: false },
];

const EVENT_JSON = {
  edit: '',
  seating: { instruction: '', auto: 'no', tables: 0, seats: 0 },
  addGuests: [],
  updateGuests: [],
  removeGuests: { refs: [], names: [], group: '', status: 'any' },
  setAnswers: [],
  show: { list: 'none', who: { refs: [], names: [], group: '', status: 'any' } },
  publish: false,
  screen: 'none',
  options: [],
  suggestions: [],
  reply: 'הכנתי, מחכה לאישור שלכם למטה',
};
const START_JSON = {
  details: {
    eventType: '',
    primary: '',
    secondary: '',
    parents: '',
    age: 0,
    date: '',
    startTime: '',
    venueName: '',
    venueAddress: '',
  },
  templates: [],
  screen: 'none',
  options: [],
  suggestions: [],
  reply: 'מתי האירוע?',
};

const okAi = (json: unknown): AskAgentResult => ({
  status: 'ok',
  json,
  usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 },
});

function fakeDeps(over: Partial<AgentDeps> = {}, { model }: { model?: unknown } = {}) {
  const ai = vi.fn(async (input: AskAgentInput): Promise<AskAgentResult> =>
    okAi(model ?? (input.profile === 'start' ? START_JSON : EVENT_JSON)),
  );
  const event = vi.fn(async (id: string, ownerId: string): Promise<AgentEvent | null> => {
    if (ownerId !== USER.id) return null;
    if (id === EVENT_ID) return { id, status: 'published', timezone: 'Asia/Jerusalem' };
    if (id === ARCHIVED_EVENT) return { id, status: 'archived', timezone: 'Asia/Jerusalem' };
    return null;
  });
  const base = {
    ai,
    brand: 'Badook',
    event,
    snapshot: vi.fn(async () => snapshotOf(SEEDED)),
    start: vi.fn(async () => ({
      events: [{ name: 'בר מצווה של איתי', date: '2027-03-01', status: 'draft' }],
      plan: { name: 'free', canCreate: true, publishesPremium: false },
      catalog: CATALOG,
    })),
    paid: vi.fn(async () => false),
    actingStaff: vi.fn(async (): Promise<string | null> => null),
    rateHit: vi.fn(async (_key: string, _limit: number, _windowSeconds: number) => true),
    rateKey: vi.fn((scope: 'minute' | 'day' | 'site', value: string) => `agent|${scope}|${value}`),
    limits: { perMinute: 8, perDay: 300, perDayFree: 30, site: 5000 },
    now: () => NOW,
  } satisfies AgentDeps;
  // typed as the fakes, so a test reads their calls; a test that swaps one in reads its own
  return { ...base, ...over } as typeof base;
}
type Fake = ReturnType<typeof fakeDeps>;

const user = (text: string) => ({ role: 'user' as const, text });
const agent = (text: string, events: unknown[] = []) => ({ role: 'agent' as const, text, events });
const eventRequest = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  ui: 'he',
  tz: 'Asia/Jerusalem',
  turns: [user('שלום')],
  ...over,
});
const startRequest = (over: Record<string, unknown> = {}) => ({
  eventId: null,
  ui: 'he',
  tz: 'Asia/Jerusalem',
  turns: [user('שלום')],
  ...over,
});

const answerOf = (res: { body: Record<string, unknown> }) => res.body.answer as AgentAnswer;
const kinds = (a: AgentAnswer) => a.cards.map((c) => c.kind);
const card = <K extends AgentCard['kind']>(a: AgentAnswer, kind: K) =>
  a.cards.find((c) => c.kind === kind) as Extract<AgentCard, { kind: K }> | undefined;
/** What the model was asked, whole, as one text. */
const asked = (deps: Fake, call = 0) => deps.ai.mock.calls[call]![0];
const askedText = (deps: Fake) => JSON.stringify(asked(deps));
const untouched = (deps: Fake) => {
  expect(deps.ai).not.toHaveBeenCalled();
  expect(deps.rateHit).not.toHaveBeenCalled();
  expect(deps.snapshot).not.toHaveBeenCalled();
  expect(deps.start).not.toHaveBeenCalled();
};

let info: ReturnType<typeof vi.spyOn>;
let errors: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('agentTurn: what stops a turn, in order', () => {
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a text', 'שלום'],
    ['no turns', { eventId: null, ui: 'he', tz: 'UTC' }],
    ['a last turn that is the agent’s', eventRequest({ turns: [user('א'), agent('ב')] })],
    ['an unknown key', { ...eventRequest(), admin: true }],
    ['an event id that is no uuid', eventRequest({ eventId: '1 OR 1=1' })],
    ['no timezone', eventRequest({ tz: '' })],
    ['an empty conversation', eventRequest({ turns: [] })],
    ['an empty conversation in the start chat', startRequest({ turns: [] })],
    [
      'too many turns',
      eventRequest({ turns: [...Array.from({ length: AGENT.maxTurns }, () => user('א')), user('ב')] }),
    ],
    ['a turn that is too long', eventRequest({ turns: [user('א'.repeat(AGENT.userMax + 1))] })],
  ])('400 invalid for %s: nothing is read, counted or asked', async (_what, raw) => {
    const deps = fakeDeps();
    expect(await agentTurn(USER, raw, deps)).toEqual({ status: 400, body: { ok: false, code: 'invalid' } });
    untouched(deps);
    expect(deps.event).not.toHaveBeenCalled();
    expect(deps.actingStaff).not.toHaveBeenCalled();
  });

  // an empty `turns` is answered like any other bad request: 400, never an unhandled error
  it('400 invalid for an empty conversation', async () => {
    const res = await agentTurn(USER, eventRequest({ turns: [] }), fakeDeps());
    expect(res.status).toBe(400);
  });

  // a zone the server does not know ("Etc/Unknown", as some browsers say) is no reason to refuse the host
  it.each(['Mars/Olympus', 'Etc/Unknown', 'Asia/Jerusalem; DROP'])(
    'a timezone that is none (%s) is not refused: the turn runs',
    async (tz) => {
      const deps = fakeDeps();
      const res = await agentTurn(USER, eventRequest({ tz }), deps);
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(deps.ai).toHaveBeenCalledOnce();
      // an event's day is read where the event is, whatever the device said
      expect(asked(deps).messages.at(-1)!.content).toContain('Today: 2026-12-12 (Saturday).');
      expect(askedText(deps)).not.toContain(tz);
    },
  );

  it('404 not_found for an event that is not the host’s, asked for with the host’s own id', async () => {
    const deps = fakeDeps();
    expect(await agentTurn(USER, eventRequest({ eventId: OTHER_EVENT }), deps)).toEqual({
      status: 404,
      body: { ok: false, code: 'not_found' },
    });
    expect(deps.event).toHaveBeenCalledExactlyOnceWith(OTHER_EVENT, USER.id);
    untouched(deps);
  });

  it('404 for the host’s event asked for by someone else', async () => {
    const deps = fakeDeps();
    const stranger = { id: '0d0d0d0d-3e3e-4f3f-8a4a-4b4b4b4b4b4b', email: null };
    expect((await agentTurn(stranger, eventRequest(), deps)).status).toBe(404);
    expect(deps.event).toHaveBeenCalledExactlyOnceWith(EVENT_ID, stranger.id);
    untouched(deps);
  });

  it('409 archived for an event that was put away', async () => {
    const deps = fakeDeps();
    expect(await agentTurn(USER, eventRequest({ eventId: ARCHIVED_EVENT }), deps)).toEqual({
      status: 409,
      body: { ok: false, code: 'archived' },
    });
    untouched(deps);
  });

  it('503 ai_unavailable when no model is set up, for an event and for the start chat', async () => {
    for (const raw of [eventRequest(), startRequest()]) {
      const deps = fakeDeps({ ai: null });
      expect(await agentTurn(USER, raw, deps)).toEqual({
        status: 503,
        body: { ok: false, code: 'ai_unavailable' },
      });
      expect(deps.rateHit).not.toHaveBeenCalled();
      expect(deps.snapshot).not.toHaveBeenCalled();
      expect(deps.start).not.toHaveBeenCalled();
    }
  });

  it('whose event it is comes before whether there is a model: 404 and 409 even with none', async () => {
    expect(
      (await agentTurn(USER, eventRequest({ eventId: OTHER_EVENT }), fakeDeps({ ai: null }))).status,
    ).toBe(404);
    expect(
      (await agentTurn(USER, eventRequest({ eventId: ARCHIVED_EVENT }), fakeDeps({ ai: null }))).status,
    ).toBe(409);
    // …and a bad request before everything
    expect((await agentTurn(USER, { bad: true }, fakeDeps({ ai: null }))).status).toBe(400);
  });

  it('429 busy when the minute is full: one counter touched, nothing read, the model not asked', async () => {
    const deps = fakeDeps({ rateHit: vi.fn(async () => false) });
    expect(await agentTurn(USER, eventRequest(), deps)).toEqual({
      status: 429,
      body: { ok: false, code: 'busy' },
    });
    expect(deps.rateHit.mock.calls).toEqual([[`agent|minute|${USER.id}`, 8, 60]]);
    expect(deps.paid).not.toHaveBeenCalled();
    expect(deps.ai).not.toHaveBeenCalled();
    expect(deps.snapshot).not.toHaveBeenCalled();
  });

  it('429 rate_limited when the day is full: the free plan’s day for a free host', async () => {
    const deps = fakeDeps({ rateHit: vi.fn(async (key: string) => !key.includes('|day|')) });
    expect(await agentTurn(USER, eventRequest(), deps)).toEqual({
      status: 429,
      body: { ok: false, code: 'rate_limited' },
    });
    expect(deps.rateHit.mock.calls).toEqual([
      [`agent|minute|${USER.id}`, 8, 60],
      [`agent|day|${USER.id}`, 30, 86_400],
    ]);
    expect(deps.paid).toHaveBeenCalledExactlyOnceWith(USER);
    expect(deps.ai).not.toHaveBeenCalled();
    expect(deps.snapshot).not.toHaveBeenCalled();
  });

  it('…and the longer day for a host who pays', async () => {
    const deps = fakeDeps({
      paid: vi.fn(async () => true),
      rateHit: vi.fn(async (key: string) => !key.includes('|day|')),
    });
    expect((await agentTurn(USER, startRequest(), deps)).body.code).toBe('rate_limited');
    expect(deps.rateHit.mock.calls[1]).toEqual([`agent|day|${USER.id}`, 300, 86_400]);
    expect(deps.ai).not.toHaveBeenCalled();
    expect(deps.start).not.toHaveBeenCalled();
  });

  it('429 rate_limited when the whole site’s day is full: checked last, on one key for everyone', async () => {
    const deps = fakeDeps({ rateHit: vi.fn(async (key: string) => !key.includes('|site|')) });
    expect(await agentTurn(USER, eventRequest(), deps)).toEqual({
      status: 429,
      body: { ok: false, code: 'rate_limited' },
    });
    expect(deps.rateHit.mock.calls.map((c) => c[0])).toEqual([
      `agent|minute|${USER.id}`,
      `agent|day|${USER.id}`,
      'agent|site|all',
    ]);
    expect(deps.rateHit.mock.calls[2]).toEqual(['agent|site|all', 5000, 86_400]);
    expect(deps.ai).not.toHaveBeenCalled();
    expect(deps.snapshot).not.toHaveBeenCalled();
  });

  it('a member of the team in a host’s account is counted on the member, with the long day', async () => {
    const deps = fakeDeps({ actingStaff: vi.fn(async () => 'staff-7') });
    expect((await agentTurn(USER, eventRequest(), deps)).status).toBe(200);
    expect(deps.rateHit.mock.calls).toEqual([
      ['agent|minute|staff:staff-7', 8, 60],
      ['agent|day|staff:staff-7', 300, 86_400],
      ['agent|site|all', 5000, 86_400],
    ]);
    // the host's plan is not even looked at
    expect(deps.paid).not.toHaveBeenCalled();
    expect(deps.rateHit.mock.calls.flat().join(' ')).not.toContain(USER.id);
  });

  it('504 ai_slow when too little of the request’s time is left: the model is not asked', async () => {
    const deps = fakeDeps();
    const startedAt = Date.now() - (AGENT.budgetMs - AGENT.minAttemptMs + 500);
    expect(await agentTurn(USER, eventRequest(), deps, startedAt)).toEqual({
      status: 504,
      body: { ok: false, code: 'ai_slow' },
    });
    expect(deps.ai).not.toHaveBeenCalled();
  });

  it('the model gets what is left of the request’s time, never more than the whole', async () => {
    const fresh = fakeDeps();
    await agentTurn(USER, eventRequest(), fresh);
    expect(asked(fresh).budgetMs).toBeLessThanOrEqual(AGENT.budgetMs);
    expect(asked(fresh).budgetMs).toBeGreaterThan(AGENT.budgetMs - 2000);
    const late = fakeDeps();
    await agentTurn(USER, eventRequest(), late, Date.now() - 5000);
    expect(asked(late).budgetMs).toBeLessThanOrEqual(AGENT.budgetMs - 5000);
    expect(asked(late).budgetMs).toBeGreaterThan(AGENT.budgetMs - 7000);
  });

  it.each([
    [{ status: 'error', error: 'timeout' }, 504, 'ai_slow'],
    [{ status: 'refused' }, 422, 'refused'],
    [{ status: 'error', error: 'not_json' }, 422, 'not_understood'],
    [{ status: 'error', error: 'cut_short' }, 422, 'not_understood'],
    [{ status: 'error', error: 'failed' }, 502, 'ai_failed'],
  ] as const)('the model answering %j is %i %s, for both chats', async (result, status, code) => {
    for (const raw of [eventRequest(), startRequest()]) {
      const deps = fakeDeps({ ai: vi.fn(async () => result as AskAgentResult) });
      expect(await agentTurn(USER, raw, deps)).toEqual({ status, body: { ok: false, code } });
      expect(deps.ai).toHaveBeenCalledOnce();
    }
  });

  it('a failure’s body is its code and nothing else', async () => {
    const all = [
      await agentTurn(USER, null, fakeDeps()),
      await agentTurn(USER, eventRequest({ eventId: OTHER_EVENT }), fakeDeps()),
      await agentTurn(USER, eventRequest(), fakeDeps({ ai: null })),
      await agentTurn(
        USER,
        eventRequest(),
        fakeDeps({ ai: vi.fn(async () => ({ status: 'refused' }) as AskAgentResult) }),
      ),
    ];
    for (const res of all) {
      expect(Object.keys(res.body).sort()).toEqual(['code', 'ok']);
      expect(res.body.ok).toBe(false);
    }
  });
});

describe('agentTurn: an event’s chat', () => {
  it('asks once, with the event profile, and answers the tidied cards', async () => {
    const deps = fakeDeps(
      {},
      {
        model: {
          ...EVENT_JSON,
          removeGuests: { refs: [ref(2)], names: [], group: '', status: 'any' },
          publish: true,
          screen: 'guests',
          options: ['כן', 'לא'],
          suggestions: ['לפרסם את ההזמנה'],
          reply: `הכנתי את ההסרה של ${ref(2)} — מחכה לאישור`,
        },
      },
    );
    const res = await agentTurn(USER, eventRequest({ turns: [user('תסירו את משפחת לוי ותפרסמו')] }), deps);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['answer', 'ok']);
    expect(res.body.ok).toBe(true);
    // the publishing was held back (one change at a time), so the reply that spoke of both is the
    // device's to word; what to do next is still offered
    expect(answerOf(res)).toEqual({
      reply: '',
      cards: [
        { kind: 'remove_guests', guests: [{ id: SEEDED[2]!.id, name: 'משפחת לוי' }] },
        { kind: 'link', screen: 'guests' },
      ],
      options: [],
      suggestions: ['לפרסם את ההזמנה'],
      dropped: [{ kind: 'publish', reason: 'later' }],
      scripted: true,
    });
    expect(deps.ai).toHaveBeenCalledOnce();
    expect(deps.snapshot).toHaveBeenCalledExactlyOnceWith(EVENT_ID, USER.id);
    expect(deps.start).not.toHaveBeenCalled();
    expect(() => JSON.stringify(res.body)).not.toThrow();
  });

  it('one change and a link: the model’s reply, with the guest’s name for the reference', async () => {
    const deps = fakeDeps(
      {},
      {
        model: {
          ...EVENT_JSON,
          removeGuests: { refs: [ref(2)], names: [], group: '', status: 'any' },
          screen: 'guests',
          options: ['כן', 'לא'],
          suggestions: ['לפרסם את ההזמנה'],
          reply: `הכנתי את ההסרה של ${ref(2)} — מחכה לאישור`,
        },
      },
    );
    const res = await agentTurn(USER, eventRequest({ turns: [user('תסירו את משפחת לוי')] }), deps);
    expect(answerOf(res)).toEqual({
      reply: 'הכנתי את ההסרה של משפחת לוי, מחכה לאישור',
      cards: [
        { kind: 'remove_guests', guests: [{ id: SEEDED[2]!.id, name: 'משפחת לוי' }] },
        { kind: 'link', screen: 'guests' },
      ],
      options: ['כן', 'לא'],
      suggestions: ['לפרסם את ההזמנה'],
      dropped: [],
    });
  });

  it('what the model is asked: the rules, the event’s state, the conversation, the event schema', async () => {
    const deps = fakeDeps();
    await agentTurn(
      USER,
      eventRequest({
        ui: 'en',
        turns: [
          user('תוסיפו את נועה'),
          agent('הכנתי', [{ kind: 'add_guests', state: 'done', count: 1 }]),
          user('ומה עכשיו?'),
        ],
      }),
      deps,
    );
    const input = asked(deps);
    expect(input.profile).toBe('event');
    expect(input.schema).toBe(AGENT_EVENT_SCHEMA);
    expect(input.system.startsWith(EVENT_PROMPT_OPENING)).toBe(true);
    expect(input.system).toContain('Badook');
    expect(input.system).toContain('- In English.');
    expect(input.state).toContain('EVENT STATE');
    expect(input.state).toContain(`${ref(0)} | דנה כהן | צד הכלה`);
    expect(input.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(input.messages[0]!.content).toBe('תוסיפו את נועה');
    const last = input.messages[2]!.content;
    expect(last.startsWith('[app] card "add guests": APPROVED by the host and done, 1 item(s).')).toBe(true);
    expect(last).toContain('Today: 2026-12-12 (Saturday).');
    expect(last.endsWith("The host's message:\nומה עכשיו?")).toBe(true);
  });

  it('never sends the model a guest’s phone, email, personal link or record id — nor the host’s', async () => {
    const deps = fakeDeps();
    await agentTurn(
      USER,
      eventRequest({
        turns: [user('תעדכנו את דנה כהן, הטלפון שלה [[tel1]]'), agent('הכנתי'), user('ואת יוסי ומשפחת לוי')],
      }),
      deps,
    );
    const text = askedText(deps);
    for (const g of SEEDED) {
      expect(text).toContain(g.name);
      expect(text).not.toContain(g.id);
      expect(text).not.toContain(g.phone);
      expect(text).not.toContain(g.phone.replace(/\D/g, '').slice(-7));
      expect(text).not.toContain(g.email);
      expect(text).not.toContain(g.token);
    }
    expect(text).not.toMatch(/@mail\.example|tok_/);
    expect(text).not.toContain(USER.id);
    expect(text).not.toContain(USER.email);
    expect(text).not.toContain(EVENT_ID);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/);
    expect(text).not.toMatch(/\d{7,}/);
  });

  it('a phone that still arrives typed out (an older tab, another client) never reaches the model', async () => {
    const deps = fakeDeps();
    const res = await agentTurn(
      USER,
      eventRequest({
        turns: [
          user('תוסיפו את נועה 0521234567'),
          agent('הכנתי את נועה עם 052-123-4567'),
          user('והטלפון של רון הוא +972 54 765 4321, של גיל tel0539998877'),
        ],
      }),
      deps,
    );
    expect(res.status).toBe(200);
    const input = asked(deps);
    expect(input.messages[0]!.content).toBe('תוסיפו את נועה [tel]');
    expect(input.messages[1]!.content).toBe('הכנתי את נועה עם [tel]');
    expect(
      input.messages[2]!.content.endsWith("The host's message:\nוהטלפון של רון הוא [tel], של גיל tel[tel]"),
    ).toBe(true);
    const text = askedText(deps);
    for (const digits of ['0521234567', '1234567', '4567', '765 4321', '7654321', '0539998877'])
      expect(text).not.toContain(digits);
    expect(text).not.toMatch(/\d{7,}/);
  });

  it('…nor one hidden behind a mark no one sees, and a placeholder the device sent stays as it is', async () => {
    const deps = fakeDeps();
    await agentTurn(USER, eventRequest({ turns: [user('דנה [[tel1]], יוסי 052\u200b123\u200f4567')] }), deps);
    expect(asked(deps).messages[0]!.content.endsWith("The host's message:\nדנה [[tel1]], יוסי [tel]")).toBe(
      true,
    );
  });

  it('a phone the host typed out is not the model’s to carry: it was never shown one', async () => {
    // the model (which only read "[tel]") makes up digits: they are not the host's words any more
    const model = { ...EVENT_JSON, edit: 'להוסיף טלפון לבירורים 0521234567' };
    const a = answerOf(
      await agentTurn(
        USER,
        eventRequest({ turns: [user('תוסיפו טלפון לבירורים 0521234567')] }),
        fakeDeps({}, { model }),
      ),
    );
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'edit', reason: 'invalid' }]);
    expect(JSON.stringify(a)).not.toContain('0521234567');
  });

  it('logs sizes and time only: never a word of the host’s, the model’s or a guest’s', async () => {
    const deps = fakeDeps({}, { model: { ...EVENT_JSON, reply: 'תשובה-סודית-של-המודל' } });
    await agentTurn(USER, eventRequest({ turns: [user('הודעה-סודית-של-המארח על דנה כהן')] }), deps);
    const logged = [...info.mock.calls, ...errors.mock.calls].flat().join('\n');
    expect(info).toHaveBeenCalled();
    expect(logged).toContain('[agent] event turn: ok');
    expect(logged).toContain('tokens in 10 out 5');
    expect(logged).not.toMatch(/הודעה-סודית|תשובה-סודית|דנה|כהן/);
    expect(logged).not.toContain(USER.id);
    expect(logged).not.toContain(USER.email);
    expect(logged).not.toContain(EVENT_ID);
  });

  it('today is the day where the EVENT is, not where the device says it is', async () => {
    const deps = fakeDeps({
      now: () => new Date('2026-12-12T22:30:00Z'),
      event: vi.fn(async (id: string): Promise<AgentEvent> => ({
        id,
        status: 'draft',
        timezone: 'Asia/Jerusalem',
      })),
    });
    await agentTurn(USER, eventRequest({ tz: 'America/Los_Angeles' }), deps);
    // 22:30 UTC is already the 13th in Jerusalem (and still the 12th in Los Angeles)
    expect(asked(deps).messages.at(-1)!.content).toContain('Today: 2026-12-13 (Sunday).');
  });

  it('a guest the model names is looked up in the real list: a made-up reference proposes nothing', async () => {
    const deps = fakeDeps(
      {},
      { model: { ...EVENT_JSON, removeGuests: { refs: ['gdeadbe'], names: [], group: '', status: 'any' } } },
    );
    const a = answerOf(await agentTurn(USER, eventRequest(), deps));
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'remove_guests', reason: 'unknown_guest' }]);
    expect(a.scripted).toBe(true);
    expect(a.reply).toBe('');
  });

  it('a reply that claims something was done is replaced by the device’s words', async () => {
    const deps = fakeDeps({}, { model: { ...EVENT_JSON, publish: true, reply: 'פרסמתי את ההזמנה!' } });
    const a = answerOf(await agentTurn(USER, eventRequest(), deps));
    expect(a).toMatchObject({ reply: '', scripted: true, cards: [{ kind: 'publish' }] });
  });

  it('phone digits from the model never reach the answer', async () => {
    const deps = fakeDeps(
      {},
      {
        model: { ...EVENT_JSON, addGuests: [{ name: 'נועה', phone: '0509998877', partySize: 2, group: '' }] },
      },
    );
    const res = await agentTurn(USER, eventRequest(), deps);
    expect(JSON.stringify(res.body)).not.toContain('0509998877');
    expect(card(answerOf(res), 'add_guests')!.rows[0]!.phone).toBe('');
  });

  it('the plan’s gates come from the event as it was just read', async () => {
    const model = { ...EVENT_JSON, seating: { instruction: '', auto: 'confirmed', tables: 0, seats: 0 } };
    const gated = answerOf(await agentTurn(USER, eventRequest(), fakeDeps({}, { model })));
    expect(gated.cards).toEqual([{ kind: 'upgrade', reason: 'seating_auto' }]);
    const premium = fakeDeps(
      { snapshot: vi.fn(async () => snapshotOf(SEEDED, { seatingAuto: true })) },
      { model },
    );
    expect(answerOf(await agentTurn(USER, eventRequest(), premium)).cards).toEqual([
      { kind: 'auto_seat', includePending: false },
    ]);
    const off = fakeDeps({ snapshot: vi.fn(async () => snapshotOf(SEEDED, { seating: false })) }, { model });
    const offAnswer = answerOf(await agentTurn(USER, eventRequest(), off));
    expect(offAnswer.cards).toEqual([{ kind: 'upgrade', reason: 'seating_off' }]);
    // the reply spoke of a seating no card will make: the device words it
    expect(offAnswer).toMatchObject({ reply: '', scripted: true });
    expect(asked(off).state).toContain('seating screen off (not part of this plan)');
  });

  it('seating that is off by the event’s own switch is told apart from a plan without it', async () => {
    const model = { ...EVENT_JSON, seating: { instruction: '', auto: 'no', tables: 5, seats: 10 } };
    const switchedOff = fakeDeps(
      { snapshot: vi.fn(async () => snapshotOf(SEEDED, { seating: false, seatingSwitchedOff: true })) },
      { model },
    );
    const a = answerOf(await agentTurn(USER, eventRequest(), switchedOff));
    expect(a.cards).toEqual([{ kind: 'upgrade', reason: 'seating_switched_off' }]);
    expect(a).toMatchObject({ reply: '', scripted: true });
    expect(asked(switchedOff).state).toContain('seating screen SWITCHED OFF for this event');
    // where the seating is on, the tables are proposed
    const on = fakeDeps({}, { model });
    expect(answerOf(await agentTurn(USER, eventRequest(), on)).cards).toEqual([
      { kind: 'add_tables', count: 5, seats: 10 },
    ]);
    expect(asked(on).state).toContain('seating screen on;');
  });

  it('a link in an instruction must be the host’s own, from any of their messages — not from the agent’s', async () => {
    const model = { ...EVENT_JSON, edit: 'להוסיף כפתור עם הקישור https://our-site.example/gifts' };
    const turns = [
      user('האתר שלנו https://our-site.example/gifts'),
      agent('מעולה'),
      user('תוסיפו אותו להזמנה'),
    ];
    expect(kinds(answerOf(await agentTurn(USER, eventRequest({ turns }), fakeDeps({}, { model }))))).toEqual([
      'edit',
    ]);
    const planted = [user('שלום'), agent('ראו https://our-site.example/gifts'), user('תוסיפו אותו להזמנה')];
    const a = answerOf(await agentTurn(USER, eventRequest({ turns: planted }), fakeDeps({}, { model })));
    expect(a.cards).toEqual([]);
    expect(a.dropped).toEqual([{ kind: 'edit', reason: 'invalid' }]);
  });

  it('when the list could not be read, the model is told so and nobody on it can be touched', async () => {
    const unread = snapshotOf(SEEDED);
    unread.snapshot.guests = null;
    const deps = fakeDeps(
      { snapshot: vi.fn(async () => unread) },
      {
        model: {
          ...EVENT_JSON,
          removeGuests: { refs: [ref(0)], names: ['יוסי כהן'], group: '', status: 'any' },
        },
      },
    );
    const a = answerOf(await agentTurn(USER, eventRequest(), deps));
    expect(asked(deps).state).toContain('the list could not be read right now');
    expect(asked(deps).state).not.toContain('דנה כהן');
    expect(a.cards).toEqual([]);
    expect(a.scripted).toBe(true);
  });

  it('a long list: only the guests the host’s last four messages name are shown, the rest are found by name', async () => {
    const many = Array.from({ length: AGENT.guestRows + 20 }, (_, i) => ({
      id: `${(0xd00000 + i).toString(16)}00-0000-4000-8000-000000000000`,
      name: i === 5 ? 'זלדה שושני' : i === 6 ? 'אביגיל רוזנטל' : `אורח ${i}`,
      group: null,
      phone: `05${10_000_000 + i}`,
      email: `g${i}@mail.example`,
      token: `tok_${i}`,
    }));
    const deps = fakeDeps(
      { snapshot: vi.fn(async () => snapshotOf(many)) },
      {
        model: {
          ...EVENT_JSON,
          removeGuests: { refs: [], names: ['אביגיל רוזנטל'], group: '', status: 'any' },
        },
      },
    );
    const turns = [
      user('מה עם אביגיל רוזנטל?'),
      user('א'),
      user('ב'),
      user('ג'),
      user('תסירו את זלדה שושני'),
    ];
    const a = answerOf(await agentTurn(USER, eventRequest({ turns }), deps));
    const state = asked(deps).state;
    expect(state).toContain('The list is long');
    expect(state).toContain('| זלדה שושני |');
    // named five messages ago: not shown…
    expect(state).not.toContain('אביגיל');
    expect(state).not.toContain('אורח 7');
    // …and still found in the whole list when the model names her
    expect(card(a, 'remove_guests')!.guests).toEqual([{ id: many[6]!.id, name: 'אביגיל רוזנטל' }]);
  });

  it('details sent with an event’s chat are not the event’s business', async () => {
    const deps = fakeDeps();
    const res = await agentTurn(
      USER,
      eventRequest({ details: { eventType: 'birthday', primary: 'מישהו-אחר' } }),
      deps,
    );
    expect(res.status).toBe(200);
    expect(answerOf(res).details).toBeUndefined();
    expect(askedText(deps)).not.toContain('מישהו-אחר');
  });
});

describe('agentTurn: the start chat', () => {
  const FILLED = {
    ...START_JSON,
    details: { ...START_JSON.details, date: '2027-06-17', startTime: '19:30' },
    templates: ['olive', 'gold'],
    reply: 'הפרטים והעיצובים מוכנים למטה',
  };
  const KNOWN = { eventType: 'wedding', primary: 'דנה', secondary: 'יוסי' };

  it('asks once, with the start profile, and answers the details and a create card', async () => {
    const deps = fakeDeps({}, { model: FILLED });
    const res = await agentTurn(
      USER,
      startRequest({ details: KNOWN, turns: [user('ב-17 ביוני 2027 בשבע וחצי בערב')] }),
      deps,
    );
    expect(res.status).toBe(200);
    const a = answerOf(res);
    const details = {
      eventType: 'wedding',
      primary: 'דנה',
      secondary: 'יוסי',
      parents: null,
      age: null,
      date: '2027-06-17',
      startTime: '19:30',
      venueName: null,
      venueAddress: null,
    };
    expect(a.details).toEqual(details);
    expect(a.cards).toEqual([
      {
        kind: 'create',
        details,
        // on the free plan the free designs come first, and the one premium pick after them
        templates: [
          { id: 'olive', name: 'זית', premium: false, animated: true },
          { id: 'linen', name: 'פשתן', premium: false, animated: false },
          { id: 'gold', name: 'קלאסי זהב', premium: true, animated: false },
        ],
      },
    ]);
    expect(a.reply).toBe('הפרטים והעיצובים מוכנים למטה');
    expect(a.scripted).toBeUndefined();
    expect(a.dropped).toEqual([]);
    expect(deps.ai).toHaveBeenCalledOnce();
    expect(deps.start).toHaveBeenCalledExactlyOnceWith(USER);
    expect(deps.event).not.toHaveBeenCalled();
    expect(deps.snapshot).not.toHaveBeenCalled();
  });

  it('what the model is asked: the rules with the gallery, the details so far, the host’s events, the start schema', async () => {
    const deps = fakeDeps();
    await agentTurn(USER, startRequest({ details: KNOWN }), deps);
    const input = asked(deps);
    expect(input.profile).toBe('start');
    expect(input.schema).toBe(AGENT_START_SCHEMA);
    expect(input.system.startsWith(START_PROMPT_OPENING)).toBe(true);
    for (const t of CATALOG) expect(input.system).toContain(`${t.id} | ${t.name} | `);
    expect(input.state).toContain('"eventType":"wedding","primary":"דנה","secondary":"יוסי"');
    expect(input.state).toContain('בר מצווה של איתי (2027-03-01, draft)');
    expect(input.state).toContain('there is room for a new event');
    expect(input.messages).toHaveLength(1);
    expect(input.messages[0]!.content.endsWith("The host's message:\nשלום")).toBe(true);
    const text = askedText(deps);
    expect(text).not.toContain(USER.id);
    expect(text).not.toContain(USER.email);
  });

  it('the details the device sends are held to the rules before anything is done with them', async () => {
    const deps = fakeDeps();
    const dirty = {
      eventType: 'funeral',
      primary: `  דנה\n${'א'.repeat(300)}`,
      secondary: 'יוסי',
      date: 'מחר',
      startTime: '25:00',
      age: 200,
      hack: '<script>',
    };
    const a = answerOf(await agentTurn(USER, startRequest({ details: dirty }), deps));
    expect(a.details).toMatchObject({
      eventType: null,
      secondary: null,
      date: null,
      startTime: null,
      age: null,
    });
    expect(a.details!.primary!.length).toBeLessThanOrEqual(20);
    expect(askedText(deps)).not.toContain('<script>');
    expect(a.cards).toEqual([]);
  });

  it('today is the day where the host is: yesterday there is not an event’s day', async () => {
    // 22:30 UTC on the 12th: the 13th in Jerusalem, still the 12th in Los Angeles
    const now = () => new Date('2026-12-12T22:30:00Z');
    const model = { ...FILLED, details: { ...FILLED.details, date: '2026-12-12' } };
    const jerusalem = fakeDeps({ now }, { model });
    const there = answerOf(
      await agentTurn(USER, startRequest({ details: KNOWN, tz: 'Asia/Jerusalem' }), jerusalem),
    );
    expect(asked(jerusalem).messages[0]!.content).toContain('Today: 2026-12-13 (Sunday).');
    expect(there.details!.date).toBeNull();
    expect(there.cards).toEqual([]);
    const angeles = fakeDeps({ now }, { model });
    const here = answerOf(
      await agentTurn(USER, startRequest({ details: KNOWN, tz: 'America/Los_Angeles' }), angeles),
    );
    expect(asked(angeles).messages[0]!.content).toContain('Today: 2026-12-12 (Saturday).');
    expect(here.details!.date).toBe('2026-12-12');
    expect(kinds(here)).toEqual(['create']);
  });

  it('a timezone that is none: today is the day in the product’s own zone (Asia/Jerusalem)', async () => {
    // 22:30 UTC on the 12th is already the 13th in Jerusalem
    const now = () => new Date('2026-12-12T22:30:00Z');
    for (const tz of ['Mars/Olympus', 'Etc/Unknown']) {
      const passed = fakeDeps(
        { now },
        { model: { ...FILLED, details: { ...FILLED.details, date: '2026-12-12' } } },
      );
      const res = await agentTurn(USER, startRequest({ details: KNOWN, tz }), passed);
      expect(res.status).toBe(200);
      expect(asked(passed).messages[0]!.content).toContain('Today: 2026-12-13 (Sunday).');
      expect(askedText(passed)).not.toContain(tz);
      // the 12th has passed there: it is no event's day, and the reply that took it is the device's
      expect(answerOf(res).details!.date).toBeNull();
      expect(answerOf(res).cards).toEqual([]);
      expect(answerOf(res).scripted).toBe(true);
      const fine = fakeDeps(
        { now },
        { model: { ...FILLED, details: { ...FILLED.details, date: '2026-12-13' } } },
      );
      const ok = answerOf(await agentTurn(USER, startRequest({ details: KNOWN, tz }), fine));
      expect(ok.details!.date).toBe('2026-12-13');
      expect(kinds(ok)).toEqual(['create']);
    }
  });

  it('a phone in the conversation or in the details the device sends never reaches the model', async () => {
    const deps = fakeDeps({}, { model: FILLED });
    const res = await agentTurn(
      USER,
      startRequest({
        details: {
          ...KNOWN,
          venueName: 'גני הדר 03-6543210',
          venueAddress: 'הרצל 15, טל0521234567',
          age: 30,
        },
        turns: [user('המקום הוא גני הדר, הטלפון שלהם 03-6543210')],
      }),
      deps,
    );
    expect(res.status).toBe(200);
    const text = askedText(deps);
    // (a detail holds no phone: it is taken out, so no mark of one comes back onto a card)
    expect(asked(deps).state).toContain('"venueName":"גני הדר","venueAddress":"הרצל 15, טל"');
    expect(asked(deps).messages[0]!.content.endsWith('הטלפון שלהם [tel]')).toBe(true);
    for (const digits of ['6543210', '0521234567', '1234567']) expect(text).not.toContain(digits);
    // …nor comes back in the answer
    expect(JSON.stringify(res.body)).not.toMatch(/\d{7,}|6543210|\[tel\]/);
  });

  it('no room on the plan: the model is told, and an upgrade notice takes the card’s place', async () => {
    const deps = fakeDeps(
      {
        start: vi.fn(async () => ({
          events: [],
          plan: { name: 'free', canCreate: false, publishesPremium: false },
          catalog: CATALOG,
        })),
      },
      { model: FILLED },
    );
    const a = answerOf(await agentTurn(USER, startRequest({ details: KNOWN }), deps));
    expect(asked(deps).state).toContain('NO room for another event on this plan');
    expect(a.cards).toEqual([{ kind: 'upgrade', reason: 'events_limit' }]);
  });

  it('a plan that publishes premium designs gets the gallery in its own order', async () => {
    const deps = fakeDeps(
      {
        start: vi.fn(async () => ({
          events: [],
          plan: { name: 'premium', canCreate: true, publishesPremium: true },
          catalog: CATALOG,
        })),
      },
      { model: { ...FILLED, templates: [] } },
    );
    const a = answerOf(await agentTurn(USER, startRequest({ details: KNOWN }), deps));
    expect(card(a, 'create')!.templates.map((t) => t.id)).toEqual(['gold', 'linen', 'olive']);
  });

  it('"I created the event" is never passed on', async () => {
    const deps = fakeDeps({}, { model: { ...FILLED, reply: 'יצרתי את האירוע, בהצלחה!' } });
    const a = answerOf(await agentTurn(USER, startRequest({ details: KNOWN }), deps));
    expect(a).toMatchObject({ reply: '', scripted: true });
    expect(kinds(a)).toEqual(['create']);
  });

  it('a model that answers nonsense still gets a safe answer through', async () => {
    for (const model of ['text', 7, [], { details: 'x', templates: 5, reply: null }]) {
      const res = await agentTurn(
        USER,
        startRequest({ details: KNOWN }),
        fakeDeps({ ai: vi.fn(async () => okAi(model)) }),
      );
      expect(res.status).toBe(200);
      expect(answerOf(res)).toMatchObject({
        reply: '',
        cards: [],
        scripted: true,
        details: { eventType: 'wedding', primary: 'דנה' },
      });
    }
    const res = await agentTurn(USER, eventRequest(), fakeDeps({ ai: vi.fn(async () => okAi(null)) }));
    expect(answerOf(res)).toEqual({
      reply: '',
      cards: [],
      options: [],
      suggestions: [],
      dropped: [],
      scripted: true,
    });
  });
});
