// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Two parts of the app's moves between screens:
// - IntentLink: the menus' and lists' links are prefetched when the host is about to use them (pointer,
//   finger, keyboard), not all at once as they come into view — 10 to 13 server requests per screen
//   queued in front of the screen the host asked for;
// - NavEffects: Back and Forward bring the screen back where it was left, not at its top.

const prefetch = vi.fn();
const linkProps: Record<string, unknown>[] = [];
vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('next/link', () => ({
  default: (props: Record<string, unknown> & { href: string; children: React.ReactNode }) => {
    linkProps.push(props);
    const { href, children, prefetch: _p, ...rest } = props;
    return (
      <a href={href} {...(rest as object)}>
        {children}
      </a>
    );
  },
}));

const { default: IntentLink } = await import('@/components/app/IntentLink.client');
const { NavEffects } = await import('@/components/app/NavEffects.client');

beforeEach(() => {
  prefetch.mockClear();
  linkProps.length = 0;
});
afterEach(cleanup);

describe('IntentLink', () => {
  it('never prefetches on sight, and once on the pointer, a touch or focus', () => {
    render(<IntentLink href="/app/invitations/abc/guests">guests</IntentLink>);
    expect(linkProps.at(-1)?.prefetch).toBe(false);
    expect(prefetch).not.toHaveBeenCalled();
    const a = screen.getByText('guests');
    fireEvent.mouseEnter(a);
    fireEvent.touchStart(a);
    fireEvent.focus(a);
    expect(prefetch).toHaveBeenCalledOnce();
    expect(prefetch.mock.calls[0]![0]).toBe('/app/invitations/abc/guests');
  });

  it("keeps the caller's own handlers and an explicit prefetch", () => {
    const onMouseEnter = vi.fn();
    render(
      <IntentLink href="/app/billing" prefetch onMouseEnter={onMouseEnter}>
        billing
      </IntentLink>,
    );
    expect(linkProps.at(-1)?.prefetch).toBe(true);
    fireEvent.mouseEnter(screen.getByText('billing'));
    expect(onMouseEnter).toHaveBeenCalledOnce();
    // next/link prefetches it itself: no second request
    expect(prefetch).not.toHaveBeenCalled();
  });

  it('builds the address of a URL object, and leaves other sites alone', () => {
    render(
      <>
        <IntentLink href={{ pathname: '/app/invitations', query: { all: '1' } }}>all</IntentLink>
        <IntentLink href="https://example.com/x">away</IntentLink>
      </>,
    );
    fireEvent.mouseEnter(screen.getByText('all'));
    fireEvent.mouseEnter(screen.getByText('away'));
    expect(prefetch).toHaveBeenCalledOnce();
    expect(prefetch.mock.calls[0]![0]).toBe('/app/invitations?all=1');
  });
});

describe('NavEffects: Back and Forward', () => {
  const scrollTo = vi.fn();
  beforeEach(() => {
    scrollTo.mockClear();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    window.history.replaceState(null, '', '/app/invitations');
  });

  it('a move forward starts at the top; Back leaves the restored position alone', () => {
    const { rerender } = render(<NavEffects />);
    // forward: a new screen
    act(() => window.history.pushState(null, '', '/app/invitations/abc'));
    rerender(<NavEffects />);
    expect(scrollTo).toHaveBeenCalledOnce();
    // Back: the browser's button
    act(() => {
      window.history.replaceState(null, '', '/app/invitations');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    rerender(<NavEffects />);
    expect(scrollTo).toHaveBeenCalledOnce();
    // and the next move forward starts at the top again
    act(() => window.history.pushState(null, '', '/app/billing'));
    rerender(<NavEffects />);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});
