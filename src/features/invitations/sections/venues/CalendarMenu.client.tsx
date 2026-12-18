'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { CoreIcon } from '../../ui/core-icons';

export interface CalendarLinks {
  google: string;
  outlook: string;
  /** Apple / .ics download (route in P1+, data URL fallback in the kitchen sink) */
  ics: string;
  icsFileName: string;
}

/** A press outside that travels further than this (px) is a scroll or a drag, not a tap. */
const TAP_SLOP = 10;
/** The menu's distance from its button (invitation.css: .dd-menu top / bottom). */
const GAP = 6;
/** Above the sections around the menu (.sec: 2), below the page's fixed controls (40 and up). */
const MENU_LAYER = 30;

/**
 * The part of the screen the menu can show in: the window, narrowed by any box around it that scrolls
 * or clips (the scroll scene's phone frame on a computer).
 */
function visibleBand(el: HTMLElement): { top: number; bottom: number } {
  let top = 0;
  let bottom = window.innerHeight;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowY)) continue;
    const r = p.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return { top, bottom };
}

/** The nearest box around the menu that only clips (a cinematic section's .cine), not one that scrolls. */
function clippingFrame(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if (o === 'auto' || o === 'scroll') return null;
    if (o === 'hidden' || o === 'clip') return p;
  }
  return null;
}

/** "Add to Calendar" dropdown: Google / Apple (.ics) / Outlook (§2.2.5, §9A.4 calendar dropdown). */
export function CalendarMenu({
  label,
  links,
  labels,
}: {
  label: string;
  links: CalendarLinks;
  labels: { google: string; apple: string; outlook: string };
}) {
  const [open, setOpen] = useState(false);
  // opens upward: no room for it below the button (a button low on a phone's screen)
  const [up, setUp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // Where it opens, before it is painted: below its button, or above it when it fits only there; and
  // when it fits neither way, below: a frame that only clips (a cinematic section) lets it show while it
  // is open, and the page scrolls it into view.
  // Open, it hangs over the next part of the page. Every section is its own layer (.sec has a z-index, a
  // cinematic design wraps each section in an isolated .cine), so the footer or the next section covered
  // the menu: a tap on "Apple" or "Outlook" landed on them. While it is open, the positioned layers it
  // sits in are lifted above their neighbours (never lowered: a modal above stays above).
  useLayoutEffect(() => {
    const root = ref.current;
    const button = buttonRef.current;
    const menu = menuRef.current;
    if (!open || !root || !button || !menu) return;
    const lifted: { el: HTMLElement; z: string }[] = [];
    for (let el = root.parentElement; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el);
      // z-index only applies to a positioned element; one without a z-index of its own is lifted too
      if (style.position === 'static') continue;
      const z = Number.parseInt(style.zIndex, 10);
      if (!Number.isNaN(z) && z >= MENU_LAYER) continue;
      lifted.push({ el, z: el.style.zIndex });
      el.style.zIndex = String(MENU_LAYER);
    }
    const need = menu.offsetHeight + GAP;
    const r = button.getBoundingClientRect();
    const band = visibleBand(button);
    const flip = need > band.bottom - r.bottom && need <= r.top - band.top;
    setUp(flip);
    let unclipped: { el: HTMLElement; overflow: string } | null = null;
    if (!flip && need > band.bottom - r.bottom) {
      const frame = clippingFrame(button);
      if (frame && frame.getBoundingClientRect().bottom < r.bottom + need) {
        unclipped = { el: frame, overflow: frame.style.overflow };
        frame.style.overflow = 'visible';
      }
      // (after React has applied the placement)
      requestAnimationFrame(() => menuRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
    }
    return () => {
      for (const { el, z } of lifted) el.style.zIndex = z;
      if (unclipped) unclipped.el.style.overflow = unclipped.overflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => t instanceof Node && !!ref.current?.contains(t);
    // Closed by a tap or a click outside — not by a finger that starts a scroll there (it moves, and the
    // browser cancels its pointer as the page starts to scroll).
    let press: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      press = inside(e.target) ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const onMove = (e: PointerEvent) => {
      if (press?.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > TAP_SLOP)
        press = null;
    };
    const onCancel = () => {
      press = null;
    };
    const onUp = (e: PointerEvent) => {
      if (press?.id === e.pointerId) setOpen(false);
      press = null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointercancel', onCancel);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={open ? (up ? 'dd open up' : 'dd open') : 'dd'} ref={ref}>
      <button
        ref={buttonRef}
        className="btn btn-outline"
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
      >
        <CoreIcon name="calendar-plus" size={18} />
        {label}
      </button>
      <div className="dd-menu" role="menu" id={menuId} ref={menuRef}>
        <a
          href={links.google}
          target="_blank"
          rel="noopener noreferrer"
          role="menuitem"
          data-insight="calendar"
        >
          <CoreIcon name="calendar-plus" size={18} />
          {labels.google}
        </a>
        {/* The file is served to open, not to save: on an iPhone Safari (and WhatsApp's browser) then
            offers "Add to Calendar"; told to download it, it only saved a file. A data: link (the kitchen
            sink, no server) needs the download attribute to get its file name. */}
        <a
          href={links.ics}
          download={links.ics.startsWith('data:') ? links.icsFileName : undefined}
          role="menuitem"
          data-insight="calendar"
        >
          <CoreIcon name="calendar-plus" size={18} />
          {labels.apple}
        </a>
        <a
          href={links.outlook}
          target="_blank"
          rel="noopener noreferrer"
          role="menuitem"
          data-insight="calendar"
        >
          <CoreIcon name="calendar-plus" size={18} />
          {labels.outlook}
        </a>
      </div>
    </div>
  );
}
