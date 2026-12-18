// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarMenu } from '@/features/invitations/sections/venues/CalendarMenu.client';

// The "Add to calendar" dropdown (venues, when, where, the RSVP thank-you, the save-the-date reveal):
// a finger that starts a scroll outside it doesn't close it — a tap or a click outside does — and it
// opens upward when there is no room for it below its button.

// jsdom has no PointerEvent: a mouse event with the pointer's fields is enough for the handlers
class FakePointerEvent extends MouseEvent {
  pointerId: number;
  pointerType: string;
  constructor(type: string, init: MouseEventInit & { pointerId?: number; pointerType?: string } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
    this.pointerType = init.pointerType ?? 'touch';
  }
}

const LINKS = {
  google: 'https://calendar.google.com/x',
  outlook: 'https://outlook.live.com/x',
  ics: '/i/x/event.ics',
  icsFileName: 'x.ics',
};

function renderMenu() {
  render(
    <CalendarMenu
      label="Add to calendar"
      links={LINKS}
      labels={{ google: 'Google', apple: 'Apple', outlook: 'Outlook' }}
    />,
  );
  const button = screen.getByRole('button', { name: 'Add to calendar' });
  return { button, dd: button.parentElement!, isOpen: () => button.getAttribute('aria-expanded') === 'true' };
}

/** Puts the button at `top` (44px tall) in an 844px-tall window, and gives the menu its 153px. */
function layout(top: number) {
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(844);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('dd-menu') ? 153 : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.tagName === 'BUTTON')
      return { top, bottom: top + 44, left: 120, right: 260, width: 140, height: 44 } as DOMRect;
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
  });
}

beforeEach(() => {
  window.PointerEvent = FakePointerEvent as unknown as typeof PointerEvent;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
    (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0) as unknown as number,
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('closing', () => {
  it('a tap outside closes it; a press inside it does not', () => {
    layout(300);
    const { button, isOpen } = renderMenu();
    fireEvent.click(button);
    expect(isOpen()).toBe(true);
    const item = screen.getByRole('menuitem', { name: 'Apple' });
    fireEvent.pointerDown(item, { clientX: 150, clientY: 360 });
    fireEvent.pointerUp(item, { clientX: 150, clientY: 360 });
    expect(isOpen()).toBe(true);
    fireEvent.pointerDown(document.body, { clientX: 20, clientY: 600 });
    fireEvent.pointerUp(document.body, { clientX: 22, clientY: 603 });
    expect(isOpen()).toBe(false);
  });

  it('a finger that scrolls the page from outside it leaves it open', () => {
    layout(300);
    const { button, isOpen } = renderMenu();
    fireEvent.click(button);
    // the browser takes the touch over for the scroll: the pointer is cancelled
    fireEvent.pointerDown(document.body, { clientX: 20, clientY: 600 });
    fireEvent.pointerMove(document.body, { clientX: 20, clientY: 596 });
    fireEvent.pointerCancel(document.body);
    expect(isOpen()).toBe(true);
    // a drag that ends where it can still be released (a mouse) is not a tap either
    fireEvent.pointerDown(document.body, { clientX: 20, clientY: 600, pointerType: 'mouse' });
    fireEvent.pointerMove(document.body, { clientX: 20, clientY: 560, pointerType: 'mouse' });
    fireEvent.pointerUp(document.body, { clientX: 20, clientY: 560, pointerType: 'mouse' });
    expect(isOpen()).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isOpen()).toBe(false);
  });
});

describe('where it opens', () => {
  it('below its button when there is room', () => {
    layout(300);
    const { button, dd } = renderMenu();
    fireEvent.click(button);
    expect(dd.className).toBe('dd open');
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it('above it when the button is low on the screen (the member’s phone: button at 744 of 844)', () => {
    layout(744);
    const { button, dd } = renderMenu();
    fireEvent.click(button);
    expect(dd.className).toBe('dd open up');
    // closed and opened again elsewhere: measured again
    fireEvent.click(button);
    expect(dd.className).toBe('dd');
  });

  it('below and scrolled into view when it fits neither way', async () => {
    vi.useFakeTimers();
    try {
      layout(744);
      vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(840);
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('dd-menu') ? 900 : 0;
      });
      const { button, dd } = renderMenu();
      fireEvent.click(button);
      expect(dd.className).toBe('dd open');
      await act(async () => {
        vi.runAllTimers();
      });
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    } finally {
      vi.useRealTimers();
    }
  });
});

// main's: open, the menu is above the sections after it (each section is its own layer, and the next
// one covered the menu's lower items), and the Apple item opens the file (an iPhone then offers "Add to
// Calendar") instead of only saving it.

const links = (ics: string) => ({
  google: 'https://calendar.google.com/calendar/render?action=TEMPLATE',
  outlook: 'https://outlook.live.com/calendar/0/deeplink/compose',
  ics,
  icsFileName: 'noa-venue.ics',
});
const labels = { google: 'Google', apple: 'Apple', outlook: 'Outlook' };

function page(ics = '/i/noa/event.ics?venue=v1') {
  return render(
    <main>
      <section data-testid="sec" style={{ position: 'relative', zIndex: 2 }}>
        <div data-testid="wrap" style={{ position: 'relative' }}>
          <CalendarMenu label="הוספה ליומן" links={links(ics)} labels={labels} />
        </div>
      </section>
      <footer style={{ position: 'relative', zIndex: 2 }} />
      <div data-testid="modal" style={{ position: 'fixed', zIndex: 200 }}>
        <span data-testid="static" />
      </div>
    </main>,
  );
}

describe('the add-to-calendar menu', () => {
  it('open: its section is lifted above the next ones; closed: back as it was', () => {
    page();
    const sec = screen.getByTestId('sec');
    fireEvent.click(screen.getByRole('button', { name: 'הוספה ליומן' }));
    expect(sec.style.zIndex).toBe('30');
    // a positioned wrapper without a z-index (a cinematic design's .cine) is lifted too
    expect(screen.getByTestId('wrap').style.zIndex).toBe('30');
    fireEvent.click(screen.getByRole('button', { name: 'הוספה ליומן' }));
    expect(sec.style.zIndex).toBe('2');
    expect(screen.getByTestId('wrap').style.zIndex).toBe('');
  });

  it('closing with Escape or a tap outside puts the layer back too', () => {
    page();
    const sec = screen.getByTestId('sec');
    fireEvent.click(screen.getByRole('button', { name: 'הוספה ליומן' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(sec.style.zIndex).toBe('2');
    fireEvent.click(screen.getByRole('button', { name: 'הוספה ליומן' }));
    fireEvent.pointerDown(screen.getByTestId('modal'));
    fireEvent.pointerUp(screen.getByTestId('modal'));
    expect(sec.style.zIndex).toBe('2');
  });

  it('Apple opens the calendar file (no download attribute); a data: link keeps its file name', () => {
    page();
    expect(screen.getByRole('menuitem', { name: 'Apple', hidden: true }).hasAttribute('download')).toBe(
      false,
    );
    cleanup();
    page('data:text/calendar;charset=utf-8,BEGIN%3AVCALENDAR');
    expect(screen.getByRole('menuitem', { name: 'Apple', hidden: true }).getAttribute('download')).toBe(
      'noa-venue.ics',
    );
  });
});
