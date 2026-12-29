import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GuidePageData } from '@/features/event-day/server/pages';
import { GuideTextProvider } from '@/features/event-day/ui/guest-text';
import { GuideMap } from '@/features/event-day/ui/guide/GuideMap';
import { compassOffer } from '@/features/event-day/ui/guide/useCompass';
import { entranceUp, hallRoom } from '@/features/event-day/ui/hall';
import type { Locale } from '@/features/invitations/contracts/types';

// The guest's map: the entrance's name isn't hidden under "you are here" (the marker carries it), and
// turning the map with the phone is offered only where there is a compass.

const data = (over: Partial<GuidePageData> = {}): GuidePageData => ({
  slug: 'noa-and-itay',
  event: {} as GuidePageData['event'],
  startTime: '19:30',
  guestName: 'משפחת כהן',
  guestLanguage: null,
  state: 'seated',
  seats: 2,
  arrived: 0,
  table: { id: 't12', number: 12, label: null },
  hall: {
    background: null,
    metersPerPixel: null,
    planUrl: null,
    tables: [
      { id: 't12', number: 12, shape: 'round', capacity: 10, x: 4, y: 8, w: 1.8, h: 1.8, rotation: 0 },
      { id: 't3', number: 3, shape: 'round', capacity: 10, x: 4, y: 2, w: 1.8, h: 1.8, rotation: 0 },
    ],
    landmarks: [
      { id: 'door', kind: 'entrance', x: 10, y: 10, w: 0.6, h: 1.6, rotation: 0, label: null },
      { id: 'stage', kind: 'stage', x: 1, y: 5, w: 1, h: 5, rotation: 0, label: null },
    ],
  },
  route: {
    points: [
      { x: 10, y: 10 },
      { x: 5.5, y: 8.5 },
    ],
    length: 4.7,
    entranceId: 'door',
  },
  checkin: null,
  inviteUrl: '/i/noa-and-itay?g=token',
  ...over,
});

const render = (locale: Locale, d: GuidePageData = data()) =>
  renderToStaticMarkup(
    <GuideTextProvider locale={locale}>
      <GuideMap data={d} accent="#7f1d1d" accentInk="#ffffff" />
    </GuideTextProvider>,
  );
/** Every text the map draws, in order. */
const texts = (html: string) => [...html.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);

describe('the guest’s map: the entrance and "you are here"', () => {
  it('names the entrance next to the marker, once, not under its dot', () => {
    const he = render('he');
    expect(texts(he).filter((t) => t === 'כניסה')).toHaveLength(1);
    expect(he).toMatch(/data-testid="guide-door"[^>]*>כניסה</);
    expect(texts(he)).toContain('אתם כאן');
    // the other landmarks keep their names where they are
    expect(texts(he)).toContain('במה');
    const en = render('en');
    expect(texts(en).filter((t) => t === 'Entrance')).toHaveLength(1);
    expect(en).toMatch(/data-testid="guide-door"[^>]*>Entrance</);
  });

  it('uses the host’s own name for the entrance, and works without a route too', () => {
    const named = data();
    named.hall.landmarks[0] = { ...named.hall.landmarks[0]!, label: 'כניסה ראשית' };
    expect(render('he', named)).toMatch(/data-testid="guide-door"[^>]*>כניסה ראשית</);
    const waiting = render('he', data({ table: null, route: null, state: 'waiting' }));
    expect(texts(waiting).filter((t) => t === 'כניסה')).toHaveLength(1);
    expect(waiting).toMatch(/data-testid="guide-door"[^>]*>כניסה</);
  });
});

describe('which way up the map is', () => {
  /** a hall with the entrance in the middle of its lower wall */
  const hall = (x: number, y: number): GuidePageData['hall'] => ({
    ...data().hall,
    tables: [
      { id: 't1', number: 1, shape: 'round', capacity: 10, x: 8, y: 8, w: 1.8, h: 1.8, rotation: 0 },
      { id: 't2', number: 2, shape: 'round', capacity: 10, x, y, w: 1.8, h: 1.8, rotation: 0 },
    ],
    landmarks: [{ id: 'door', kind: 'entrance', x: 15, y: 19.6, w: 4, h: 0.8, rotation: 0, label: null }],
  });
  const door = { x: 15, y: 19.6 };

  it('one table far outside the hall doesn’t turn everyone’s map', () => {
    expect(hallRoom(hall(20, 8))).toEqual({ x: 0, y: 0, w: 30, h: 20 });
    expect(entranceUp(door, hallRoom(hall(20, 8)))).toBe(0);
    const stray = hall(90, 28);
    expect(entranceUp(door, hallRoom(stray))).toBe(0);
    const html = render('he', data({ hall: stray, route: null, table: null }));
    expect(html).toContain('data-angle="0"');
    // and the room's walls are drawn, so the table is seen to be outside them
    expect(html).toContain('data-testid="guide-room"');
  });

  it('with the venue’s plan, the hall is its picture', () => {
    const planned = {
      ...hall(90, 28),
      background: { path: 'a/b.png', type: 'image/png' as const, width: 1000, height: 500 },
      metersPerPixel: 0.02,
    };
    expect(hallRoom(planned)).toEqual({ x: 0, y: 0, w: 20, h: 10 });
  });
});

describe('turning the map with the phone', () => {
  const win = (media: string[], api: unknown = function DeviceOrientationEvent() {}) => ({
    DeviceOrientationEvent: api,
    matchMedia: (q: string) => ({ matches: media.includes(q) }),
  });
  it('is offered on a phone or tablet, waits for a real heading on a computer, never without the API', () => {
    expect(compassOffer(win(['(pointer: coarse)', '(any-pointer: coarse)']))).toBe('yes');
    // desktop Chrome has the API but no compass: only once a heading arrives
    expect(compassOffer(win([]))).toBe('probe');
    // a touch laptop: its main pointer is the trackpad
    expect(compassOffer(win(['(any-pointer: coarse)']))).toBe('probe');
    // an iPad with a trackpad: asks for permission like an iPhone
    const asks = Object.assign(function DeviceOrientationEvent() {}, {
      requestPermission: async () => 'granted' as const,
    });
    expect(compassOffer(win(['(any-pointer: coarse)'], asks))).toBe('yes');
    expect(compassOffer({ matchMedia: () => ({ matches: true }) })).toBe('no');
  });
});
