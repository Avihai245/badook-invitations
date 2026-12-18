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

/** A guest as the list returns them. */
const guest = (n: number, name: string, phone: string | null = null) => ({
  id: gid(n),
  name,
  phone,
  email: null,
  partySize: n === 2 ? 3 : null,
  group: n === 2 ? 'משפחה' : null,
  language: null,
});

let list: ReturnType<typeof guest>[];
beforeEach(() => {
  list = [];
  rpc.mockReset();
  rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
    if (fn === 'owner_guests') return { data: list, error: null };
    if (fn === 'update_guest') return { data: { ok: true, guest: { id: args.p_guest_id } }, error: null };
    if (fn === 'import_guests') {
      const rows = args.p_rows as unknown[];
      return { data: { added: rows.length, updated: 0, total: rows.length }, error: null };
    }
    return { data: null, error: { message: `unexpected ${fn}` } };
  });
});

const calls = (fn: string) => rpc.mock.calls.filter(([name]) => name === fn).map(([, args]) => args);

// names first, then the same names with phones: the phoneless guests get the phones (the import then
// finds them by it and updates them), instead of every guest being on the list twice
describe('importGuests: a row with a phone for a guest on the list by name only', () => {
  it('writes the phone onto that guest before the import, keeping the rest of what they have', async () => {
    const { importGuests } = await import('@/features/invitations/server/guests');
    list = [guest(1, 'אסף כהן'), guest(2, 'בתיה לוי'), guest(3, 'גדעון שמעוני', '+972501212999')];
    const res = await importGuests(USER, INV, {
      guests: [
        { name: 'אסף כהן', phone: '050-1212001', partySize: null, group: null },
        { name: 'בתיה  לוי', phone: '050-1212002', partySize: null, group: null },
        // a guest of that name who has a phone already: not touched (a new guest, as before)
        { name: 'גדעון שמעוני', phone: '050-1212003', partySize: null, group: null },
        { name: 'דפנה רוזן', phone: '050-1212004', partySize: null, group: null },
      ],
    });
    expect(res.status).toBe(200);
    expect(calls('update_guest')).toEqual([
      {
        p_id: INV,
        p_owner_id: USER,
        p_guest_id: gid(1),
        p_name: 'אסף כהן',
        p_phone: '+972501212001',
        p_email: null,
        p_party_size: null,
        p_group: null,
      },
      {
        p_id: INV,
        p_owner_id: USER,
        p_guest_id: gid(2),
        p_name: 'בתיה לוי',
        p_phone: '+972501212002',
        p_email: null,
        p_party_size: 3,
        p_group: 'משפחה',
      },
    ]);
    // every update before the import
    const order = rpc.mock.calls.map(([name]) => name);
    expect(order.lastIndexOf('update_guest')).toBeLessThan(order.indexOf('import_guests'));
    expect((calls('import_guests')[0]!.p_rows as { phone: string }[]).map((r) => r.phone)).toEqual([
      '+972501212001',
      '+972501212002',
      '+972501212003',
      '+972501212004',
    ]);
  });

  it('rows without phones: the list is not even read', async () => {
    const { importGuests } = await import('@/features/invitations/server/guests');
    const res = await importGuests(USER, INV, { guests: [{ name: 'אסף כהן' }, { name: 'בתיה לוי' }] });
    expect(res.status).toBe(200);
    expect(calls('owner_guests')).toHaveLength(0);
    expect(calls('update_guest')).toHaveLength(0);
  });

  it('a fill that fails leaves the import as it was; someone else’s invitation is not found', async () => {
    const { importGuests } = await import('@/features/invitations/server/guests');
    list = [guest(1, 'אסף כהן')];
    rpc.mockImplementationOnce(async () => ({ data: list, error: null }));
    rpc.mockImplementationOnce(async () => ({ data: null, error: { message: 'boom' } }));
    const res = await importGuests(USER, INV, { guests: [{ name: 'אסף כהן', phone: '0501212001' }] });
    expect(res.status).toBe(200);
    expect(calls('import_guests')).toHaveLength(1);

    rpc.mockImplementationOnce(async () => ({ data: null, error: null }));
    const gone = await importGuests(USER, INV, { guests: [{ name: 'אסף כהן', phone: '0501212001' }] });
    expect(gone.status).toBe(404);
    expect(calls('import_guests')).toHaveLength(1);
  });
});
