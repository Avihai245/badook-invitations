// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealtimeInfo } from '@/lib/live/types';

// The console's live channel on the page (features/admin/ui/AdminUi.client.tsx): after an owner gives it
// a new name, the pages opened before keep listening on the old one — every refresh hands them the new
// name, and following it would undo the rename — while the page that renamed it goes over.

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const listensOn = vi.fn<(channel: string | null) => void>();
vi.mock('@/lib/live/client', () => ({
  useLiveRefresh: (info: RealtimeInfo | null) => {
    listensOn(info?.channel ?? null);
    return 'live';
  },
}));

const { AdminUiProvider, useAdminUi } = await import('@/features/admin/ui/AdminUi.client');

const STAFF = { email: 'owner@example.com', role: 'owner' as const, permissions: [] };
let followChannel: () => void = () => undefined;
function Probe() {
  followChannel = useAdminUi().followChannel;
  return null;
}
const page = (channel: string | null) => (
  <AdminUiProvider
    locale="he"
    staff={STAFF}
    realtime={channel ? { url: 'https://db.example.com', key: 'publishable', channel } : null}
  >
    <Probe />
  </AdminUiProvider>
);

afterEach(() => {
  cleanup();
  listensOn.mockClear();
});

describe('the console’s live channel on an open page', () => {
  it('stays the one the page was opened with after a rename elsewhere, until it is loaded again', () => {
    const view = render(page('chan-old'));
    // a hint or a poll refreshed the page: the layout now names the new channel
    view.rerender(page('chan-new'));
    view.rerender(page('chan-new'));
    expect(listensOn).toHaveBeenLastCalledWith('chan-old');
    expect(listensOn).not.toHaveBeenCalledWith('chan-new');
  });

  it('follows the new name on the page that renamed it', () => {
    const view = render(page('chan-old'));
    act(() => followChannel());
    view.rerender(page('chan-new'));
    expect(listensOn).toHaveBeenLastCalledWith('chan-new');
    // and only that once: a later rename elsewhere leaves it where it is
    view.rerender(page('chan-newer'));
    expect(listensOn).toHaveBeenLastCalledWith('chan-new');
  });

  it('takes the first channel it gets when it was opened without one', () => {
    const view = render(page(null));
    view.rerender(page('chan-0123456789abcdef'));
    expect(listensOn).toHaveBeenLastCalledWith('chan-0123456789abcdef');
  });
});
