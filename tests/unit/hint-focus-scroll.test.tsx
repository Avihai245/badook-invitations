// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Hint, HintProvider } from '@/components/app/Hint';

// A button's explanation (components/app/Hint.tsx, a Radix tooltip) on keyboard focus: a Tab to a button
// below the fold scrolls it into view, and Radix closes a tooltip when the page scrolls under it — so
// the explanation the focus opened was gone at once (the admin's "New channel name" at 1440×900). A
// scroll no longer closes it while its trigger has the focus; everything else still does.

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(cleanup);

function page() {
  render(
    <HintProvider>
      <Hint text="What the button does">
        <button type="button">Rename</button>
      </Hint>
      <Hint text="Why it can't be used" disabledText="Only owners can">
        <button type="button" disabled>
          Owners only
        </button>
      </Hint>
      <button type="button">Elsewhere</button>
    </HintProvider>,
  );
}

const tip = () => screen.queryByRole('tooltip');
/** the page scrolls (the browser bringing the focused button into view), as the browser says it */
const scroll = () =>
  act(async () => {
    document.dispatchEvent(new Event('scroll', { bubbles: true }));
  });
/** a keyboard focus (Tab) */
const tabTo = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.keyDown(document.body, { key: 'Tab' });
    el.focus();
  });
};

describe('a hint opened by keyboard focus', () => {
  it('stays when the focus scrolls the page to bring its button into view', async () => {
    page();
    await tabTo(screen.getByRole('button', { name: 'Rename' }));
    expect(tip()?.textContent).toBe('What the button does');
    await scroll();
    expect(tip()?.textContent).toBe('What the button does');
  });

  it('stays on a disabled control’s wrapper too, with its reason', async () => {
    page();
    const wrapper = document.querySelector<HTMLElement>('[data-disabled-hint]')!;
    await tabTo(wrapper);
    await scroll();
    expect(tip()?.textContent).toBe('Only owners can');
  });

  it('still closes on Escape and when the focus leaves', async () => {
    page();
    const button = screen.getByRole('button', { name: 'Rename' });
    await tabTo(button);
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    });
    expect(tip()).toBeNull();

    await tabTo(screen.getByRole('button', { name: 'Elsewhere' }));
    await tabTo(button);
    expect(tip()).not.toBeNull();
    await tabTo(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(tip()).toBeNull();
  });

  it('a scroll still closes one the pointer opened (its button not focused)', async () => {
    page();
    fireEvent.pointerMove(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(tip()).not.toBeNull());
    await scroll();
    expect(tip()).toBeNull();
  });
});
