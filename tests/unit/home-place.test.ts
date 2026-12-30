// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PLACE_KEY, SECTION_JUMP_ATTR, homeBoot } from '@/features/site/home/home-boot';
import { PLACE_WAIT_MS, keepHomePlace } from '@/features/site/home/place';

// The home page's sections below the first screens stream in later (<Suspense> in HomePage). Back
// after a link on the page returns the visitor to their place, and an address with a #section lands on
// it, once the sections are in (council r1-n0, m3-d1); a reload or a reopened tab starts at the top.

// A page laid out by hand (jsdom lays nothing out): each section's height, one under the other.
const HEIGHTS = { hero: 800, sample: 600, designs: 1200, pricing: 700, footer: 400 };
let y = 0;
let shown = new Set<string>();
let jumps: number[] = [];
let intoView: string[] = [];

function top(id: string) {
  let at = 0;
  for (const [key, h] of Object.entries(HEIGHTS)) {
    if (key === id) return at;
    at += h;
  }
  throw new Error(id);
}

function layOut(el: HTMLElement) {
  const id = el.id;
  const h = HEIGHTS[id as keyof typeof HEIGHTS];
  el.getBoundingClientRect = () => {
    const t = top(id) - y;
    return { top: t, bottom: t + h, left: 0, right: 1024, width: 1024, height: h, x: 0, y: t } as DOMRect;
  };
  el.getClientRects = () => (shown.has(id) ? [el.getBoundingClientRect()] : []) as unknown as DOMRectList;
  Object.defineProperty(el, 'offsetHeight', { configurable: true, get: () => h });
  el.scrollIntoView = () => {
    intoView.push(id);
    y = top(id);
  };
}

/** The page as it arrives: the first screens, the rest still streaming (a <Suspense> boundary). */
function page() {
  document.body.innerHTML = `<main>
      <section id="hero"></section><section id="sample"></section>
      <template id="B:1"></template>
      <div hidden id="S:1"><section id="designs"></section><section id="pricing"></section></div>
    </main><footer id="footer"></footer>`;
  for (const el of document.querySelectorAll<HTMLElement>('section, footer')) layOut(el);
  shown = new Set(['hero', 'sample', 'footer']);
}

/** React reveals what streamed in: the sections take their place in <main>. */
function streamIn() {
  const main = document.querySelector('main')!;
  const held = document.getElementById('S:1')!;
  document.getElementById('B:1')!.remove();
  main.append(...held.children);
  held.remove();
  shown = new Set(Object.keys(HEIGHTS));
}

function arrive(type: NavigationTimingType, hash = '') {
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ type } as PerformanceNavigationTiming]);
  history.replaceState(null, '', '/' + hash);
}

beforeEach(() => {
  vi.useFakeTimers();
  y = 0;
  jumps = [];
  intoView = [];
  sessionStorage.clear();
  history.scrollRestoration = 'auto';
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
  Object.defineProperty(document.documentElement, 'scrollHeight', {
    configurable: true,
    get: () =>
      [...document.querySelectorAll<HTMLElement>('main > section, main ~ footer')].reduce(
        (s, el) => s + el.offsetHeight,
        0,
      ),
  });
  window.scrollTo = ((opts: ScrollToOptions) => {
    jumps.push(opts.top!);
    y = opts.top!;
  }) as typeof window.scrollTo;
  page();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Back to the home page (r1-n0)', () => {
  it('returns the visitor to where they were once the sections are in', () => {
    // they were 150px into the pricing section when they left
    sessionStorage.setItem(PLACE_KEY + '/', JSON.stringify({ index: 3, offset: 150 }));
    arrive('back_forward');
    const stop = keepHomePlace();

    // the first screens only: no going there yet (it would stop at the sample)
    vi.advanceTimersByTime(500);
    expect(jumps).toEqual([]);

    streamIn();
    vi.advanceTimersByTime(60);
    expect(jumps).toEqual([top('pricing') + 150]);
    // the whole page laid out while it moves, and taken off after
    expect(document.documentElement.hasAttribute(SECTION_JUMP_ATTR)).toBe(true);
    vi.advanceTimersByTime(100);
    expect(document.documentElement.hasAttribute(SECTION_JUMP_ATTR)).toBe(false);

    // there: it does not move the page again
    vi.advanceTimersByTime(PLACE_WAIT_MS);
    expect(jumps).toHaveLength(1);
    stop();
  });

  it('a visitor who scrolls meanwhile keeps their own place', () => {
    sessionStorage.setItem(PLACE_KEY + '/', JSON.stringify({ index: 3, offset: 150 }));
    arrive('back_forward');
    const stop = keepHomePlace();
    window.dispatchEvent(new Event('wheel'));
    streamIn();
    vi.advanceTimersByTime(PLACE_WAIT_MS);
    expect(jumps).toEqual([]);
    stop();
  });

  it('keeps the place only when a link takes the visitor off the page', () => {
    const kept = () => sessionStorage.getItem(PLACE_KEY + '/');
    const leave = () => window.dispatchEvent(new Event('pagehide'));
    arrive('navigate');
    const stop = keepHomePlace();
    document.querySelector('main')!.insertAdjacentHTML('beforeend', '<a href="#x"><b id="in-link"></b></a>');
    const link = document.getElementById('in-link')!;
    y = 900;
    link.click();
    leave();
    // only the first screens: nothing kept (the sections under it are not in yet)
    expect(kept()).toBeNull();

    streamIn();
    y = top('designs') + 40;
    // the tab closed or reloaded, or left after a press elsewhere: nothing kept
    window.dispatchEvent(new Event('pointerdown'));
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(300);
    leave();
    expect(kept()).toBeNull();

    link.click();
    leave();
    expect(JSON.parse(kept()!)).toEqual({ index: 2, offset: 40 });

    // Back to the page the browser kept whole: it is in its place already
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(kept()).toBeNull();
    stop();
  });

  it('a kept place is used once: the tab reopened later starts at the top', () => {
    sessionStorage.setItem(PLACE_KEY + '/', JSON.stringify({ index: 3, offset: 150 }));
    arrive('back_forward');
    streamIn();
    keepHomePlace()();
    expect(jumps).toHaveLength(1);
    keepHomePlace()();
    expect(jumps).toHaveLength(1);
  });

  it('a reload starts at the top, whatever was kept', () => {
    sessionStorage.setItem(PLACE_KEY + '/', JSON.stringify({ index: 3, offset: 150 }));
    arrive('reload', '#pricing');
    new Function(homeBoot('he'))();
    streamIn();
    const stop = keepHomePlace();
    vi.advanceTimersByTime(PLACE_WAIT_MS);
    expect(jumps).toEqual([]);
    expect(intoView).toEqual([]);
    stop();
  });

  it('a new visit starts at the top, whatever was kept', () => {
    sessionStorage.setItem(PLACE_KEY + '/', JSON.stringify({ index: 3, offset: 150 }));
    arrive('navigate');
    const stop = keepHomePlace();
    streamIn();
    vi.advanceTimersByTime(PLACE_WAIT_MS);
    expect(jumps).toEqual([]);
    stop();
  });

  it('a browser that restores the scroll on a reload anyway is taken back to the top, until the visitor scrolls', () => {
    arrive('reload');
    new Function(homeBoot('he'))();
    y = 1700;
    window.dispatchEvent(new Event('scroll'));
    expect(y).toBe(0);
    window.dispatchEvent(new Event('touchstart'));
    y = 300;
    window.dispatchEvent(new Event('scroll'));
    expect(y).toBe(300);
  });

  it('the <head> script leaves the browser’s own restoring out, and drops an old #section', () => {
    const boot = (type: NavigationTimingType) => {
      history.scrollRestoration = 'auto';
      arrive(type, '#pricing');
      new Function(homeBoot('he'))();
      return [history.scrollRestoration, location.hash];
    };
    expect(boot('navigate')).toEqual(['auto', '#pricing']);
    expect(boot('reload')).toEqual(['manual', '']);
    // a tab the phone reopened: nothing kept
    expect(boot('back_forward')).toEqual(['manual', '']);
    sessionStorage.setItem(PLACE_KEY + '/', JSON.stringify({ index: 3, offset: 150 }));
    expect(boot('reload')).toEqual(['manual', '']);
    expect(boot('back_forward')).toEqual(['manual', '#pricing']);

    // the browser’s again once the visitor is on the page (Back between its #sections), and not while
    // it is out of sight, when a phone may drop the page and load it again
    boot('back_forward');
    const stop = keepHomePlace();
    streamIn();
    vi.advanceTimersByTime(60);
    expect(history.scrollRestoration).toBe('manual');
    window.dispatchEvent(new Event('pointerdown'));
    expect(history.scrollRestoration).toBe('auto');
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(history.scrollRestoration).toBe('manual');
    stop();
  });
});

describe('an address with a #section (m3-d1)', () => {
  it('lands on the section once it has streamed in', () => {
    arrive('navigate', '#pricing');
    const stop = keepHomePlace();
    vi.advanceTimersByTime(500);
    expect(intoView).toEqual([]);

    streamIn();
    vi.advanceTimersByTime(60);
    expect(intoView).toEqual(['pricing']);
    expect(y).toBe(top('pricing'));
    vi.advanceTimersByTime(PLACE_WAIT_MS);
    expect(intoView).toEqual(['pricing']);
    stop();
  });

  it('does not move a page the browser already took there', () => {
    streamIn();
    y = top('pricing');
    arrive('navigate', '#pricing');
    const stop = keepHomePlace();
    vi.advanceTimersByTime(PLACE_WAIT_MS);
    expect(intoView).toEqual([]);
    stop();
  });
});
