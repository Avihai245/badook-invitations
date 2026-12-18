import { describe, expect, it, vi } from 'vitest';

// A "where" section added next to the event's venues (council r26-n0): its place is seeded as 'venue-1',
// as the venues section's first is. Its Apple / .ics file named that id, and the .ics route gave the first
// match — the venues' place and time, under the same UID, so one replaced the other in the calendar.

vi.mock('server-only', () => ({}));

const { buildRenderContext } = await import('@/features/invitations/renderer/context');
const { calendarLinks, findShownVenue, shownVenues, venueCalendarEvent } =
  await import('@/features/invitations/renderer/calendar-event');
const { demoDocument } = await import('@/features/invitations/templates/demo');
const { v2Section } = await import('@/features/invitations/templates/seed-document');
const { requireTemplate } = await import('@/features/invitations/templates/registry');

function withWhere() {
  const doc = demoDocument('sahar-bordeaux');
  const venues = doc.sections.find((s) => s.type === 'venues');
  if (venues?.type !== 'venues') throw new Error('the demo has venues');
  venues.enabled = true;
  venues.data.items[0]!.id = 'venue-1';
  venues.data.items[0]!.name = { he: 'אחוזת הגפן' };
  const where = v2Section('where', 'where', {
    eventType: 'wedding',
    locales: ['he'],
    startTime: '21:00',
    endTime: null,
  });
  if (where.type !== 'where') throw new Error('where');
  where.data.venue.name = { he: 'גן האירועים הלבן' };
  doc.sections.push(where);
  const ctx = buildRenderContext(doc, requireTemplate(doc.templateId).manifest, 'he', {
    brand: 'Badook',
    bases: { templateMedia: '', uploads: 'https://x.supabase.co/storage/v1/object/public/m' },
    publicBaseUrl: 'https://invitations.example',
    icsViaRoute: true,
  });
  return { doc, ctx, first: venues.data.items[0]!, place: where.data.venue };
}

describe('a "where" place with the same id as the venues’ first', () => {
  it('gets a calendar file of its own: its own link, file name and UID', () => {
    const { ctx, first, place } = withWhere();
    expect(place.id).toBe(first.id);
    const a = calendarLinks(ctx, first);
    const b = calendarLinks(ctx, place);
    expect(b.ics).not.toBe(a.ics);
    expect(b.icsFileName).not.toBe(a.icsFileName);
    expect(venueCalendarEvent(ctx, place).uid).not.toBe(venueCalendarEvent(ctx, first).uid);
    // the venues' own place keeps its link (and the calendars that saved it, their event)
    expect(a.ics).toContain('venue=venue-1&');
  });

  it('the .ics route finds each by its link — and an older link’s bare id still finds the first', () => {
    const { doc, ctx, first, place } = withWhere();
    const key = (venue: typeof place) =>
      decodeURIComponent(new URL(calendarLinks(ctx, venue).ics, 'https://x').searchParams.get('venue')!);
    expect(findShownVenue(doc, key(place))).toBe(place);
    expect(findShownVenue(doc, key(first))).toBe(first);
    expect(findShownVenue(doc, 'venue-1')).toBe(first);
    expect(findShownVenue(doc, 'nothing')).toBeUndefined();
    expect(shownVenues(doc)).toContain(place);
    expect(venueCalendarEvent(ctx, place).location).toContain('גן האירועים הלבן');
  });
});
