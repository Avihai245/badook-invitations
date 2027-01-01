/**
 * An invitation just made opens, on a phone, on the invitation itself rather than on the form (EditorShell):
 * the host has answered three screens of questions, and what they came for is to see it. Passed through this
 * tab's storage, not the address, so a reload or a shared link opens the editor as usual.
 */
const KEY = 'badook:just-made';

export function noteJustMade(id: string): void {
  try {
    window.sessionStorage.setItem(KEY, id);
  } catch {
    // storage off: the editor opens on the form
  }
}

/** Whether this is the invitation just made — once. */
export function takeJustMade(id: string): boolean {
  try {
    const made = window.sessionStorage.getItem(KEY);
    if (made !== null) window.sessionStorage.removeItem(KEY);
    return made === id;
  } catch {
    return false;
  }
}
