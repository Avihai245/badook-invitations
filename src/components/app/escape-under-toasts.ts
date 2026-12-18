import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

/**
 * `onKeyDown` for a window's content (Dialog, Drawer): it closes on an Escape that a toast over it
 * took. Every toast is a Radix layer, the newest, and Radix gives Escape to the newest layer only — the
 * toast closed and the window stayed. An Escape the window itself, or a layer in it (a menu, a select),
 * took is marked handled and left alone. A window that keeps its own state (no `open`) is left alone.
 *
 * A module of its own, not in Toast.tsx: the dialog is reached from the public pages, which must not
 * load the toasts (see tests/unit/public-css-sources.test.ts).
 */
export function escapeUnderToasts(open: boolean | undefined, onOpenChange?: (open: boolean) => void) {
  return (event: ReactKeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || open === undefined || !onOpenChange) return;
    event.preventDefault();
    onOpenChange(false);
  };
}
