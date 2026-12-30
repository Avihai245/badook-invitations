'use client';

import { useEffect, useState } from 'react';

const EVENTS = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;

let engaged = false;
const waiting = new Set<() => void>();

function engage() {
  if (engaged) return;
  engaged = true;
  for (const type of EVENTS) window.removeEventListener(type, engage, true);
  for (const done of waiting) done();
  waiting.clear();
}

/**
 * True once the visitor has done anything on the page (moved the pointer, touched, scrolled, typed):
 * heavy extras below the first screen wait for it instead of competing with the first paint, and a page
 * nobody touches (a crawler, a link preview, a speed test) never loads them. The first screen's own
 * videos don't wait for it: usePageLoaded, and DemoVideo's `atOnce`.
 */
export function useFirstInteraction(): boolean {
  const [now, setNow] = useState(engaged);
  useEffect(() => {
    if (engaged) return setNow(true);
    if (!waiting.size)
      for (const type of EVENTS) window.addEventListener(type, engage, { capture: true, passive: true });
    const done = () => setNow(true);
    waiting.add(done);
    return () => {
      waiting.delete(done);
    };
  }, []);
  return now;
}

/**
 * True once the page has finished loading, or the visitor has done something on it, whichever comes
 * first: the first screen's background player starts by itself, but never ahead of the page.
 */
export function usePageLoaded(): boolean {
  const engaged = useFirstInteraction();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (document.readyState === 'complete') return setLoaded(true);
    const done = () => setLoaded(true);
    window.addEventListener('load', done, { once: true });
    return () => window.removeEventListener('load', done);
  }, []);
  return loaded || engaged;
}
