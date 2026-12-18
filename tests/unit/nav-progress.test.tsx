// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The thin bar at the top of the app while the next screen loads (council m100-d0): Next's <Link>
// cancels a click's default before it bubbles up to the document, so a listener on the way up never
// heard a link's click and the bar never showed. It listens on the way down now, and a screen that
// moves with router.push starts it with startNavProgress().

// one object while the address stays, as Next's own hook gives
const params = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => params,
}));

const { NavEffects, navigate, startNavProgress } = await import('@/components/app/NavEffects.client');

afterEach(cleanup);

const bar = () => screen.getByTestId('nav-progress');

/** A link whose own click handler cancels the default, as Next's <Link> does. */
function LinkLike({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} onClick={(e) => e.preventDefault()}>
      {children}
    </a>
  );
}

describe('the navigation bar', () => {
  it('shows when a link that cancels the default (Next <Link>) is clicked', () => {
    render(
      <>
        <NavEffects />
        <LinkLike href="/app/admin/users">users</LinkLike>
      </>,
    );
    expect(bar().dataset.busy).toBeUndefined();
    act(() => screen.getByText('users').click());
    expect(bar().dataset.busy).toBe('true');
  });

  it('stays off for a link to the same screen, a new tab or one marked data-no-progress', () => {
    render(
      <>
        <NavEffects />
        <LinkLike href={window.location.pathname}>same</LinkLike>
        <a href="/app/x" target="_blank" onClick={(e) => e.preventDefault()}>
          tab
        </a>
        <span data-no-progress>
          <LinkLike href="/app/y">other</LinkLike>
        </span>
      </>,
    );
    act(() => screen.getByText('same').click());
    act(() => screen.getByText('tab').click());
    act(() => screen.getByText('other').click());
    expect(bar().dataset.busy).toBeUndefined();
  });

  it('shows for a move by router.push that calls startNavProgress()', () => {
    render(<NavEffects />);
    act(() => startNavProgress());
    expect(bar().dataset.busy).toBe('true');
  });
});

// council r100-n0: the support inbox's row click and filters (and other buttons' moves) went by a
// bare router.push with no bar; navigate() moves and starts the bar, but not for a hash-only move.
describe('navigate()', () => {
  const router = () => ({ push: vi.fn(), replace: vi.fn() });

  it('moves with push (or replace) and shows the bar for another screen or another query', () => {
    render(<NavEffects />);
    const r = router();
    act(() => navigate(r, '/app/admin/support/t1'));
    expect(r.push).toHaveBeenCalledWith('/app/admin/support/t1');
    expect(bar().dataset.busy).toBe('true');

    cleanup();
    render(<NavEffects />);
    const q = router();
    act(() => navigate(q, `${window.location.pathname}?category=billing`, { replace: true, scroll: false }));
    expect(q.replace).toHaveBeenCalledWith(`${window.location.pathname}?category=billing`, { scroll: false });
    expect(q.push).not.toHaveBeenCalled();
    expect(bar().dataset.busy).toBe('true');
  });

  it('leaves the bar off when only the hash changes (nothing would end it)', () => {
    render(<NavEffects />);
    const r = router();
    act(() => navigate(r, `${window.location.pathname}${window.location.search}#payments`));
    expect(r.push).toHaveBeenCalledTimes(1);
    expect(bar().dataset.busy).toBeUndefined();
  });
});
