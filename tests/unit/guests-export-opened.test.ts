import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GuestRecord } from '@/features/invitations/server/guests';
import { dictFor } from '@/lib/i18n/dict';

// GET /api/invitations/:id/guests/export: "opened the invitation" in the file follows the screen's rule —
// they opened their link, or answered through it themselves. An answer the host set (a phone call) for a
// guest who was never sent the invitation is not "opened".

vi.mock('server-only', () => ({}));

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';

const state = { guests: [] as GuestRecord[] };

vi.mock('@/lib/feature', () => ({ invitationsEnabled: () => true }));
vi.mock('@/lib/supabase/session', () => ({ getSessionUser: async () => ({ id: OWNER }) }));
vi.mock('@/lib/i18n/server', () => ({ getUi: async () => ({ locale: 'he', t: dictFor('he') }) }));
vi.mock('@/lib/request-url', () => ({ requestBaseUrl: async () => 'https://example.test' }));
vi.mock('@/features/invitations/server/host-db', () => ({
  isUuid: (v: string) => /^[0-9a-f-]{36}$/.test(v),
  hostDb: {
    get: async (id: string) =>
      id === ID
        ? { slug: 'noa-and-itay', published: null, draft: { locales: ['he'], defaultLocale: 'he' } }
        : null,
  },
}));
vi.mock('@/features/invitations/server/guests', () => ({
  guestsDb: { list: async (id: string) => (id === ID ? state.guests : null) },
}));

const { GET } = await import('@/app/api/invitations/[id]/guests/export/route');

const guest = (over: Partial<GuestRecord>): GuestRecord => ({
  id: crypto.randomUUID(),
  name: 'יוסי כהן',
  phone: '+972527654321',
  email: null,
  partySize: 2,
  group: null,
  language: null,
  token: 'tok12345678',
  sendStatus: 'none',
  sendChannel: null,
  sentAt: null,
  sendError: null,
  openedAt: null,
  lastOpenedAt: null,
  openCount: 0,
  createdAt: '2026-12-01T10:00:00Z',
  optedOut: false,
  retryAt: null,
  response: null,
  ...over,
});

const answer = (source: 'guest' | 'host') => ({
  id: crypto.randomUUID(),
  attending: true,
  adults: 2,
  children: 0,
  source,
  updatedAt: '2026-12-02T10:00:00Z',
});

async function openedColumn(): Promise<Record<string, string>> {
  const res = await GET(new Request(`https://example.test/api/invitations/${ID}/guests/export`), {
    params: Promise.resolve({ id: ID }),
  });
  expect(res.status).toBe(200);
  const lines = (await res.text()).replace(/^\uFEFF/, '').split('\r\n');
  const header = lines[0]!.split(',');
  const at = header.indexOf(dictFor('he').guests.csv.opened);
  expect(at).toBeGreaterThan(0);
  return Object.fromEntries(lines.slice(1).map((l) => [l.split(',')[0]!, l.split(',')[at]!]));
}

beforeEach(() => {
  state.guests = [];
});

describe('the Excel export: "opened the invitation"', () => {
  const c = dictFor('he').guests.csv;

  it('an answer the host set for an unsent guest is not "opened"', async () => {
    state.guests = [guest({ name: 'יוסי כהן', response: answer('host') })];
    expect(await openedColumn()).toEqual({ 'יוסי כהן': c.no });
  });

  it('opened the link, or answered through it: "opened"', async () => {
    state.guests = [
      guest({ name: 'דנה לוי', openedAt: '2026-12-02T09:00:00Z' }),
      guest({ name: 'רון שחר', response: answer('guest') }),
      guest({ name: 'גיל רוזן', openedAt: '2026-12-02T09:00:00Z', response: answer('host') }),
      guest({ name: 'תמר אלון' }),
    ];
    expect(await openedColumn()).toEqual({
      'דנה לוי': c.yes,
      'רון שחר': c.yes,
      'גיל רוזן': c.yes,
      'תמר אלון': c.no,
    });
  });
});
