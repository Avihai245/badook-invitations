'use client';

import { ChevronDown } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Button } from '@/components/app/Button';
import { observePosters } from '@/features/invitations/app/PosterArtLoader.client';
import { watchReveal } from '../RevealWatcher.client';
import { rowsCss } from './designs-rows';
import { PLACE_KEY } from './home-boot';

/** sessionStorage: how many steps of designs were open, for Back and a reload (as the place, place.ts). */
const stepsKey = () => `${PLACE_KEY}designs:${location.pathname}`;

/** The steps open when the visitor left, if they are coming back; a new visit starts with the first. */
function keptSteps(): number {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (nav?.type === 'back_forward' || nav?.type === 'reload')
      return Math.max(1, Math.trunc(Number(sessionStorage.getItem(stepsKey()))) || 1);
    sessionStorage.removeItem(stepsKey());
  } catch {
    // no storage (a private window)
  }
  return 1;
}

/**
 * The home page's designs, three rows at a time: the rules that hide the rest (designs-rows.ts) and the
 * button that opens three more rows. The grid's HTML carries the first step; the others are added — one
 * pre-rendered fragment of cards (scripts/build-poster-art.tsx, versioned and cached for good) — as the
 * section comes within a screen and a half of the viewport, still hidden, so nothing on screen moves and
 * the button answers at once. Not in the page, they weigh nothing in its HTML, its payload or its
 * hydration; a hidden card's poster is not fetched. `url` is null when the page has every card.
 */
export function DesignsMore({ url, total, label }: { url: string | null; total: number; label: string }) {
  const [steps, setSteps] = useState(1);
  const load = useRef<'idle' | 'loading' | 'done'>('idle');

  const addRest = useCallback(() => {
    const grid = document.getElementById('designs-grid');
    if (!url || !grid || load.current !== 'idle') return;
    load.current = 'loading';
    void fetch(url)
      .then((res) => (res.ok ? res.text() : ''))
      .then((html) => {
        // not there: the button tries again
        load.current = html ? 'done' : 'idle';
        if (!html) return;
        const before = grid.children.length;
        // markup this build rendered from its own designs (a same-origin static file)
        grid.insertAdjacentHTML('beforeend', html);
        for (const card of [...grid.children].slice(before)) watchReveal(card);
        observePosters(grid);
      })
      .catch(() => {
        load.current = 'idle';
      });
  }, [url]);

  useEffect(() => setSteps(keptSteps()), []);

  useEffect(() => {
    const section = document.getElementById('designs');
    if (!section) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        addRest();
      },
      { rootMargin: '150% 0px' },
    );
    io.observe(section);
    return () => io.disconnect();
  }, [addRest]);

  const showMore = (e: MouseEvent) => {
    addRest();
    const next = steps + 1;
    // from the keyboard: on to the first card that opens (the button moves down, and goes at the end)
    const cards = [...(document.getElementById('designs-grid')?.children ?? [])];
    const place = (card: Element) => Number(getComputedStyle(card).order);
    const first =
      e.detail === 0
        ? cards
            .filter((card) => card.getClientRects().length === 0)
            // as they show: a phone puts some of the first cards further on (designs-rows.ts)
            .sort((a, b) => place(a) - place(b))[0]
        : undefined;
    setSteps(next);
    try {
      sessionStorage.setItem(stepsKey(), String(next));
    } catch {
      // no storage: Back starts with the first rows
    }
    if (first) requestAnimationFrame(() => first.querySelector('a')?.focus());
  };

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: rowsCss(steps, total) }} />
      <div id="designs-more" className="mt-10 flex justify-center">
        <Button
          variant="secondary"
          size="lg"
          icon={<ChevronDown />}
          aria-controls="designs-grid"
          onClick={showMore}
        >
          {label}
        </Button>
      </div>
    </>
  );
}
