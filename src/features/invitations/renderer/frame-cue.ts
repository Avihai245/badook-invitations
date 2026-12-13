/**
 * Where the frame's "scroll down" arrow (FrameScrollCue.client.tsx) may stand: never over something a
 * guest presses or types in — the arrow would take the press, and scroll the page instead of answering,
 * opening the map or following the link. Plain functions of the DOM (no React), so they can be tested.
 */

/** What a guest presses or types in. */
export const PRESSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, label, summary, [role="button"], [role="radio"], [role="checkbox"], [role="link"], [contenteditable="true"]';

/** Typed into rather than pressed: a press passed on to one of these gives it the focus. */
const TYPED =
  'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"], [type="image"], [type="file"]), select, textarea, [contenteditable="true"]';

/** Around the arrow's circle: its 6px ring (invitation.css, .frame-cue) and 2px of air. */
const RING = 8;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The box the arrow covers when it is shown, its ring included — whether it is shown now or not
 * (hidden, it is drawn a little lower and smaller, so its own box is not where it stands).
 */
export function cueBox(cue: HTMLElement): Box | null {
  const r = cue.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const style = getComputedStyle(cue);
  const size = parseFloat(style.width) || r.width;
  const bottom = window.innerHeight - (parseFloat(style.bottom) || 0);
  const cx = r.left + r.width / 2;
  return {
    left: cx - size / 2 - RING,
    right: cx + size / 2 + RING,
    top: bottom - size - RING,
    bottom: bottom + RING,
  };
}

/** What a press at (x, y) lands on, the arrow left out. */
function hitAt(cue: HTMLElement, x: number, y: number): Element | undefined {
  return document.elementsFromPoint(x, y).find((el) => el !== cue && !cue.contains(el));
}

/**
 * Whether something the guest can press lies under the arrow: the boxes of every one of them (a
 * link's lines one by one) against the arrow's whole box — not a few points of it, which a short link
 * or two buttons with a gap at the middle slipped between — and where one meets it, a hit test inside
 * the overlap (its middle and its corners) confirms that a press there would reach it: not clipped
 * away by a closed panel, hidden, or under something else. Hit tests run only where boxes meet, so it
 * stays cheap enough for every frame of a scroll.
 */
export function pressableUnder(cue: HTMLElement, pressables: Iterable<Element>): boolean {
  const box = cueBox(cue);
  if (!box) return false;
  const floor = Math.min(box.bottom, window.innerHeight);
  for (const el of pressables) {
    if (el === cue || cue.contains(el)) continue;
    for (const r of Array.from(el.getClientRects())) {
      const left = Math.max(r.left, box.left);
      const right = Math.min(r.right, box.right);
      const top = Math.max(r.top, box.top);
      const bottom = Math.min(r.bottom, floor);
      if (right <= left || bottom <= top) continue;
      for (const x of [(left + right) / 2, left + 0.5, right - 0.5])
        for (const y of [(top + bottom) / 2, top + 0.5, bottom - 0.5]) {
          const hit = hitAt(cue, x, y);
          if (hit && el.contains(hit)) return true;
        }
    }
  }
  return false;
}

/**
 * A press on the arrow at (x, y) with something pressable under that very point — it moved there after
 * the arrow last looked (a reveal still settling): the press is that thing's, as if the arrow weren't
 * there — clicked, or focused when it is typed into. Whether it was passed on.
 */
export function pressThrough(cue: HTMLElement, x: number, y: number): boolean {
  const target = hitAt(cue, x, y)?.closest<HTMLElement>(PRESSABLE);
  if (!target) return false;
  if (target.matches(TYPED)) target.focus();
  else target.click();
  return true;
}
