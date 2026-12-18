// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { focusOpener, handFocusOver } from '@/components/app/opener';

// A window that closes on its own say right before another opens in its place (the editor's sections
// sheet, whose "?" card opens the help panel): the focus is still in it, and it still shows as open.
// The window that opens must give the focus back to the sheet's opener, not to the card's button,
// which is gone with the sheet (council r83-n0).

afterEach(() => {
  document.body.innerHTML = '';
});

function setup() {
  document.body.innerHTML = `
    <button id="opener">edit</button>
    <div role="dialog" data-state="open" id="sheet"><button id="card">in the guide</button></div>
    <div role="dialog" data-state="open" id="other"><button id="else">other</button></div>`;
  const el = (id: string) => document.getElementById(id) as HTMLElement;
  return { opener: el('opener'), sheet: el('sheet'), card: el('card'), other: el('else') };
}

describe('handFocusOver with the closing window', () => {
  it('a window opening in its place gives the focus back to the sheet’s opener', () => {
    const { opener, sheet, card } = setup();
    card.focus();
    handFocusOver(opener, sheet);
    expect(focusOpener()).toBe(opener);
  });

  it('without the window, an open one keeps the focused control (as before)', () => {
    const { opener, card } = setup();
    card.focus();
    handFocusOver(opener);
    expect(focusOpener()).toBe(card);
  });

  it('the focus in another window is not taken over', () => {
    const { opener, sheet, other } = setup();
    other.focus();
    handFocusOver(opener, sheet);
    expect(focusOpener()).toBe(other);
  });

  it('lasts until the render is over (a microtask)', async () => {
    const { opener, sheet, card } = setup();
    card.focus();
    handFocusOver(opener, sheet);
    await Promise.resolve();
    expect(focusOpener()).toBe(card);
  });
});
