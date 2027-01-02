'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

/**
 * What every move between the app's screens does, whatever started it:
 * - the new screen starts at its top (the router keeps the window's scroll when the next screen's top
 *   is already on screen, or while a loading skeleton stands in) — not for a hash, nor for a change of
 *   the query alone (a tab, a dialog's ?param), nor for Back and Forward (the screen as it was left);
 * - a thin bar at the top of the window the moment an internal link is clicked (or a screen calls
 *   startNavProgress() before its own router.push), until the next screen is there, so a click always
 *   shows it was heard (a server-rendered screen can take a moment).
 */

const NAV_START = 'badook:nav-start';

/** For a move that isn't a link (a button's router.push): the bar shows as it does for a link. */
export function startNavProgress() {
  window.dispatchEvent(new Event(NAV_START));
}

type Router = {
  push(href: string, options?: { scroll?: boolean }): void;
  replace(href: string, options?: { scroll?: boolean }): void;
};

/**
 * A button's (or a row's, or a filter's) move to another screen: the top bar shows at once, as it does
 * for a link — not when only the hash changes (the router doesn't fetch then, so nothing would end it).
 */
export function navigate(router: Router, href: string, options?: { replace?: boolean; scroll?: boolean }) {
  const url = new URL(href, window.location.href);
  if (url.pathname !== window.location.pathname || url.search !== window.location.search) startNavProgress();
  const move = options?.replace ? router.replace : router.push;
  if (options?.scroll === undefined) move.call(router, href);
  else move.call(router, href, { scroll: options.scroll });
}

export function NavEffects() {
  const path = usePathname();
  const search = useSearchParams();
  const [busy, setBusy] = useState(false);
  const first = useRef(true);
  const timer = useRef<number | null>(null);

  // Back and Forward (the browser's buttons, a swipe): the screen comes back where the host left it,
  // as the router restores it. Only a move forward starts at the top.
  const restoring = useRef(false);
  useEffect(() => {
    const onPop = () => {
      restoring.current = true;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // a new screen: at its top, and the bar done
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    if (!window.location.hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [path]);
  useEffect(() => {
    setBusy(false);
    if (timer.current) window.clearTimeout(timer.current);
    // a Back that changed only the query: nothing left to restore
    restoring.current = false;
  }, [path, search]);

  // an internal link clicked (the plain way: no new tab, no download, no modifier key). Heard on the
  // way down (capture): Next's <Link> cancels the click's default before it bubbles up to the document,
  // so a listener on the way up never saw a link's click. A link that does something else with its
  // click (data-no-progress) is left out.
  useEffect(() => {
    const start = () => {
      setBusy(true);
      if (timer.current) window.clearTimeout(timer.current);
      // never stuck: a navigation that went nowhere (an error page, a cancelled click)
      timer.current = window.setTimeout(() => setBusy(false), 12_000);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]');
      if (!(a instanceof HTMLAnchorElement)) return;
      if (a.target && a.target !== '_self') return;
      if (a.hasAttribute('download') || a.closest('[data-no-progress]')) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      start();
    };
    document.addEventListener('click', onClick, true);
    window.addEventListener(NAV_START, start);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener(NAV_START, start);
    };
  }, []);

  return (
    <div
      aria-hidden
      data-testid="nav-progress"
      data-busy={busy || undefined}
      className="nav-progress pointer-events-none fixed inset-x-0 top-0 z-[90] h-[3px]"
    >
      <span className="block h-full bg-brand" />
    </div>
  );
}
