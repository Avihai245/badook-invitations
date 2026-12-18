// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REFRESH_MS,
  RETRY_MS,
  useServerRefresh,
} from '@/features/invitations/app/responses/useServerRefresh';

// The replies' screen keeps itself current with router.refresh(). React can leave a refresh's
// transition suspended on data that has already arrived (mostly the first one after the page loads):
// the screen then showed a new reply only with the next tick, half a minute later. A refresh whose
// page doesn't arrive is asked again.

const refresh = vi.fn();
// the app router's instance is one and the same on every render
const router = { refresh };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const focus = () => act(() => void window.dispatchEvent(new Event('focus')));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('useServerRefresh', () => {
  it('asks again when the page didn’t arrive, and stops once it did', () => {
    const { rerender } = renderHook(({ version }) => useServerRefresh(version), {
      initialProps: { version: 1 },
    });
    focus();
    expect(refresh).toHaveBeenCalledTimes(1);
    // nothing new rendered: asked again
    wait(RETRY_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    // the page arrived (a new server render): no more retries
    rerender({ version: 2 });
    wait(RETRY_MS * 3);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('gives up after a few tries, and the regular tick goes on', () => {
    renderHook(() => useServerRefresh(1));
    focus();
    wait(RETRY_MS * 5);
    expect(refresh).toHaveBeenCalledTimes(3);
    // the half-minute tick (counted from the mount)
    wait(REFRESH_MS - RETRY_MS * 5);
    expect(refresh).toHaveBeenCalledTimes(4);
  });

  it('does nothing in a hidden tab or offline; the returned refresh asks at once', () => {
    const { result } = renderHook(() => useServerRefresh(1));
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    focus();
    wait(REFRESH_MS);
    expect(refresh).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    focus();
    expect(refresh).not.toHaveBeenCalled();
    online.mockRestore();
    visibility.mockRestore();
    act(() => result.current());
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
