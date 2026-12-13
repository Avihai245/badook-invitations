'use client';

import { useEffect, useRef, useState } from 'react';
import { CoreIcon } from '../ui/core-icons';

/** Less than this left to scroll: the end of the invitation, no arrow. */
const END_PX = 48;

/** What a guest presses or types in: the arrow never sits on one (it would take the press). */
const PRESSABLE =
  'a[href], button, input, select, textarea, label, summary, [role="button"], [role="radio"], [role="checkbox"], [role="link"], [contenteditable="true"]';

/**
 * Whether something the guest can press lies under the arrow's spot — at its middle or at its edges,
 * as it would be hit without the arrow (the arrow itself is skipped). The spot is where the arrow
 * stands when shown, whether it is shown now or not.
 */
function pressableUnder(cue: HTMLElement): boolean {
  const r = cue.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  // the shown arrow's box (hidden, it is drawn a little lower and smaller)
  const style = getComputedStyle(cue);
  const size = parseFloat(style.width) || r.width;
  const bottom = window.innerHeight - (parseFloat(style.bottom) || 0);
  const cx = r.left + r.width / 2;
  const cy = bottom - size / 2;
  const half = size / 2 + 6;
  const points: [number, number][] = [
    [cx, cy],
    [cx - half, cy],
    [cx + half, cy],
    [cx, cy - half],
    [cx, Math.min(window.innerHeight - 1, cy + half)],
  ];
  for (const [x, y] of points) {
    const hit = document.elementsFromPoint(x, y).find((el) => el !== cue && !cue.contains(el));
    if (hit?.closest(PRESSABLE)) return true;
  }
  return false;
}

/**
 * The invitation inside a phone frame (the site's sample, the gallery's preview, the editor — <html
 * data-framed>, set by FRAMED_BOOT in ./framed.ts): a phone shows no scrollbar (invitation.css hides
 * it), so this floating arrow says there is more below — and scrolls about a screen down. It stays
 * away while the cover is closed and while the hero's own arrow is on screen, and goes once the end
 * is reached. It also steps aside wherever something the guest presses — a reply's choices, a field,
 * the send button — passes under it, so a press there never scrolls the page instead.
 */
export function FrameScrollCue() {
  const [framed, setFramed] = useState(false);
  const [shown, setShown] = useState(false);
  const [he, setHe] = useState(true);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (!('framed' in root.dataset)) return;
    setFramed(true);
    let heroCueSeen = false;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const locked =
        document.body.classList.contains('locked') || document.body.classList.contains('lb-open');
      const left = root.scrollHeight - window.innerHeight - window.scrollY;
      const cue = button.current;
      const inTheWay = !!cue && pressableUnder(cue);
      setShown(!locked && !heroCueSeen && left > END_PX && !inTheWay);
      setHe(root.lang !== 'en');
    };
    // once a frame at most (a scroll fires many times a frame)
    const update = () => {
      frame ||= requestAnimationFrame(measure);
    };
    const cue = document.querySelector('.hero .cue');
    const seen = new IntersectionObserver(([entry]) => {
      heroCueSeen = !!entry?.isIntersecting;
      update();
    });
    if (cue) seen.observe(cue);
    const resized = new ResizeObserver(update);
    resized.observe(document.body);
    // the cover opening (body.locked goes), the language switching (lang on <html>)
    const changed = new MutationObserver(update);
    changed.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    // a form that opens (a reply's details) moves what is under the arrow without a scroll
    const grown = new MutationObserver(update);
    grown.observe(document.body, { childList: true, subtree: true });
    changed.observe(root, { attributes: true, attributeFilter: ['lang'] });
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      resized.disconnect();
      changed.disconnect();
      grown.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  if (!framed) return null;
  return (
    <button
      ref={button}
      type="button"
      className="frame-cue"
      data-shown={shown ? '' : undefined}
      aria-hidden={!shown}
      tabIndex={shown ? 0 : -1}
      aria-label={he ? 'גללו למטה' : 'Scroll down'}
      onClick={() => window.scrollBy({ top: Math.round(window.innerHeight * 0.8), behavior: 'smooth' })}
    >
      <CoreIcon name="chevron-down" size={22} />
    </button>
  );
}
