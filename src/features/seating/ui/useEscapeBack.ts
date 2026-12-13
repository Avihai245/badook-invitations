'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** Keys typed into a field are the field's (Esc, undo). */
export const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

/**
 * Whether an Esc is the screen's own to step back with: nothing in front of the screen took it — a
 * "?" card, an ⓘ, a menu or a dialog (Radix closes them on Esc and marks the key handled), the map's
 * own table (which marks it the same way) — and it wasn't typed into a field or pressed somewhere
 * else on the page, like the help panel (outside `root`; with nothing focused the key comes from
 * <body>, which is the screen's).
 */
export function isEscapeBack(e: KeyboardEvent, root: HTMLElement | null): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || isTyping(e.target)) return false;
  const target = e.target;
  return !(target instanceof Node) || target === document.body || !root || root.contains(target);
}

/**
 * Esc steps the screen back one step per press (`back`: the step for the screen as it is now). Heard
 * last — on window, as the key bubbles — so a layer that closes on this Esc (a "?" card, say) has
 * already closed and said so, and the same press doesn't also leave full screen or drop the table.
 */
export function useEscapeBack(root: RefObject<HTMLElement | null>, back: () => void) {
  const backRef = useRef(back);
  useEffect(() => {
    backRef.current = back;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEscapeBack(e, root.current)) backRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [root]);
}
