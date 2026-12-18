'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { CoreIcon } from '../../ui/core-icons';

export interface CalendarLinks {
  google: string;
  outlook: string;
  /** Apple / .ics download (route in P1+, data URL fallback in the kitchen sink) */
  ics: string;
  icsFileName: string;
}

/** Above the sections around the menu (.sec: 2), below the page's fixed controls (40 and up). */
const MENU_LAYER = 30;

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
  /** the menu opens above the button (no room below it in its section's frame) */
  const [up, setUp] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // Open, the menu hangs over the next part of the page. Every section is its own layer (.sec has a
  // z-index, a cinematic design wraps each section in an isolated .cine), so the footer or the next
  // section, later on the page, covered the menu: a tap on "Apple" or "Outlook" landed on them. While
  // it is open, the positioned layers it sits in are lifted above their neighbours (never lowered: a
  // modal above stays above).
  useEffect(() => {
    if (!open || !ref.current) return;
    const lifted: { el: HTMLElement; z: string }[] = [];
    for (let el = ref.current.parentElement; el && el !== document.body; el = el.parentElement) {
      const style = getComputedStyle(el);
      // z-index only applies to a positioned element; one without a z-index of its own is lifted too
      if (style.position === 'static') continue;
      const z = Number.parseInt(style.zIndex, 10);
      if (!Number.isNaN(z) && z >= MENU_LAYER) continue;
      lifted.push({ el, z: el.style.zIndex });
      el.style.zIndex = String(MENU_LAYER);
    }
    // A frame that clips what goes past it (a cinematic section's .cine) cut the menu off below:
    // then it opens upward, when it fits there; else the frame lets it show while it is open.
    const menu = ref.current.querySelector<HTMLElement>('.dd-menu');
    let unclipped: { el: HTMLElement; overflow: string } | null = null;
    let frame: HTMLElement | null = null;
    for (let el = ref.current.parentElement; el && el !== document.body; el = el.parentElement) {
      const o = getComputedStyle(el);
      if (o.overflowY !== 'visible' || o.overflowX !== 'visible') {
        frame = el;
        break;
      }
    }
    if (menu && frame) {
      const box = frame.getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      const button = ref.current.getBoundingClientRect();
      if (m.bottom > box.bottom) {
        const gap = m.top - button.bottom;
        if (button.top - gap - m.height >= box.top) setUp(true);
        else {
          unclipped = { el: frame, overflow: frame.style.overflow };
          frame.style.overflow = 'visible';
        }
      }
    }
    return () => {
      for (const { el, z } of lifted) el.style.zIndex = z;
      if (unclipped) unclipped.el.style.overflow = unclipped.overflow;
      setUp(false);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className={['dd', open && 'open', open && up && 'up'].filter(Boolean).join(' ')} ref={ref}>
      <button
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
      <div className="dd-menu" role="menu" id={menuId}>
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
