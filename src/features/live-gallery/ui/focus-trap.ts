/**
 * Tab inside a full-screen viewer (role=dialog, aria-modal): it goes round the viewer's own controls,
 * never to the page hidden behind it. The viewers listen to keydown on the window, so the trap is a
 * function of that event rather than a wrapper component.
 */

/** What Tab can reach inside `root`, in order (a control hidden on a phone, or disabled, is skipped). */
export function tabbables(root: HTMLElement): HTMLElement[] {
  const hidden = (el: HTMLElement) => {
    if (getComputedStyle(el).visibility === 'hidden') return true;
    for (let n: HTMLElement | null = el; n && n !== root; n = n.parentElement)
      if (getComputedStyle(n).display === 'none') return true;
    return false;
  };
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, video[controls], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !hidden(el));
}

/**
 * A Tab keydown: keeps the focus inside `root` — after the last control comes the first, before the
 * first the last, and focus that got outside comes back in. A dialog opened on top of the viewer (a
 * confirmation) keeps its own Tab. True when the key was a Tab (handled).
 */
export function trapTab(e: KeyboardEvent, root: HTMLElement | null): boolean {
  if (e.key !== 'Tab') return false;
  if (!root || e.defaultPrevented) return true;
  const active = document.activeElement;
  const other = active instanceof Element ? active.closest('[role="dialog"], [role="alertdialog"]') : null;
  if (other && other !== root) return true;
  const list = tabbables(root);
  const first = list[0];
  const last = list[list.length - 1];
  if (!first || !last) {
    e.preventDefault();
  } else if (!root.contains(active) || (e.shiftKey && (active === first || active === root))) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
  return true;
}
