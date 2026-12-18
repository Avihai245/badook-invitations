import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const rpc = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc }) }));
vi.mock('@/lib/supabase/session', () => ({
  getSessionUser: async () => ({ id: USER, email: 'host@example.com' }),
}));
vi.mock('@/features/billing/server/account', () => ({
  loadAccount: async () => ({ limits: { guestsPerInvitation: 150 }, effective: 'free' }),
}));
vi.mock('@/features/whatsapp/sender', () => ({
  configuredTemplateLanguages: vi.fn(),
  templateValues: vi.fn(),
}));

const USER = '11111111-1111-4111-8111-111111111111';
const INV = '22222222-2222-4222-8222-222222222222';
const gid = (n: number) => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;

// A full list (150 on the basic plan) with a guest on it by name only: an import (or a pasted list)
// whose row brings that guest's phone, and a new guest the plan has no room for. The plan refused the
// import, but the phone had already been written onto the guest (r41-n0, r42-n1): all or nothing now.
const onList = {
  id: gid(1),
  name: 'רק שם',
  phone: null,
  email: 'only@example.com',
  partySize: 2,
  group: 'חברים',
  language: null,
};
const rows = [
  { name: 'רק שם', phone: '050-3434343' },
  { name: 'חדש לגמרי', phone: '050-3434344' },
];

let importError: string;
beforeEach(() => {
  importError = 'import_guests: guest_limit';
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'owner_guests') return { data: [onList], error: null };
    if (fn === 'update_guest') return { data: { ok: true, guest: { id: args.p_guest_id } }, error: null };
    if (fn === 'import_guests') return { data: null, error: { message: importError } };
    return { data: null, error: { message: `unexpected ${fn}` } };
  });
});

const updates = () =>
  rpc.mock.calls
    .filter(([name]) => name === 'update_guest')
    .map(([, args]) => args as Record<string, unknown>);

describe('importGuests: an import the plan refuses changes nothing', () => {
  it('the phone written onto a guest by name only is taken back', async () => {
    const { importGuests } = await import('@/features/invitations/server/guests');
    const res = await importGuests(USER, INV, { guests: rows });
    expect(res.status).toBe(402);
    expect(res.body).toMatchObject({ ok: false, code: 'guest_limit', max: 150 });
    expect(updates()).toEqual([
      expect.objectContaining({ p_guest_id: gid(1), p_phone: '+972503434343' }),
      // back as they were: no phone, the rest kept
      {
        p_id: INV,
        p_owner_id: USER,
        p_guest_id: gid(1),
        p_name: 'רק שם',
        p_phone: null,
        p_email: 'only@example.com',
        p_party_size: 2,
        p_group: 'חברים',
      },
    ]);
  });

  it('so does an import that fails for another reason (and the failure is not hidden)', async () => {
    importError = 'import_guests: boom';
    const { importGuests } = await import('@/features/invitations/server/guests');
    await expect(importGuests(USER, INV, { guests: rows })).rejects.toThrow('boom');
    expect(updates().map((u) => u.p_phone)).toEqual(['+972503434343', null]);
  });

  it('an import that goes through keeps the phone', async () => {
    rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'owner_guests') return { data: [onList], error: null };
      if (fn === 'update_guest') return { data: { ok: true, guest: { id: args.p_guest_id } }, error: null };
      return { data: { added: 1, updated: 1, total: 2 }, error: null };
    });
    const { importGuests } = await import('@/features/invitations/server/guests');
    const res = await importGuests(USER, INV, { guests: rows });
    expect(res.status).toBe(200);
    expect(updates().map((u) => u.p_phone)).toEqual(['+972503434343']);
  });
});
