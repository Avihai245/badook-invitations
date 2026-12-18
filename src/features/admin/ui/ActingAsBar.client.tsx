'use client';

import { LogOut, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';

const WORDS = {
  he: {
    acting: 'תמיכה מרחוק: אתם בחשבון של',
    exit: 'חזרה לממשק הניהול',
    /** the same button on a phone, where the bar's first line has room for one word */
    exitShort: 'יציאה',
    failed: 'החזרה לממשק הניהול לא הצליחה. נסו שוב.',
  },
  en: {
    acting: 'Remote support: you are in the account of',
    exit: 'Back to the console',
    exitShort: 'Exit',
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

/** An address that may break only after its "@" (and at its hyphens), not in the middle of a name. */
function Address({ email }: { email: string }) {
  const at = email.indexOf('@');
  if (at < 0) return email;
  return (
    <>
      {email.slice(0, at + 1)}
      <wbr />
      {email.slice(at + 1)}
    </>
  );
}

/**
 * On every screen of the app while a staff member is acting as a customer: whose account this is
 * (the whole address — on a phone on a line of its own, under the words, with the way back beside
 * them as one word), and the way back (which records the end).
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
      <div className="mx-auto flex max-w-[1100px] flex-wrap items-center justify-center gap-x-2 gap-y-0.5 py-1.5">
        <ShieldAlert aria-hidden className="size-4 shrink-0" />
        <p className="min-w-0 max-sm:flex-1">{w.acting}</p>
        {/* a phone: the address on its own line under the words (a 36-letter one fits a 390px screen
            whole), broken only when longer than the line — after its "@", at a hyphen, else anywhere */}
        <bdi
          data-testid="acting-as-who"
          className="min-w-0 font-bold [overflow-wrap:anywhere] max-sm:order-last max-sm:basis-full max-sm:ps-6"
        >
          <Address email={who} />
        </bdi>
        <button
          type="button"
          onClick={() => void exit()}
          disabled={busy}
          data-testid="acting-as-exit"
          className="ms-1 flex shrink-0 items-center gap-1 rounded-lg bg-white/15 px-2 py-1 font-semibold hover:bg-white/25 disabled:opacity-60"
        >
          <LogOut aria-hidden className="icon-dir size-3.5" />
          <span className="max-sm:hidden">{w.exit}</span>
          <span className="sm:hidden">{w.exitShort}</span>
        </button>
      </div>
    </div>
  );
}
