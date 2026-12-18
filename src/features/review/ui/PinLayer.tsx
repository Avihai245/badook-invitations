'use client';

import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Pin } from '../model';

/**
 * The review's comment pins drawn over the invitation — on the family's review page and in the
 * editor's preview (the same renderer, sections marked with their paths: `sections.<n>`). A pin sits at
 * its spot of its section (x from the reading side, so it follows a mirrored layout), numbered; it is
 * a button (keyboard, screen readers) that opens its comment. Positions are measured from the page
 * and measured again whenever it moves: resizes, fonts, pictures, entrances ending. A pin never
 * reaches past the page's sides (pinBox): near one it turns the other way.
 */

/** Which way a pin reaches from its spot: the reading side's end, or back where that has no room. */
export type PinReach = 'left' | 'right';

export interface PinPlace {
  pin: Pin;
  left: number;
  top: number;
  reach: PinReach;
  /** drawn under its spot (a spot at the page's very top: above it there is no room) */
  below: boolean;
}

/** A pin's box with a little room around it (32px tall, and as wide as a three-digit number). */
export const PIN_ROOM = { width: 44, height: 36 } as const;
/** How far a pin's point keeps from the page's side (its shadow and focus ring stay in view). */
const EDGE = 4;

/** Where a spot of a section is on the page, and the section's direction (null: it isn't shown). */
export function placeOf(
  index: number,
  x: number,
  y: number,
): { left: number; top: number; rtl: boolean } | null {
  const el = document.querySelector<HTMLElement>(`[data-edit-path="sections.${index}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const rtl = getComputedStyle(el).direction === 'rtl';
  const fx = rtl ? 1 - x : x;
  return { left: r.left + window.scrollX + fx * r.width, top: r.top + window.scrollY + y * r.height, rtl };
}

/**
 * How a pin is drawn at a spot so that it never leaves the page — a pin past the side would widen
 * it (a phone then zooms out and the fixed toolbar slides off the screen). It reaches toward the
 * reading side's end as usual; near that side of the page it reaches back the other way; and its
 * point stays on the page whatever the spot (a part wider than the page, a tap on its very edge). At
 * the page's very top it hangs under its spot. Rendering only: the stored spot stays as it is.
 */
export function pinBox(
  spot: { left: number; top: number; rtl: boolean },
  page: number,
): Omit<PinPlace, 'pin'> {
  const w = PIN_ROOM.width;
  const x = Math.min(Math.max(spot.left, EDGE), Math.max(EDGE, page - EDGE));
  const ahead = spot.rtl ? x : page - x;
  const behind = spot.rtl ? page - x : x;
  const flip = ahead < w && behind > ahead;
  const reach: PinReach = spot.rtl !== flip ? 'left' : 'right';
  // a page narrower than two pins: as far in as it goes
  const left = reach === 'left' ? Math.min(page, Math.max(x, w)) : Math.max(0, Math.min(x, page - w));
  return { left, top: spot.top, reach, below: spot.top < PIN_ROOM.height };
}

/** The spot a tap at (clientX, clientY) is on: its section's index and x (from the reading side), y. */
export function spotAt(
  target: Element,
  clientX: number,
  clientY: number,
): { index: number; x: number; y: number } | null {
  const el = target.closest<HTMLElement>('[data-edit-path^="sections."]');
  if (!el) return null;
  // the section itself (its root carries exactly "sections.<n>")
  let root: HTMLElement | null = el;
  while (root && !/^sections\.\d+$/.test(root.dataset.editPath ?? '')) {
    root = root.parentElement?.closest<HTMLElement>('[data-edit-path^="sections."]') ?? null;
  }
  if (!root) return null;
  const index = Number(root.dataset.editPath!.slice(9));
  const r = root.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const rtl = getComputedStyle(root).direction === 'rtl';
  const px = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  const y = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return { index, x: round(rtl ? 1 - px : px), y: round(y) };
}

/** Rows and columns of the spots freeSpot tries (px): a pin's box and a gap. */
const ROW = 44;
const COL = 56;

/**
 * A spot for a comment whose place wasn't tapped (its part picked from the form's list): near the
 * part's top in the middle, below what stays fixed over the page's top (`clearTop`, px from the
 * page's top: the "draft" mark), and clear of the pins already in that part — the next row down,
 * then a column aside — so that each pin can be seen and tapped. `box` is the part on the page (px;
 * `top` from the page's top); `taken` the spots of its pins (x from the reading side, like this one).
 */
export function freeSpot(
  taken: readonly { x: number; y: number }[],
  box: { width: number; height: number; top: number },
  clearTop = 0,
): { x: number; y: number } {
  const { width: w, height: h } = box;
  const first = Math.max(0.08 * h, clearTop - box.top, PIN_ROOM.height);
  const rows: number[] = [];
  for (let top = first; top <= h - 8 && rows.length < 40; top += ROW) rows.push(top);
  // a part shorter than that: its one row, as low as it goes
  if (!rows.length) rows.push(Math.min(first, h));
  const cols = [0];
  for (let k = 1; k * COL <= w / 2 - PIN_ROOM.width; k++) cols.push(k * COL, -k * COL);
  const spots = cols.flatMap((dx) => rows.map((top) => ({ px: w / 2 + dx, top })));
  const free = ({ px, top }: { px: number; top: number }) =>
    taken.every(
      (t) => Math.abs(t.x * w - px) >= PIN_ROOM.width || Math.abs(t.y * h - top) >= PIN_ROOM.height,
    );
  // every spot taken (a crowded part): around again, past the ones before
  const spot = spots.find(free) ?? spots[taken.length % spots.length]!;
  const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  return { x: round(spot.px / w), y: round(spot.top / h) };
}

/** The pins' places on the page, kept current. */
export function usePinPlaces(pins: readonly Pin[], indexOf: (sectionId: string) => number): PinPlace[] {
  const [places, setPlaces] = useState<PinPlace[]>([]);
  const measure = useCallback(() => {
    const next: PinPlace[] = [];
    // the page's width (a phone's 390px): no pin may reach past it
    const page = document.documentElement.clientWidth || window.innerWidth;
    for (const pin of pins) {
      const index = indexOf(pin.sectionId);
      if (index < 0) continue;
      const at = placeOf(index, pin.x, pin.y);
      if (at) next.push({ pin, ...pinBox(at, page) });
    }
    setPlaces((prev) =>
      prev.length === next.length &&
      prev.every(
        (p, i) =>
          p.pin === next[i]!.pin &&
          p.reach === next[i]!.reach &&
          p.below === next[i]!.below &&
          Math.abs(p.left - next[i]!.left) < 0.5 &&
          Math.abs(p.top - next[i]!.top) < 0.5,
      )
        ? prev
        : next,
    );
  }, [pins, indexOf]);

  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    const observer = new ResizeObserver(soon);
    observer.observe(document.body);
    window.addEventListener('resize', soon);
    document.addEventListener('transitionend', soon, true);
    document.addEventListener('animationend', soon, true);
    document.addEventListener('load', soon, true);
    void document.fonts?.ready.then(soon);
    // entrances and pictures still arriving in the first moments
    const timer = window.setInterval(soon, 700);
    const stop = window.setTimeout(() => window.clearInterval(timer), 8_000);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', soon);
      document.removeEventListener('transitionend', soon, true);
      document.removeEventListener('animationend', soon, true);
      document.removeEventListener('load', soon, true);
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [measure]);
  return places;
}

export function PinLayer({
  pins,
  indexOf,
  onPin,
  label,
  pinLabel,
}: {
  pins: readonly Pin[];
  /** a section's index in the document (-1: gone) */
  indexOf: (sectionId: string) => number;
  onPin: (id: string) => void;
  /** the layer's name for screen readers */
  label: string;
  pinLabel: (pin: Pin) => string;
}) {
  const places = usePinPlaces(pins, indexOf);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.body), []);
  if (!host) return null;
  return createPortal(
    // under the invitation's cover while it is up (CoverOverlay makes these inert meanwhile)
    <div
      className="review-pins"
      role="group"
      aria-label={label}
      data-testid="review-pins"
      data-under-cover=""
    >
      {places.map(({ pin, left, top, reach, below }) => (
        <button
          key={pin.id}
          type="button"
          className="review-pin"
          data-status={pin.status}
          data-active={pin.active ? '' : undefined}
          data-pin={pin.number}
          data-reach={reach}
          data-below={below ? '' : undefined}
          aria-label={pinLabel(pin)}
          aria-pressed={pin.active ? true : undefined}
          style={{ left, top }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onPin(pin.id);
          }}
        >
          <span aria-hidden>{pin.number}</span>
        </button>
      ))}
    </div>,
    host,
  );
}

/**
 * The pins' look (inlined where the layer is used: the review page, the editor's preview). The layer
 * spans the page's width and clips what would reach past its sides — a backstop for pinBox: nothing
 * in it can widen the page.
 */
export const PIN_CSS = `
.review-pins{position:absolute;top:0;left:0;width:100%;height:0;overflow-x:clip;overflow-y:visible;z-index:40;pointer-events:none}
.review-pin{position:absolute;transform:translate(0,-100%);pointer-events:auto;display:grid;place-items:center;min-width:32px;height:32px;padding:0 6px;border:2px solid #fff;border-radius:16px 16px 16px 4px;background:#b42318;color:#fff;font:700 14px/1 system-ui,-apple-system,"Segoe UI",Arial,sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.35);cursor:pointer}
.review-pin[data-reach=left]{transform:translate(-100%,-100%);border-radius:16px 16px 4px 16px}
.review-pin[data-below]{transform:translate(0,0);border-radius:4px 16px 16px 16px}
.review-pin[data-reach=left][data-below]{transform:translate(-100%,0);border-radius:16px 4px 16px 16px}
.review-pin[data-status=handled]{background:#57534e;opacity:.85}
.review-pin[data-active]{outline:3px solid #fff;box-shadow:0 0 0 6px #b42318,0 2px 10px rgba(0,0,0,.4);z-index:1}
.review-pin:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}
@media (forced-colors:active){.review-pin{border-color:CanvasText;background:Highlight;color:HighlightText}}
`;
