import { SECRET_PARAMS, areaOf, cleanUrl, recordable } from './privacy';

/**
 * Microsoft Clarity in the browser: loaded once, after the visitor allowed it. Clarity follows the app's
 * moves between screens by itself; this keeps it away from the pages that are never recorded (privacy.ts)
 * and cleans what it reads of addresses, which its masking doesn't cover: the page's own, the page before
 * and the links that are clicked.
 */

type Call = unknown[];
/** Clarity's global: a queue until its script runs, the script itself (with its version, `v`) after. */
type Clarity = ((...args: Call) => void) & { q?: Call[]; v?: string };
type ClarityWindow = Window & { clarity?: Clarity };

const w = () => window as ClarityWindow;
let loaded = false;
let paused = false;
let timers: number[] = [];

/** Clarity's queue, adding to the project's settings (its first call, "start") what must always hold. */
function queue(): Clarity {
  const call: Clarity = (...args) => {
    const [method, settings] = args;
    if (method === 'start' && settings && typeof settings === 'object') {
      const { drop } = settings as { drop?: unknown };
      args[1] = {
        ...settings,
        // everything is masked unless the page says otherwise (data-clarity-unmask)
        content: false,
        drop: [...new Set([...(Array.isArray(drop) ? (drop as string[]) : []), ...SECRET_PARAMS])],
      };
    }
    (call.q ??= []).push(args);
  };
  return call;
}

/** Only a running Clarity is told to stop: a queued "stop" would run right after its next start. */
function stopNow() {
  if (w().clarity?.v) w().clarity!('stop');
}

function pause() {
  paused = true;
  stopNow();
  // it may be between two pages (it restarts 250 ms after a move) or still loading
  timers.forEach((t) => window.clearTimeout(t));
  timers = [400, 1500, 5000].map((ms) =>
    window.setTimeout(() => {
      if (paused) stopNow();
    }, ms),
  );
}

/** Before the address changes to a page that is never recorded: Clarity stops while still on this one. */
function guardMoves() {
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method];
    history[method] = function (this: History, ...args: Parameters<History['pushState']>) {
      const to = args[2];
      if (to != null && !recordable(new URL(String(to), location.href).pathname)) pause();
      return original.apply(this, args);
    };
  }
  window.addEventListener('popstate', () => {
    if (!recordable(location.pathname)) pause();
  });
}

/**
 * Clarity notes the address of a clicked link as it is. While it reads a link to a phone, a WhatsApp chat
 * or a personal page (it listens on the document, after the window and before the page's elements), the
 * link's `href` property is the clean one; the attribute, which the browser follows, never changes.
 */
function guardLinks() {
  const restore = new Set<HTMLAnchorElement>();
  for (const type of ['click', 'contextmenu'] as const) {
    window.addEventListener(
      type,
      (e) => {
        const a = (e.target as Element | null)?.closest?.('a[href]');
        if (!(a instanceof HTMLAnchorElement)) return;
        const clean = cleanUrl(a.href, location.href);
        if (clean === a.href) return;
        Object.defineProperty(a, 'href', { configurable: true, get: () => clean });
        restore.add(a);
      },
      true,
    );
    document.documentElement.addEventListener(
      type,
      () => {
        restore.forEach((a) => delete (a as { href?: string }).href);
        restore.clear();
      },
      true,
    );
  }
}

function guardReferrer() {
  const clean = document.referrer && cleanUrl(document.referrer, location.href);
  Object.defineProperty(document, 'referrer', { configurable: true, get: () => clean });
}

/** The visitor allowed recording and this page is on screen (again): start, go on, or stay away. */
export function record(projectId: string): void {
  // a page inside another of our pages (a preview) is part of that page's recording
  if (window.top !== window) return;
  if (!recordable(location.pathname)) {
    if (loaded) pause();
    return;
  }
  if (!loaded) {
    loaded = true;
    guardReferrer();
    guardMoves();
    guardLinks();
    w().clarity = queue();
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}`;
    document.head.append(script);
    // cookies for telling a visit's pages apart, none for advertising
    w().clarity!('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
  } else if (paused) {
    paused = false;
    timers.forEach((t) => window.clearTimeout(t));
    if (!w().clarity?.v) w().clarity?.('start', {});
  }
  w().clarity?.('set', 'area', areaOf(location.pathname));
  w().clarity?.('set', 'language', document.documentElement.lang);
}

export const isRecording = (): boolean => loaded;
