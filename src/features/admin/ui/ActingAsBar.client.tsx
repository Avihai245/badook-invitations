'use client';

import { LogOut, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';

const WORDS = {
  he: {
    acting: 'תמיכה מרחוק: אתם בחשבון של',
    exit: 'חזרה לממשק הניהול',
    failed: 'החזרה לממשק הניהול לא הצליחה. נסו שוב.',
  },
  en: {
    acting: 'Remote support: you are in the account of',
    exit: 'Back to the console',
    failed: "Couldn't go back to the console. Try again.",
  },
};

/**
 * Screens as tall as the window (the editor, the assistant, the side menus) are shorter by the bar
 * while it is there, so that they still fit: --acting-bar-h is its height (ActingAsBar sets it on
 * <html>). Not what lies over the whole window (a full-screen layer covers the bar too).
 */
const FIT =
  '.h-dvh:not(.fixed){height:calc(100dvh - var(--acting-bar-h,0px))}' +
  '.min-h-dvh:not(.fixed){min-height:calc(100dvh - var(--acting-bar-h,0px))}' +
  '@media (width>=64rem){.lg\\:h-dvh:not(.fixed){height:calc(100dvh - var(--acting-bar-h,0px))}}';

/**
 * On every screen of the app while a staff member is acting as a customer: whose account this is
 * (the whole address, on a second line when it doesn't fit), and the way back (which records the end).
 * At the top of the page and in its own room — the page starts below it, so it never covers the
 * screen's own top bar (back, undo, menus) — and first on every screen (each one starts at the top).
 */
export function ActingAsBar({ who }: { who: string }) {
  const { locale } = useUi();
  const w = locale === 'he' ? WORDS.he : WORDS.en;
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el) return;
    const root = document.documentElement;
    const measure = () => root.style.setProperty('--acting-bar-h', `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--acting-bar-h');
    };
  }, []);
  const exit = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/act-as/stop', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json().catch(() => null)) as { redirect?: string } | null;
      window.location.assign(body?.redirect ?? '/app/admin/users');
    } catch {
      // still in the customer's account: say so, and the button is there again
      setBusy(false);
      toast({ title: w.failed, variant: 'danger' });
    }
  };
  return (
    <div
      ref={bar}
      role="status"
      data-testid="acting-as-bar"
      className="bg-[#b4231a] px-3 pt-[env(safe-area-inset-top)] text-[12.5px] leading-[1.4] text-white print:hidden"
    >
      <style>{FIT}</style>
      <div className="mx-auto flex max-w-[1100px] items-center justify-center gap-2 py-1.5">
        <ShieldAlert aria-hidden className="size-4 shrink-0" />
        {/* a phone: the address goes whole to a second line (broken only when longer than the line) */}
        <p className="min-w-0">
          {w.acting} <bdi className="inline-block max-w-full font-bold [overflow-wrap:anywhere]">{who}</bdi>
        </p>
        <button
          type="button"
          onClick={() => void exit()}
          disabled={busy}
          data-testid="acting-as-exit"
          className="ms-1 flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2 py-1 font-semibold hover:bg-white/25 disabled:opacity-60"
        >
          <LogOut aria-hidden className="icon-dir size-3.5" />
          {w.exit}
        </button>
      </div>
    </div>
  );
}
