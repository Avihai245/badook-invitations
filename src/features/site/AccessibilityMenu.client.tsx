'use client';

import { Accessibility, Minus, Plus, RotateCcw, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Switch } from '@/components/app/Switch';
import { cn } from '@/components/app/utils';
import { useUi } from '@/lib/i18n/client';
import {
  A11Y_EMPTY as EMPTY,
  A11Y_KEY as KEY,
  A11Y_TOGGLES as TOGGLES,
  a11yAttr,
  type A11yPrefs as Prefs,
} from './a11y';

function apply(p: Prefs) {
  const d = document.documentElement;
  if (p.text) d.dataset.a11yText = String(p.text);
  else delete d.dataset.a11yText;
  for (const k of TOGGLES) {
    if (p[k]) d.dataset[a11yAttr(k)] = '';
    else delete d.dataset[a11yAttr(k)];
  }
  window.dispatchEvent(new CustomEvent('a11y:change', { detail: p }));
}

function load(): Prefs {
  try {
    return { ...EMPTY, ...(JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return EMPTY;
  }
}

/**
 * The accessibility menu (site and app): text size, high contrast, highlighted links, a readable
 * font, line spacing, no animations and a large cursor. Each is a `data-a11y-*` attribute on <html>
 * (site.css styles them), kept in localStorage and applied before the first paint by A11Y_BOOT.
 * Its button floats halfway down every page (the corners belong to the support assistant and the
 * cookie notice), at the edge where lines end — left in Hebrew, right in English (at the start it hid
 * the first letters of lines); the menu opens beside it.
 */
export function AccessibilityMenu() {
  const { t } = useUi();
  return <AccessibilityPanel a={t.site.a11y} />;
}

/** The menu's words: the site's, or a guest page's own (in the invitation's languages). */
export interface A11yStrings {
  open: string;
  title: string;
  close: string;
  text: string;
  smaller: string;
  larger: string;
  contrast: string;
  links: string;
  readable: string;
  spacing: string;
  motion: string;
  cursor: string;
  reset: string;
  statement: string;
}

/**
 * The accessibility menu itself, with its words given: the site's pages use AccessibilityMenu; a
 * guest page in another language (the live gallery) passes its own, and opens the statement in a new
 * tab (`newTab`) so the page and what it was uploading stay.
 */
export function AccessibilityPanel({
  a,
  newTab = false,
  place = 'middle',
}: {
  a: A11yStrings;
  newTab?: boolean;
  /**
   * 'middle': halfway down the side (the site: its corners belong to the assistant and the cookie
   * notice); 'corner': the bottom left corner (a guest page whose middle is its content).
   */
  place?: 'middle' | 'corner';
}) {
  const corner = place === 'corner';
  const [open, setOpen] = useState(false);
  const [prefs, setPrefs] = useState<Prefs>(EMPTY);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => setPrefs(load()), []);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('button, [href]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      button.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const update = (next: Prefs) => {
    setPrefs(next);
    apply(next);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // private mode: the settings hold for this page view
    }
  };
  const active = prefs.text > 0 || TOGGLES.some((k) => prefs[k]);

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="a11y-menu"
        aria-label={a.open}
        title={a.open}
        data-testid="a11y-button"
        className={cn(
          'a11y-launcher fixed z-[55] grid size-12 place-items-center rounded-full text-white shadow-[0_10px_28px_-8px_rgba(30,58,138,0.65)] ring-2 ring-white/85 transition-[background-color,scale] hover:scale-105 print:hidden',
          'focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#2563eb]',
          active ? 'bg-[#1d4ed8]' : 'bg-[#1e3a8a] hover:bg-[#1d4ed8]',
          corner
            ? 'bottom-[max(16px,env(safe-area-inset-bottom))] left-3 size-11 sm:left-4'
            : // on a phone: a slim tab against the screen's edge — a 48px circle 12px in sat over the
              // forms' switches, counters and row menus, which line up along that edge. It is the end
              // edge (left in Hebrew, right in English), on a tablet and a computer too: at the start
              // it hid the first letters of lines
              'top-1/2 -translate-y-1/2 max-sm:end-0 max-sm:h-11 max-sm:w-8 max-sm:rounded-e-none max-sm:rounded-s-[14px] max-sm:ring-1 sm:end-4',
          // the seating's full screen is a map from edge to edge: there it sits in the bar on top, which
          // keeps room for it at its end (SeatingScreen: data-fullscreen="seating")
          !corner &&
            '[:root:has([data-fullscreen=seating])_&]:end-2.5 [:root:has([data-fullscreen=seating])_&]:top-1.5 [:root:has([data-fullscreen=seating])_&]:size-9 [:root:has([data-fullscreen=seating])_&]:translate-y-0 [:root:has([data-fullscreen=seating])_&]:rounded-full',
        )}
      >
        <Accessibility aria-hidden className={cn('size-6', !corner && 'max-sm:size-5')} />
      </button>
      {open ? (
        <div
          ref={panel}
          id="a11y-menu"
          role="dialog"
          aria-labelledby="a11y-title"
          className={cn(
            'site-swap fixed z-[56] max-h-[calc(100dvh-24px)] w-[min(300px,calc(100vw-24px))] overflow-y-auto rounded-[16px] border border-line bg-surface p-4 text-ink shadow-[0_24px_60px_-12px_rgba(28,25,23,0.35)]',
            corner ? 'bottom-[72px] left-3' : 'top-1/2 -translate-y-1/2 max-sm:end-3 sm:end-[4.75rem]',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 id="a11y-title" className="text-[16px] font-bold">
              {a.title}
            </h2>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                button.current?.focus();
              }}
              aria-label={a.close}
              className="grid size-8 place-items-center rounded-btn text-muted hover:bg-subtle hover:text-ink"
            >
              <X aria-hidden className="size-4" />
            </button>
          </div>
          <div className="mt-3 flex items-center justify-between gap-3 rounded-card bg-canvas px-3 py-2">
            <span className="text-[14px] font-medium">{a.text}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={a.smaller}
                disabled={prefs.text === 0}
                onClick={() => update({ ...prefs, text: Math.max(0, prefs.text - 1) as Prefs['text'] })}
                className="grid size-8 place-items-center rounded-btn border border-line bg-surface disabled:opacity-40"
              >
                <Minus aria-hidden className="size-4" />
              </button>
              <span className="w-10 text-center text-[13px] font-semibold tabular-nums" aria-live="polite">
                {100 + prefs.text * 15}%
              </span>
              <button
                type="button"
                aria-label={a.larger}
                disabled={prefs.text === 3}
                onClick={() => update({ ...prefs, text: Math.min(3, prefs.text + 1) as Prefs['text'] })}
                className="grid size-8 place-items-center rounded-btn border border-line bg-surface disabled:opacity-40"
              >
                <Plus aria-hidden className="size-4" />
              </button>
            </div>
          </div>
          <ul className="mt-2 flex flex-col">
            {TOGGLES.map((k) => (
              <li key={k} className="flex items-center justify-between gap-3 px-3 py-2">
                <span id={`a11y-${k}`} className="text-[14px]">
                  {a[k]}
                </span>
                <Switch
                  checked={prefs[k]}
                  onCheckedChange={(on) => update({ ...prefs, [k]: on })}
                  label={a[k]}
                  aria-labelledby={`a11y-${k}`}
                />
              </li>
            ))}
          </ul>
          <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3">
            <button
              type="button"
              onClick={() => update(EMPTY)}
              // nothing set → nothing to reset
              disabled={(Object.keys(EMPTY) as (keyof Prefs)[]).every((k) => prefs[k] === EMPTY[k])}
              className="inline-flex items-center gap-1.5 rounded-btn px-2 py-1.5 text-[13px] font-semibold text-muted hover:bg-subtle hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted"
            >
              <RotateCcw aria-hidden className="size-3.5" />
              {a.reset}
            </button>
            <Link
              href="/accessibility"
              onClick={() => setOpen(false)}
              {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
              className="rounded-btn px-2 py-1.5 text-[13px] font-semibold text-brand-deep underline underline-offset-2"
            >
              {a.statement}
            </Link>
          </div>
        </div>
      ) : null}
    </>
  );
}
