/**
 * What a dialog, drawer or panel that opens now gives the focus back to when it closes: the element
 * that has the focus — unless that is an item of a dropdown menu ("edit", "archive", "ask the
 * assistant"), which is gone once the menu closes and would leave the focus on <body>. Then it is the
 * button that opened the menu (a submenu's: up to the first menu's button). Radix names a menu by its
 * button (`aria-labelledby` on the role="menu" content).
 */
export function focusOpener(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  let el = document.activeElement;
  for (let hop = 0; hop < 4 && el instanceof HTMLElement; hop++) {
    const id = el.closest('[role="menu"]')?.getAttribute('aria-labelledby');
    const button = id ? document.getElementById(id) : null;
    if (!button) break;
    el = button;
  }
  return el instanceof HTMLElement && el !== document.body ? el : null;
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
