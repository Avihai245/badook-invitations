import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eventDigest } from '@/features/agent/model/digest';
import { loadSnapshot } from '@/features/agent/server/snapshot';
import { FEATURES, type FeatureInput } from '@/features/flags/features';
import { featureInput } from '@/features/flags/server';
import { guestsDb, type GuestRecord } from '@/features/invitations/server/guests';
import type { OwnerInvitation } from '@/features/invitations/server/host-db';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { seatingDeps } from '@/features/seating/server';

vi.mock('server-only', () => ({}));
vi.mock('@/features/flags/server', () => ({ featureInput: vi.fn() }));
vi.mock('@/features/invitations/server/guests', () => ({ guestsDb: { list: vi.fn() } }));
vi.mock('@/features/seating/server', () => ({ seatingDeps: { state: vi.fn() } }));

/**
 * The event as the agent's model reads it (features/agent/server/snapshot.ts), over faked readers:
 * what of a guest's record goes on — a name, a group, numbers, an answer — and what never does: the
 * phone, the email, the personal link.
 */

const OWNER = '9b1f2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
const EVENT_ID = '3f2c1d7e-8a4b-4c6d-9e1f-2a3b4c5d6e7f';

function invitation(over: Partial<OwnerInvitation> = {}): OwnerInvitation {
  const draft = structuredClone(FIXTURES['wedding-he-en']);
  return {
    id: EVENT_ID,
    slug: draft.share.slug,
    status: 'draft',
    templateId: draft.templateId,
    eventType: draft.eventType,
    draft,
    published: null,
    version: 0,
    publishedAt: null,
    updatedAt: '2026-12-01T09:00:00+00:00',
    createdAt: '2026-12-01T08:00:00+00:00',
    sourceSlug: null,
    ...over,
  };
}

const record = (id: string, name: string, over: Partial<GuestRecord> = {}): GuestRecord => ({
  id,
  name,
  phone: '+972501112233',
  email: 'guest@mail.example',
  partySize: 2,
  group: null,
  language: null,
  token: 'tok_Zx9Qw7LmPq4R',
  sendStatus: 'none',
  sendChannel: null,
  sentAt: null,
  sendError: 'whatsapp: 131026 undeliverable to +972501112233',
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  createdAt: '2026-12-01T08:00:00+00:00',
  optedOut: false,
  retryAt: null,
  response: null,
  ...over,
});

const DANA = 'a1a1a1a1-0000-4000-8000-00000000000a';
const YOSSI = 'b2b2b2b2-0000-4000-8000-00000000000b';
const LEVI = 'c3c3c3c3-0000-4000-8000-00000000000c';
const RON = 'd4d4d4d4-0000-4000-8000-00000000000d';

const RECORDS: GuestRecord[] = [
  record(DANA, 'דנה כהן', {
    group: 'צד הכלה',
    partySize: 3,
    sendStatus: 'read',
    response: {
      id: 'r1',
      attending: true,
      adults: 2,
      children: 1,
      source: 'guest',
      updatedAt: '2026-12-02T08:00:00+00:00',
    },
  }),
  record(YOSSI, 'יוסי כהן', {
    phone: '0527654321',
    email: 'yossi@mail.example',
    token: 'tok_Yossi_Ab2Cd6',
    response: {
      id: 'r2',
      attending: false,
      adults: 0,
      children: 0,
      source: 'host',
      updatedAt: '2026-12-02T08:00:00+00:00',
    },
  }),
  record(LEVI, 'משפחת לוי', {
    phone: null,
    email: null,
    partySize: null,
    openedAt: '2026-12-03T08:00:00+00:00',
  }),
  record(RON, 'רון אברהם', { sendStatus: 'failed' }),
];

type Input = NonNullable<Awaited<ReturnType<typeof featureInput>>>;
const input = (over: Partial<FeatureInput> = {}): Input => ({
  ownerId: OWNER,
  tools: null,
  plan: 'free',
  admin: false,
  // a free event that used the seating before it moved to Pro
  overrides: { off: [], grant: ['seating'], on: [] },
  available: new Set(FEATURES),
  ...over,
});

const SEATING_STATE = {
  layout: {},
  tables: [
    { id: 't2', number: 2, label: null, capacity: 12 },
    { id: 't1', number: 1, label: 'משפחה קרובה', capacity: 10 },
  ],
  units: [
    { id: 'u1', guestId: DANA, name: 'דנה כהן', status: 'confirmed', seats: 3, adults: 2, children: 1 },
    { id: 'u2', guestId: YOSSI, name: 'יוסי כהן', status: 'declined', seats: 0 },
    { id: 'u3', guestId: LEVI, name: 'משפחת לוי', status: 'confirmed', seats: 2 },
    { id: 'u4', guestId: RON, name: 'רון אברהם', status: 'pending', seats: 2 },
  ],
  assignments: [{ unitId: 'u1', tableId: 't1', source: 'host' }],
  constraints: [],
  venue: null,
};

const mocks = {
  featureInput: vi.mocked(featureInput),
  list: vi.mocked(guestsDb.list),
  state: vi.mocked(seatingDeps.state),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.featureInput.mockResolvedValue(input());
  mocks.list.mockResolvedValue(RECORDS);
  mocks.state.mockResolvedValue(SEATING_STATE);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('loadSnapshot', () => {
  it('reads the host’s own event, once each', async () => {
    await loadSnapshot(invitation(), OWNER);
    expect(mocks.featureInput).toHaveBeenCalledExactlyOnceWith(EVENT_ID);
    expect(mocks.list).toHaveBeenCalledExactlyOnceWith(EVENT_ID, OWNER);
    expect(mocks.state).toHaveBeenCalledExactlyOnceWith(EVENT_ID, OWNER);
  });

  it('a guest is a name, a group, numbers and an answer', async () => {
    const { snapshot, guests, refs } = await loadSnapshot(invitation(), OWNER);
    expect(snapshot.guests).toEqual([
      {
        id: DANA,
        ref: 'ga1a1a1',
        name: 'דנה כהן',
        group: 'צד הכלה',
        party: 3,
        status: 'coming',
        people: 3,
        sent: true,
        table: 1,
      },
      {
        id: YOSSI,
        ref: 'gb2b2b2',
        name: 'יוסי כהן',
        group: null,
        party: 2,
        status: 'declined',
        people: 0,
        sent: false,
        table: null,
      },
      {
        id: LEVI,
        ref: 'gc3c3c3',
        name: 'משפחת לוי',
        group: null,
        party: 1,
        status: 'no_answer',
        people: 0,
        sent: true,
        table: null,
      },
      {
        id: RON,
        ref: 'gd4d4d4',
        name: 'רון אברהם',
        group: null,
        party: 2,
        status: 'no_answer',
        people: 0,
        sent: false,
        table: null,
      },
    ]);
    expect(guests).toEqual([
      { id: DANA, name: 'דנה כהן', group: 'צד הכלה', status: 'coming', sent: true },
      { id: YOSSI, name: 'יוסי כהן', group: null, status: 'declined', sent: false },
      { id: LEVI, name: 'משפחת לוי', group: null, status: 'no_answer', sent: true },
      { id: RON, name: 'רון אברהם', group: null, status: 'no_answer', sent: false },
    ]);
    expect([...refs]).toEqual([
      [DANA, 'ga1a1a1'],
      [YOSSI, 'gb2b2b2'],
      [LEVI, 'gc3c3c3'],
      [RON, 'gd4d4d4'],
    ]);
  });

  it('never a phone, an email, a personal link or a sending error — in the snapshot or in its words', async () => {
    const result = await loadSnapshot(invitation(), OWNER);
    const all = `${JSON.stringify(result)}\n${JSON.stringify([...result.refs])}\n${eventDigest(result.snapshot, ['דנה', 'יוסי'])}`;
    for (const g of RECORDS) {
      for (const secret of [g.phone, g.email, g.token]) if (secret) expect(all).not.toContain(secret);
    }
    expect(all).not.toMatch(/tok_|@mail\.example|undeliverable|131026/);
    // no long number anywhere, once the records' own ids are set aside
    const withoutIds = RECORDS.reduce((text, g) => text.split(g.id).join(''), all);
    expect(withoutIds).not.toMatch(/\d{7,}/);
    expect(all).not.toContain(OWNER);
    const allowed = ['id', 'ref', 'name', 'group', 'party', 'status', 'people', 'sent', 'table'];
    for (const g of result.snapshot.guests!) expect(Object.keys(g).sort()).toEqual([...allowed].sort());
    for (const g of result.guests)
      expect(Object.keys(g).sort()).toEqual(['group', 'id', 'name', 'sent', 'status']);
    // the model's words carry a reference, never the record's id
    const digest = eventDigest(result.snapshot, []);
    for (const g of RECORDS) expect(digest).not.toContain(g.id);
    expect(digest).not.toContain(EVENT_ID);
  });

  it('the event: its kind, names, day, place, design and what is on the page', async () => {
    const event = invitation();
    const { snapshot } = await loadSnapshot(event, OWNER);
    const doc = event.draft;
    expect(snapshot.event.type).toBe(doc.eventType.replace(/_/g, ' '));
    expect(snapshot.event.date).toBe(doc.event.date);
    expect(snapshot.event.startTime).toBe(doc.event.startTime);
    expect(snapshot.event.weekday).toBe(
      new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(
        new Date(`${doc.event.date}T12:00:00Z`),
      ),
    );
    expect(snapshot.event.names).toContain(' & ');
    expect(snapshot.event.languages).toEqual([...doc.locales]);
    expect(snapshot.event.sections).toEqual(doc.sections.filter((s) => s.enabled).map((s) => s.type));
    expect(snapshot.event.design).toBeTruthy();
    expect(snapshot.event.status).toBe('draft');
    expect(Array.isArray(snapshot.event.blockers)).toBe(true);
  });

  it.each([
    ['draft', null, 'draft'],
    ['published', 'same', 'live'],
    ['published', 'changed', 'live_with_unpublished_changes'],
    ['archived', 'same', 'archived'],
  ] as const)(
    'an event that is %s (published copy: %s) reads as "%s"',
    async (status, published, expected) => {
      const event = invitation({ status });
      if (published) {
        event.published = structuredClone(event.draft);
        if (published === 'changed') event.published.event.startTime = '18:00';
      }
      expect((await loadSnapshot(event, OWNER)).snapshot.event.status).toBe(expected);
    },
  );

  it('an event without names yet says so', async () => {
    const event = invitation();
    event.draft.hosts.primary = { he: '  ' };
    event.draft.hosts.secondary = null;
    expect((await loadSnapshot(event, OWNER)).snapshot.event.names).toBe('(no names yet)');
  });

  it('a free event that kept its seating: the seating screen, not the automatic seating', async () => {
    const { snapshot } = await loadSnapshot(invitation(), OWNER);
    expect(snapshot.plan).toMatchObject({
      name: 'free',
      publishesPremium: false,
      seating: true,
      seatingAuto: false,
    });
    expect(snapshot.plan.guestLimit).toBeGreaterThan(0);
    // the seating is on: nothing says it was switched off
    expect(snapshot.plan).not.toHaveProperty('seatingSwitchedOff');
  });

  it('a plan with the Premium package: the automatic seating too', async () => {
    mocks.featureInput.mockResolvedValue(input({ plan: 'pro' }));
    const { snapshot } = await loadSnapshot(invitation(), OWNER);
    expect(snapshot.plan).toMatchObject({
      name: 'pro',
      publishesPremium: true,
      seating: true,
      seatingAuto: true,
    });
  });

  it('seating the host switched off, or that this deployment does not offer, is off — and is not read', async () => {
    mocks.featureInput.mockResolvedValue(
      input({ plan: 'pro', overrides: { off: ['seating'], grant: [], on: [] } }),
    );
    const off = await loadSnapshot(invitation(), OWNER);
    expect(off.snapshot.plan.seating).toBe(false);
    // off by this event's own switch (the plan has it): said apart, so the notice does not sell a package
    expect(off.snapshot.plan.seatingSwitchedOff).toBe(true);
    expect(off.snapshot.plan.seatingAuto).toBe(true);
    expect(off.snapshot.seating).toBeNull();
    expect(mocks.state).not.toHaveBeenCalled();
    mocks.featureInput.mockResolvedValue(
      input({ available: new Set(FEATURES.filter((f) => f !== 'seating' && f !== 'seating_auto')) }),
    );
    const none = await loadSnapshot(invitation(), OWNER);
    expect(none.snapshot.plan).toMatchObject({ seating: false, seatingAuto: false });
    // not offered here at all: that is not the host's switch
    expect(none.snapshot.plan).not.toHaveProperty('seatingSwitchedOff');
    expect(mocks.state).not.toHaveBeenCalled();
  });

  it('the tables in their order, how full each is, and the families coming who have none', async () => {
    const { snapshot } = await loadSnapshot(invitation(), OWNER);
    expect(snapshot.seating).toEqual({
      tables: [
        { number: 1, label: 'משפחה קרובה', capacity: 10, taken: 3 },
        { number: 2, label: null, capacity: 12, taken: 0 },
      ],
      // the Levi family confirmed and has no table; a guest who declined or has not answered is not counted
      unseated: 1,
    });
  });

  it('a part that cannot be read is left out, and the turn goes on', async () => {
    mocks.list.mockRejectedValue(new Error('db down'));
    const noList = await loadSnapshot(invitation(), OWNER);
    expect(noList.snapshot.guests).toBeNull();
    expect(noList.guests).toEqual([]);
    expect(noList.refs.size).toBe(0);
    expect(noList.snapshot.seating).not.toBeNull();

    mocks.list.mockResolvedValue(RECORDS);
    mocks.state.mockRejectedValue(new Error('rpc failed for +972501112233'));
    const noSeats = await loadSnapshot(invitation(), OWNER);
    expect(noSeats.snapshot.seating).toBeNull();
    expect(noSeats.snapshot.plan.seating).toBe(true);
    expect(noSeats.snapshot.guests).toHaveLength(4);
    expect(noSeats.snapshot.guests!.every((g) => g.table === null)).toBe(true);

    mocks.state.mockResolvedValue(SEATING_STATE);
    mocks.featureInput.mockRejectedValue(new Error('flags down'));
    const noPlan = await loadSnapshot(invitation(), OWNER);
    // nothing is promised that could not be checked
    expect(noPlan.snapshot.plan).toMatchObject({
      name: 'free',
      seating: false,
      seatingAuto: false,
      publishesPremium: false,
    });
    expect(noPlan.snapshot.plan).not.toHaveProperty('seatingSwitchedOff');
    expect(noPlan.snapshot.seating).toBeNull();
  });

  it('an empty list is a list (not "could not be read")', async () => {
    mocks.list.mockResolvedValue([]);
    const { snapshot, guests } = await loadSnapshot(invitation(), OWNER);
    expect(snapshot.guests).toEqual([]);
    expect(guests).toEqual([]);
    expect(eventDigest(snapshot, [])).toContain('Guests: 0 on the list');
  });
});
