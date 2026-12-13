import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { GuidePageData } from '@/features/event-day/server/pages';
import { GuideTextProvider } from '@/features/event-day/ui/guest-text';
import { GuideMap } from '@/features/event-day/ui/guide/GuideMap';
import { compassOffer } from '@/features/event-day/ui/guide/useCompass';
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
