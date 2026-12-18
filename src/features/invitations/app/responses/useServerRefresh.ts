'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useTransition } from 'react';

/** How often the screen asks the server for new figures while the tab is visible ("live stats"). */
export const REFRESH_MS = 30_000;
/** A refresh whose page hasn't arrived after this is asked again (at most RETRIES times). */
export const RETRY_MS = 4_000;
const RETRIES = 2;

/**
 * A server-rendered screen that keeps itself current: router.refresh() every REFRESH_MS while the tab
 * is visible, and when the host comes back to it. `version` changes with every server render (the
 * moment its figures were computed). A refresh after which it hasn't changed within RETRY_MS is asked
 * again: React can leave a refresh's transition suspended on server data that has already arrived —
 * mostly the first refresh after the page loads — and the new reply would wait for the next tick.
 * Returns the refresh, for the screen's own changes (a reply deleted).
 */
export function useServerRefresh(version: number, everyMs = REFRESH_MS): () => void {
  const router = useRouter();
  const [, start] = useTransition();
  const shown = useRef(version);
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    shown.current = version;
  }, [version]);

  const refresh = useCallback(() => {
    const ask = (attempt: number) => {
      const before = shown.current;
      start(() => router.refresh());
      if (retry.current) clearTimeout(retry.current);
      retry.current = setTimeout(() => {
        retry.current = null;
        if (shown.current !== before || attempt >= RETRIES) return;
        if (document.visibilityState !== 'visible' || !navigator.onLine) return;
        ask(attempt + 1);
      }, RETRY_MS);
    };
    ask(0);
  }, [router]);

  useEffect(() => {
    const tick = () => {
      // offline, a refresh falls back to a full page load — the browser's "no internet" page
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      refresh();
    };
    const timer = window.setInterval(tick, everyMs);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      if (retry.current) clearTimeout(retry.current);
    };
  }, [refresh, everyMs]);

  return refresh;
}
