/** A dropdown menu's item stands for the button that opened the menu (a submenu's: up to the first). */
function asOpener(start: Element | null): HTMLElement | null {
  let el = start;
  for (let hop = 0; hop < 4 && el instanceof HTMLElement; hop++) {
    const id = el.closest('[role="menu"]')?.getAttribute('aria-labelledby');
    const button = id ? document.getElementById(id) : null;
    if (!button) break;
    el = button;
  }
  return el instanceof HTMLElement && el !== document.body ? el : null;
}

/**
 * The control the person last pressed or put the focus on (a menu's item: the menu's button) — until
 * they press somewhere that takes no focus. A button disabled while its request runs ("duplicate",
 * "restore", "let's go") loses the focus to <body> on the way, and the window that answers the request
 * (the plan's limit) would have nothing to give it back to (council r17-n0, r21-n0, r22-n1).
 */
let pressed: HTMLElement | null = null;
const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]';
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => (pressed = asOpener(e.target as Element)), true);
  document.addEventListener(
    'pointerdown',
    (e) => (pressed = asOpener(e.target instanceof Element ? e.target.closest(FOCUSABLE) : null)),
    true,
  );
}

/**
 * A window closing as another opens in its place, in the same render (the guest form → the plan's
 * limit, a stage's sheet → the tools): what the closing one would give the focus back to. Kept until
 * the render is over.
 */
let handed: HTMLElement | null = null;
/** The window that handed the focus over, when it said so (it may not show as closed yet). */
let handedFrom: Element | null = null;

/**
 * A dialog, drawer or sheet closes: a window opening in its place now gives the focus back to `el`.
 * `from`, the closing window's content, for one that closes on its own say before the window in its
 * place opens (a sheet's "?" card opening the help panel): the focus is still in it, not yet closed.
 */
export function handFocusOver(el: HTMLElement | null | undefined, from?: Element | null) {
  if (!el?.isConnected) return;
  handed = el;
  handedFrom = from ?? null;
  queueMicrotask(() => {
    if (handed !== el) return;
    handed = null;
    handedFrom = null;
  });
}

/**
 * What a dialog, drawer or panel that opens now gives the focus back to when it closes: the element
 * that has the focus — unless that is an item of a dropdown menu ("edit", "archive", "ask the
 * assistant"), which is gone once the menu closes and would leave the focus on <body>. Then it is the
 * button that opened the menu (a submenu's: up to the first menu's button). Radix names a menu by its
 * button (`aria-labelledby` on the role="menu" content). A window that takes the place of one closing
 * (handFocusOver) gives it back where that one would have; with the focus lost (<body>), the control
 * the person pressed last, if it is still on the page.
 */
export function focusOpener(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const now = asOpener(document.activeElement);
  // the closing window may still be on the page (its exit animation), with the focus inside it
  if (
    handed?.isConnected &&
    (!now || now.closest('[role="dialog"][data-state="closed"]') || handedFrom?.contains(now))
  )
    return handed;
  if (now) return now;
  return pressed?.isConnected ? pressed : null;
}

/**
 * The focus already went somewhere else on purpose as a dialog closed (a row that jumps to its field,
 * another window it opened): not inside the dialog and not lost on <body>. Giving it back to the
 * opener then would take it from there.
 */
export function focusMovedOn(content: HTMLElement | null): boolean {
  const el = document.activeElement;
  return el instanceof HTMLElement && el !== document.body && !content?.contains(el);
}
