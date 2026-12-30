import { PLACE_KEY, SECTION_JUMP_ATTR } from './home-boot';

/**
 * Where the visitor was on the home page — kept for Back after a link on it (council r1-n0) — and the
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
 * The home page opens at its top, a reload and a tab the phone reopens included (home-boot.ts), but for:
 * - Back after a link on the page (a design, the terms): the place they left from, kept in this tab's
 *   sessionStorage as the link takes them off the page and used once, when the sections are in;
 * - an address with a #section, which lands on it once that section is in.
 * Answers the cleanup.
 */
export function keepHomePlace(win: Window = window): () => void {
  const doc = win.document;
  const key = PLACE_KEY + win.location.pathname;
  const nav = (win.performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)
    ?.type;
  const spot = nav === 'back_forward' ? readSpot(win, key) : null;
  const forget = () => {
    try {
      win.sessionStorage.removeItem(key);
    } catch {
      // no storage (a private window): nothing was kept
    }
  };
  // used once: a reopened tab counts as "back" too, and must not find an old place
  forget();
  const id = win.location.hash.length > 1 ? decodeURIComponent(win.location.hash.slice(1)) : '';

  // the place is kept only when a link takes the visitor off the page, and only once the page is whole
  let byLink = false;
  let returning = false;
  const onPress = () => {
    byLink = false;
    // the browser's own restoring, for Back between the page's #sections: only once the visitor is on
    // the page, as a browser given it back right after a load still jumps to the last scroll
    if (!returning && doc.readyState === 'complete') win.history.scrollRestoration = 'auto';
  };
  const onClick = (e: MouseEvent) => {
    byLink = e.target instanceof Element && !!e.target.closest('a[href]');
  };
  // out of sight: the browser may drop the page and load it again, and must not restore its scroll then
  const onHidden = () => {
    if (doc.visibilityState === 'hidden') win.history.scrollRestoration = 'manual';
  };
  const onLeave = () => {
    if (!byLink || !streamedIn(doc)) return;
    const now = spotNow(doc);
    try {
      if (now) win.sessionStorage.setItem(key, JSON.stringify(now));
    } catch {
      // no storage (a private window): Back starts at the top
    }
  };
  // Back to the page as it was left (the browser kept it whole): already in its place
  const onShow = (e: PageTransitionEvent) => {
    if (!e.persisted) return;
    byLink = false;
    forget();
  };
  win.addEventListener('pointerdown', onPress, { capture: true, passive: true });
  win.addEventListener('keydown', onPress, { capture: true, passive: true });
  win.addEventListener('click', onClick, true);
  doc.addEventListener('visibilitychange', onHidden);
  win.addEventListener('pagehide', onLeave);
  win.addEventListener('pageshow', onShow);

  let stop: (() => void) | null = null;
  if (spot || id) {
    returning = true;
    stop = keepTrying(
      win,
      () => (spot ? goToSpot(win, spot) : goToId(win, id)),
      () => {
        returning = false;
      },
    );
  }
  return () => {
    stop?.();
    win.removeEventListener('pointerdown', onPress, true);
    win.removeEventListener('keydown', onPress, true);
    win.removeEventListener('click', onClick, true);
    doc.removeEventListener('visibilitychange', onHidden);
    win.removeEventListener('pagehide', onLeave);
    win.removeEventListener('pageshow', onShow);
  };
}
