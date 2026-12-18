import { PLACE_KEY, SECTION_JUMP_ATTR } from './home-boot';

/**
 * Where the visitor is on the home page — kept for Back and a reload (council r1-n0) — and the
 * #section an address names (m3-d1). The sections below the sample stream in after the first screens
 * (<Suspense> in HomePage), hidden until React reveals them, and most of the designs' cards come later
 * still (DesignsMore). On a fast load the browser restores the place, or jumps to the #section, while
 * the page is only the first screens: it stops at the most it can scroll (the sample), or at the top,
 * and does not try again. So the page does it once the sections are in.
 */

/** How long a place, or a #section, is waited for. */
export const PLACE_WAIT_MS = 8000;
const POLL_MS = 50;

/** A place on the page: the section at the window's top (its order on the page) and how far into it. */
export interface Spot {
  index: number;
  offset: number;
}

/** The page's sections in order, the footer last. */
export function homeSections(doc: Document): HTMLElement[] {
  return [...doc.querySelectorAll<HTMLElement>('main > section, main ~ footer')];
}

/** Every part streamed after the first screens is in (no <Suspense> boundary still waits for its content). */
export function streamedIn(doc: Document): boolean {
  return !doc.querySelector('template[id^="B:"]');
}

/** Where the window is now. */
export function spotNow(doc: Document): Spot | null {
  const all = homeSections(doc);
  for (let index = 0; index < all.length; index++) {
    const r = all[index]!.getBoundingClientRect();
    if (r.bottom > 0) return { index, offset: Math.max(0, Math.round(-r.top)) };
  }
  return null;
}

function readSpot(win: Window, key: string): Spot | null {
  try {
    const v = JSON.parse(win.sessionStorage.getItem(key) ?? 'null') as Partial<Spot> | null;
    return v && Number.isInteger(v.index) && Number.isFinite(v.offset)
      ? { index: v.index!, offset: v.offset! }
      : null;
  } catch {
    return null;
  }
}

/** Moves the window with every section laid out at its real size (site.css), each keeping it after. */
function jump(win: Window, move: () => void) {
  const root = win.document.documentElement;
  root.setAttribute(SECTION_JUMP_ATTR, '');
  move();
  win.requestAnimationFrame(() => win.requestAnimationFrame(() => root.removeAttribute(SECTION_JUMP_ATTR)));
}

/** Back to a place. True once there; false while its section is not as tall as it was yet. */
function goToSpot(win: Window, spot: Spot): boolean {
  const doc = win.document;
  if (!streamedIn(doc)) return false;
  let there = true;
  jump(win, () => {
    const el = homeSections(doc)[spot.index];
    // the page changed meanwhile: nothing to go back to
    if (!el) return;
    const top = el.getBoundingClientRect().top + win.scrollY;
    const max = Math.max(0, doc.documentElement.scrollHeight - win.innerHeight);
    // the designs' cards not in yet: as near as it gets, which brings them in
    there = spot.offset <= el.offsetHeight && top + spot.offset <= max + 1;
    win.scrollTo({ top: Math.min(top + spot.offset, max), behavior: 'instant' });
  });
  return there;
}

/** To the #section. True once it is there (or was already); false while its section is still coming. */
function goToId(win: Window, id: string): boolean {
  const doc = win.document;
  const el = doc.getElementById(id);
  // hidden until its section is revealed: no box to go to yet
  if (!el || el.getClientRects().length === 0 || !streamedIn(doc)) return false;
  const margin = parseFloat(win.getComputedStyle(el).scrollMarginTop) || 0;
  // the browser got there itself (a slower load)
  if (Math.abs(el.getBoundingClientRect().top - margin) <= 2) return true;
  jump(win, () => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  return true;
}

/**
 * Tries `go` until it answers true, the visitor takes over (a wheel, a touch, a key, a press) or
 * PLACE_WAIT_MS pass; then `done`. Answers a function that stops it.
 */
function keepTrying(win: Window, go: () => boolean, done: () => void): () => void {
  const until = Date.now() + PLACE_WAIT_MS;
  const INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let over = false;
  const stop = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    for (const type of INPUT) win.removeEventListener(type, stop, true);
    done();
  };
  for (const type of INPUT) win.addEventListener(type, stop, { capture: true, passive: true });
  const tick = () => {
    if (over) return;
    if (go() || Date.now() >= until) return stop();
    timer = setTimeout(tick, POLL_MS);
  };
  tick();
  return stop;
}

/**
 * The home page keeps the visitor's place (this tab's sessionStorage, as they scroll and as they
 * leave) and, coming back to it (Back, Forward, a reload), returns them there once the sections are in;
 * an address with a #section lands on it once that section is in. Answers the cleanup.
 */
export function keepHomePlace(win: Window = window): () => void {
  const doc = win.document;
  const key = PLACE_KEY + win.location.pathname;
  const nav = (win.performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type;
  // as browsers do: coming back restores the place, not the #section
  const back = nav === 'back_forward' || nav === 'reload';
  const spot = back ? readSpot(win, key) : null;
  const id = win.location.hash.length > 1 ? decodeURIComponent(win.location.hash.slice(1)) : '';

  // the place is kept once the page is whole, and not while the page is still taking the visitor back
  let returning = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    timer = undefined;
    if (returning || !streamedIn(doc)) return;
    const now = spotNow(doc);
    try {
      if (now) win.sessionStorage.setItem(key, JSON.stringify(now));
    } catch {
      // no storage (a private window): Back starts where the browser puts it
    }
  };
  const onScroll = () => {
    timer ??= setTimeout(save, 200);
  };
  const onHidden = () => {
    if (doc.visibilityState === 'hidden') save();
  };
  win.addEventListener('scroll', onScroll, { passive: true });
  win.addEventListener('pagehide', save);
  doc.addEventListener('visibilitychange', onHidden);

  let stop: (() => void) | null = null;
  if (spot || id) {
    returning = true;
    stop = keepTrying(
      win,
      () => (spot ? goToSpot(win, spot) : goToId(win, id)),
      () => {
        returning = false;
        // the head script left the browser's own restoring out of it (home-boot.ts): back to it, for
        // the page's own #section steps
        if (win.history.scrollRestoration === 'manual') win.history.scrollRestoration = 'auto';
      },
    );
  }
  return () => {
    stop?.();
    clearTimeout(timer);
    win.removeEventListener('scroll', onScroll);
    win.removeEventListener('pagehide', save);
    doc.removeEventListener('visibilitychange', onHidden);
  };
}
