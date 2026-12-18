'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

/**
 * The invitation's optional client parts, each in a chunk of its own: still rendered on the server
 * (the guest's HTML is the same), but a page downloads the script only of the parts it has — not every
 * template's scroll scene, the gallery and the flip cards for an invitation that has none of them. The
 * section views and InvitationBody import them from here. Only parts below the first screen (or with
 * nothing to show in it): what the guest sees first — the cover and its openings — stays in the page's
 * own chunk, so its markup never waits behind a lazy boundary.
 */
const Driver = dynamic(() => import('./scene/SceneDriver.client').then((m) => m.SceneDriver), { ssr: false });

/** When a guest who only looks gets the scroll scene's driver anyway (ms) — as the live language switch does. */
const DRIVER_AFTER_MS = 8000;
const FIRST_MOVES = ['pointerdown', 'touchstart', 'wheel', 'keydown', 'scroll'] as const;

/**
 * The scroll scene's driver (scene/SceneDriver.client), from the guest's first move: a tap (the cover's
 * included), a touch, the wheel, a key, a scroll — or 8 s after the page has loaded. Until it runs the
 * backdrop is what the server drew, the first picture over the others (`.sc-layer[data-i='0']`), which
 * is all the first screen shows; the driver only moves the pictures as the guest scrolls. It renders
 * nothing, so it isn't rendered on the server, and its chunks (2 scripts, ~25 KB) stay out of the
 * page's first load.
 */
export function SceneDriver() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (on) return;
    const go = () => setOn(true);
    const options = { capture: true, passive: true, once: true } as const;
    for (const type of FIRST_MOVES) window.addEventListener(type, go, options);
    const timer = window.setTimeout(go, DRIVER_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      for (const type of FIRST_MOVES) window.removeEventListener(type, go, options);
    };
  }, [on]);
  return on ? <Driver /> : null;
}
export const SceneCta = dynamic(() => import('./scene/SceneCta.client').then((m) => m.SceneCta));
export const CinematicCover = dynamic(() => import('./cover/Openings.client').then((m) => m.CinematicCover));
export const Gallery = dynamic(() => import('../sections/gallery/Gallery.client').then((m) => m.Gallery));
export const LiveGalleryCard = dynamic(() =>
  import('../sections/live-gallery/LiveGallery.client').then((m) => m.LiveGalleryCard),
);
export const FlipCards = dynamic(() =>
  import('../sections/timeline/FlipCards.client').then((m) => m.FlipCards),
);
export const Reveal = dynamic(() => import('../sections/reveal/Reveal.client').then((m) => m.Reveal));
