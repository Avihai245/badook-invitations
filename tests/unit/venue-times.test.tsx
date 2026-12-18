import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { InvitationDocumentSchema } from '@/features/invitations/contracts/schemas';
import type { InvitationDocument, SectionOf, Venue } from '@/features/invitations/contracts/types';
import { setEventTime } from '@/features/invitations/editor/event-time';
import { closestRenderedPath } from '@/features/invitations/editor/preview/protocol';
import { venueCalendarEvent } from '@/features/invitations/renderer/calendar-event';
import { buildRenderContext } from '@/features/invitations/renderer/context';
import { InvitationSections } from '@/features/invitations/renderer/InvitationSections';
import { demoDocument } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { v2Section } from '@/features/invitations/templates/seed-document';

/**
 * The places' times (m26): a venue or the `where` place at the event's time moves with it, the end
 * time shows, and the venues section is marked with its own path (the editor reveals and plays it).
 */

/** A wedding (19:30–01:00) with two venues and a `where` section, as a host would have it. */
function wedding(): InvitationDocument {
  const doc = demoDocument('sahar-bordeaux', 'wedding');
  const where = v2Section('where', 'where', {
    eventType: doc.eventType,
    locales: doc.locales,
    startTime: doc.event.startTime,
    endTime: doc.event.endTime,
  });
  const sections = doc.sections.map((s) => {
    if (s.type !== 'venues') return s;
    const main = s.data.items[0]!;
    // a second place of its own: the ceremony, earlier
    const ceremony: Venue = { ...main, id: 'venue-ceremony', startTime: '18:45', endTime: null };
    return { ...s, data: { items: [main, ceremony] } };
  });
  const footer = sections.findIndex((s) => s.type === 'footer');
  sections.splice(footer, 0, where);
  return { ...doc, sections };
}

const venuesOf = (doc: InvitationDocument) =>
  doc.sections.find((s): s is SectionOf<'venues'> => s.type === 'venues')!.data.items;
const placeOf = (doc: InvitationDocument) =>
  doc.sections.find((s): s is SectionOf<'where'> => s.type === 'where')!.data.venue;

const ctxOf = (doc: InvitationDocument, mode: 'editor' | 'live' = 'editor', locale: 'he' | 'en' = 'he') =>
  buildRenderContext(doc, requireTemplate(doc.templateId).manifest, locale, {
    brand: 'Badook',
    now: Date.parse('2026-09-23T10:00:00Z'),
    bases: { templateMedia: '', uploads: '/dev/media' },
    publicBaseUrl: 'https://invitations.example',
    mode,
  });

describe('the event time carries into the places at it (setEventTime)', () => {
  it('a new start time moves the venue and the `where` place that had it; a place of its own stays', () => {
    const doc = wedding();
    expect(doc.event.startTime).toBe('19:30');
    expect(venuesOf(doc)[0]!.startTime).toBe('19:30');
    expect(placeOf(doc).startTime).toBe('19:30');

    const next = setEventTime(doc, 'startTime', '21:00');
    expect(next.event.startTime).toBe('21:00');
    expect(venuesOf(next).map((v) => v.startTime)).toEqual(['21:00', '18:45']);
    expect(placeOf(next).startTime).toBe('21:00');
    // the ends are untouched, and so is everything else
    expect(venuesOf(next)[0]!.endTime).toBe('01:00');
    expect(next.sections.filter((s) => s.type !== 'venues' && s.type !== 'where')).toEqual(
      doc.sections.filter((s) => s.type !== 'venues' && s.type !== 'where'),
    );
    // the guest's calendar gets the new time too (21:00 in Jerusalem, summer: 18:00Z)
    const ctx = ctxOf(next, 'live');
    expect(venueCalendarEvent(ctx, venuesOf(next)[0]!).start.toISOString()).toBe('2027-06-17T18:00:00.000Z');
    expect(InvitationDocumentSchema.safeParse(next).success).toBe(true);
  });

  it('follows step by step (each keystroke of the time field changes the time)', () => {
    const doc = wedding();
    const a = setEventTime(doc, 'startTime', '02:30');
    const b = setEventTime(a, 'startTime', '20:30');
    expect(venuesOf(b).map((v) => v.startTime)).toEqual(['20:30', '18:45']);
    expect(placeOf(b).startTime).toBe('20:30');
  });

  it('a place on another day keeps its time (a henna the evening before)', () => {
    const doc = wedding();
    const before = {
      ...doc,
      sections: doc.sections.map((s) =>
        s.type === 'where'
          ? { ...s, data: { ...s.data, venue: { ...s.data.venue, date: '2027-06-16' } } }
          : s,
      ),
    } as InvitationDocument;
    const next = setEventTime(before, 'startTime', '20:00');
    expect(placeOf(next).startTime).toBe('19:30');
    expect(venuesOf(next)[0]!.startTime).toBe('20:00');
  });

  it('the end follows only for a place that starts with the event (and ended with it)', () => {
    const doc = wedding();
    const next = setEventTime(doc, 'endTime', '23:30');
    expect(next.event.endTime).toBe('23:30');
    expect(venuesOf(next).map((v) => v.endTime)).toEqual(['23:30', null]);
    expect(placeOf(next).endTime).toBe('23:30');
    const open = setEventTime(next, 'endTime', null);
    expect(open.event.endTime).toBeNull();
    expect(venuesOf(open)[0]!.endTime).toBeNull();
    expect(InvitationDocumentSchema.safeParse(open).success).toBe(true);
  });

  it('the same time changes nothing (the document keeps its identity)', () => {
    const doc = wedding();
    expect(setEventTime(doc, 'startTime', '19:30')).toBe(doc);
    // a start change leaves the sections without a place as they were
    const next = setEventTime(doc, 'startTime', '20:00');
    const i = doc.sections.findIndex((s) => s.type === 'faq');
    expect(next.sections[i]).toBe(doc.sections[i]);
  });
});

describe('the places show their end time', () => {
  it('venues and `where`: "start – end" when there is an end, the start alone without one', () => {
    const doc = wedding();
    const he = renderToStaticMarkup(<InvitationSections ctx={ctxOf(doc, 'live')} />);
    expect(he).toContain('<span dir="auto">19:30</span> – <span dir="auto">01:00</span>');
    // the ceremony has no end: its start alone
    expect(he).toContain('<span dir="auto">18:45</span></p>');
    const en = renderToStaticMarkup(<InvitationSections ctx={ctxOf(doc, 'live', 'en')} />);
    expect(en).toContain('<span dir="auto">7:30 PM</span> – <span dir="auto">1:00 AM</span>');
    expect(en.match(/7:30 PM<\/span> – /g)).toHaveLength(2); // the venue and the `where` place
  });
});

describe('the venues section is marked with its own path', () => {
  it('in the editor one box holds every venue and carries "sections.<n>"', () => {
    const doc = wedding();
    const n = doc.sections.findIndex((s) => s.type === 'venues');
    const html = renderToStaticMarkup(<InvitationSections ctx={ctxOf(doc)} />);
    const box = new RegExp(`<div class="vn" data-edit-path="sections\\.${n}"><section class="sec"`);
    expect(html).toMatch(box);
    expect(html).toContain(`data-edit-path="sections.${n}.data.items.1"`);
    // what the preview looks for when the host selects the section (reveal) or plays its motion
    const rendered = new Set([...html.matchAll(/data-edit-path="([^"]+)"/g)].map((m) => m[1]!));
    expect(closestRenderedPath(`sections.${n}`, (p) => rendered.has(p))).toBe(`sections.${n}`);
  });

  it('on the guest page the same box, without the editing marks', () => {
    const html = renderToStaticMarkup(<InvitationSections ctx={ctxOf(wedding(), 'live')} />);
    expect(html).toContain('<div class="vn"><section class="sec"');
    expect(html).not.toContain('data-edit-path');
  });
});
