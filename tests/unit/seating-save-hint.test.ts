import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_OVERRIDES, FEATURES, type FeatureInput } from '@/features/flags/features';
import { saveSeating, type SaveAnswer, type SeatingDeps } from '@/features/seating/api';
import { readState } from '@/features/seating/model';

// A plan saved on the seating screen tells the event day's open screens (the host's live hall, the
// entrance stations) to read it again — a renumbered table shows there at once, not at the next
// check-in. Only once it is saved; a failed hint never fails the save.

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
const TABLE = '33333333-3333-4333-8333-333333333333';

const access = (): FeatureInput & { ownerId: string } => ({
  plan: 'pro',
  admin: false,
  overrides: NO_OVERRIDES,
  available: new Set(FEATURES),
  ownerId: OWNER,
});

const { plan } = readState({
  version: 3,
  layout: {},
  tables: [],
  units: [],
  assignments: [],
  constraints: [],
  venue: null,
});
const body = (number: number) => ({
  version: 3,
  plan: {
    ...plan,
    tables: [
      {
        id: TABLE,
        number,
        label: null,
        shape: 'round',
        capacity: 10,
        x: 4,
        y: 4,
        w: 1.8,
        h: 1.8,
        rotation: 0,
        zones: [],
        locked: false,
      },
    ],
  },
});

function deps(answer: SaveAnswer | null, saved = vi.fn(async () => undefined)) {
  const d: SeatingDeps = {
    access: async () => access(),
    state: async () => null,
    save: vi.fn(async () => answer),
    signedUpload: async () => ({ path: '', url: '', token: '' }),
    newId: () => 'x',
    saved,
  };
  return { d, saved };
}

afterEach(() => vi.restoreAllMocks());

describe('saving the seating plan', () => {
  it('tells the event day’s screens once the plan is saved (table 12 renumbered to 15)', async () => {
    const { d, saved } = deps({ ok: true, version: 4, updatedAt: '2027-06-17T17:00:00Z' });
    const res = await saveSeating(OWNER, ID, body(15), d);
    expect(res).toMatchObject({ status: 200, body: { ok: true, version: 4 } });
    expect(saved).toHaveBeenCalledWith(ID, OWNER);
  });

  it('says nothing when nothing was saved: another window saved first, or the plan was refused', async () => {
    for (const answer of [
      { ok: false, code: 'conflict', version: 5 },
      { ok: false, code: 'over_capacity', table: 15 },
      null,
    ] as (SaveAnswer | null)[]) {
      const { d, saved } = deps(answer);
      expect((await saveSeating(OWNER, ID, body(15), d)).status).not.toBe(200);
      expect(saved).not.toHaveBeenCalled();
    }
  });

  it('a hint that fails leaves the save saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { d } = deps(
      { ok: true, version: 4, updatedAt: '2027-06-17T17:00:00Z' },
      vi.fn(async () => {
        throw new Error('event_days: down');
      }),
    );
    expect(await saveSeating(OWNER, ID, body(15), d)).toMatchObject({ status: 200, body: { version: 4 } });
  });
});
