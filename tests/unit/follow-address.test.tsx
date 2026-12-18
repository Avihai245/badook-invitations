// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOLLOW_ADDRESS_MS, useFollowAddress } from '@/features/invitations/app/onboarding/follow-address';

// "New event" is one address for the start wizard and the design gallery. Back from the gallery could
// leave it on the screen under the wizard's address (?step=3) for good — the council's re-check saw it
// about one Back in three. The screen still shown a moment after Back or Forward moved the address to
// the other one loads that address in full.

const load = vi.fn();
const pop = (href: string) =>
  act(() => {
    window.history.pushState(null, '', href);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
  });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  load.mockClear();
  window.history.replaceState(null, '', '/app/invitations/new?gallery=1&type=wedding');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the wizard and the gallery follow the address', () => {
  it('the gallery still shown after Back to the wizard loads the wizard', () => {
    renderHook(() => useFollowAddress('gallery', load));
    pop('/app/invitations/new?step=3');
    wait(FOLLOW_ADDRESS_MS - 1);
    expect(load).not.toHaveBeenCalled();
    wait(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('nothing when the router shows the wizard in time (the gallery goes)', () => {
    const { unmount } = renderHook(() => useFollowAddress('gallery', load));
    pop('/app/invitations/new?step=3');
    wait(200);
    unmount();
    wait(FOLLOW_ADDRESS_MS * 2);
    expect(load).not.toHaveBeenCalled();
  });

  it("the gallery's own steps (a preview, another filter) stay the gallery's", () => {
    renderHook(() => useFollowAddress('gallery', load));
    pop('/app/invitations/new?gallery=1&type=wedding');
    pop('/app/invitations/new?template=almond-blossom');
    pop('/app/invitations/new?type=bar_mitzvah');
    wait(FOLLOW_ADDRESS_MS * 2);
    expect(load).not.toHaveBeenCalled();
  });

  it('the wizard still shown after Forward to the designs loads the designs', () => {
    window.history.replaceState(null, '', '/app/invitations/new?step=3');
    renderHook(() => useFollowAddress('wizard', load));
    pop('/app/invitations/new?step=2');
    wait(FOLLOW_ADDRESS_MS * 2);
    expect(load).not.toHaveBeenCalled();
    pop('/app/invitations/new?gallery=1&type=wedding');
    wait(FOLLOW_ADDRESS_MS);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('Back out of "New event" altogether is the router\'s, and a later step in time cancels the first', () => {
    renderHook(() => useFollowAddress('gallery', load));
    pop('/app/invitations');
    wait(FOLLOW_ADDRESS_MS * 2);
    expect(load).not.toHaveBeenCalled();
    window.history.replaceState(null, '', '/app/invitations/new?gallery=1');
    pop('/app/invitations/new?step=3');
    wait(500);
    pop('/app/invitations/new?gallery=1&type=wedding');
    wait(FOLLOW_ADDRESS_MS * 2);
    expect(load).not.toHaveBeenCalled();
  });
});
