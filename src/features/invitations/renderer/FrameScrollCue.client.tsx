'use client';

import { useEffect, useRef, useState } from 'react';
import { CoreIcon } from '../ui/core-icons';
import { PRESSABLE, pressThrough, pressableUnder } from './frame-cue';

/** Less than this left to scroll: the end of the invitation, no arrow. */
const END_PX = 48;

/**
 * The invitation inside a phone frame (the site's sample, the gallery's preview, the editor — <html
 * data-framed>, set by FRAMED_BOOT in ./framed.ts): a phone shows no scrollbar (invitation.css hides
 * it), so this floating arrow says there is more below — and scrolls about a screen down. It stays
 * away while the cover is closed and while the hero's own arrow is on screen, and goes once the end
 * is reached. It also steps aside wherever anything the guest presses — a reply's choices, a field,
 * the send button, a venue's map buttons, a short link in the footer — passes under any part of it
 * (./frame-cue.ts), so a press there never scrolls the page instead; and a press that still lands on
 * it over such a thing (one that moved in since it last looked) is passed on to that thing.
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
    // what the guest can press — gathered again only once the page's content has changed
    let pressables: Element[] | null = null;
    const measure = () => {
      frame = 0;
      const locked =
        document.body.classList.contains('locked') || document.body.classList.contains('lb-open');
      const left = root.scrollHeight - window.innerHeight - window.scrollY;
      const cue = button.current;
      const wanted = !locked && !heroCueSeen && left > END_PX;
      // (looked for only where the arrow would show)
      const inTheWay =
        wanted &&
        !!cue &&
        pressableUnder(cue, (pressables ??= Array.from(document.querySelectorAll(PRESSABLE))));
      setShown(wanted && !inTheWay);
      setHe(root.lang !== 'en');
    };
    // once a frame at most (a scroll fires many times a frame)
    const update = () => {
      frame ||= requestAnimationFrame(measure);
    };
    // the hero's own arrow, as the page has it now: switching the language in place (renderer/live)
    // draws the hero again — the arrow watched until then is gone (never "on screen" again), so the new
    // one is watched instead, and only what is said about it counts
    let heroCue: Element | null = null;
    const seen = new IntersectionObserver((entries) => {
      const entry = entries.filter((e) => e.target === heroCue).pop();
      if (!entry) return;
      heroCueSeen = entry.isIntersecting;
      update();
    });
    const watchHeroCue = () => {
      const cue = document.querySelector('.hero .cue');
      if (cue === heroCue) return;
      if (heroCue) seen.unobserve(heroCue);
      heroCue = cue;
      // a new arrow in the old one's place keeps its state until it is measured; none: not on screen
      if (cue) seen.observe(cue);
      else heroCueSeen = false;
    };
    watchHeroCue();
    const resized = new ResizeObserver(update);
    resized.observe(document.body);
    // what changes without a scroll: the cover opening (body.locked goes), a form that opens (a reply's
    // details), a block revealed (it starts rising into place), a question opening, the language
    // switching (lang on <html>)
    const changed = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList')) {
        pressables = null;
        watchHeroCue();
      }
      update();
    });
    changed.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open'],
    });
    changed.observe(root, { attributes: true, attributeFilter: ['lang'] });
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    // a revealed block (the venue's buttons, a reply's choices) looked at again once it has settled
    document.addEventListener('transitionend', update, true);
    document.addEventListener('animationend', update, true);
    update();
    return () => {
      cancelAnimationFrame(frame);
      seen.disconnect();
      resized.disconnect();
      changed.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('transitionend', update, true);
      document.removeEventListener('animationend', update, true);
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
      onClick={(e) => {
        // a press (not the keyboard's Enter) over something pressable is that thing's, and the arrow
        // steps aside
        if (e.detail > 0 && pressThrough(e.currentTarget, e.clientX, e.clientY)) {
          setShown(false);
          return;
        }
        window.scrollBy({ top: Math.round(window.innerHeight * 0.8), behavior: 'smooth' });
      }}
    >
      <CoreIcon name="chevron-down" size={22} />
    </button>
  );
}
