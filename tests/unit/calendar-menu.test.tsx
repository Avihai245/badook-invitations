// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CalendarMenu } from '@/features/invitations/sections/venues/CalendarMenu.client';

// The "add to calendar" menu: open, it is above the sections after it (each section is its own layer,
// and the next one covered the menu's lower items), and the Apple item opens the file (an iPhone then
// offers "Add to Calendar") instead of only saving it.

afterEach(cleanup);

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
