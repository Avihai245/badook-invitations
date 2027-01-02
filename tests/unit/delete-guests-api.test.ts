import { beforeEach, describe, expect, it, vi } from 'vitest';

// Deleting guests over the API: whether their replies go too is the host's choice, and a page opened
// before there was one (it sends only the ids) keeps them, as it says on it.

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ serviceDb: () => ({ rpc }) }));

import { deleteGuests } from '@/features/invitations/server/guests';

const USER = '00000000-0000-4000-8000-000000000001';
const INV = '11111111-1111-4111-8111-111111111111';
const GUEST = '22222222-2222-4222-8222-222222222221';
const args = { p_id: INV, p_owner_id: USER, p_guest_ids: [GUEST] };

describe('deleteGuests', () => {
  beforeEach(() => {
    rpc.mockReset();
    rpc.mockResolvedValue({ data: 1, error: null });
  });

  it('with their replies, when the host asked for it', async () => {
    expect(await deleteGuests(USER, INV, { ids: [GUEST], replies: true })).toMatchObject({
      status: 200,
      body: { ok: true, deleted: 1 },
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('delete_guests', { ...args, p_replies: true });
  });

  it('the replies stay when it isn’t said, or said not to', async () => {
    await deleteGuests(USER, INV, { ids: [GUEST] });
    await deleteGuests(USER, INV, { ids: [GUEST], replies: false });
    expect(rpc.mock.calls).toEqual([
      ['delete_guests', args],
      ['delete_guests', args],
    ]);
  });

  it('anything else is refused, and nothing is deleted', async () => {
    for (const body of [
      { ids: [GUEST], replies: 'yes' },
      { ids: [], replies: true },
      { ids: [GUEST], x: 1 },
    ])
      expect(await deleteGuests(USER, INV, body)).toMatchObject({ status: 400 });
    expect(rpc).not.toHaveBeenCalled();
  });
});
