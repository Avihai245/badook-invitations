'use client';

import { useEffect } from 'react';
import { SECTION_JUMP_ATTR } from './home-boot';
import { keepHomePlace } from './place';

/** Takes the attribute off once a frame has been drawn with it, so each section's real size is kept. */
function release() {
  const root = document.documentElement;
  // the size a section keeps (contain-intrinsic-size: auto) is recorded when a frame is drawn
  requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute(SECTION_JUMP_ATTR)));
}

/**
 * Links to the home page's sections (#pricing) land on them. The sections below the first screen are
 * laid out only near the screen, the others by an estimate (site.css .site-deferred), so a jump landed
 * where the estimates put the section, and it slid away as the ones above took their real size. While
 * the browser jumps, every section is laid out (SECTION_JUMP_ATTR), and each keeps its size after.
 * An address that comes with a #section gets the attribute in <head> (home-boot.ts) until it loads.
 * The page opens at its top; the visitor's place is kept for Back after a link, and a #section reached
 * once its section is in (place.ts).
 */
export function SectionJump() {
  useEffect(() => keepHomePlace(), []);
  useEffect(() => {
    if (document.documentElement.hasAttribute(SECTION_JUMP_ATTR)) {
      if (document.readyState === 'complete') release();
      else window.addEventListener('load', release, { once: true });
    }
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target instanceof Element ? e.target.closest('a[href*="#"]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.hash.length < 2) return;
      // this page only: another page is a new load, which <head> takes care of
      if (
        link.origin !== location.origin ||
        link.pathname !== location.pathname ||
        link.search !== location.search
      )
        return;
      // the sections' ids are plain words, as the hash has them
      const target = document.getElementById(link.hash.slice(1));
      // above the deferred sections (the sample) nothing is estimated: the jump lands there anyway
      if (!target?.closest('.site-deferred')) return;
      document.documentElement.setAttribute(SECTION_JUMP_ATTR, '');
      release();
    };
    document.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('load', release);
      document.removeEventListener('click', onClick);
    };
  }, []);
  return null;
}
