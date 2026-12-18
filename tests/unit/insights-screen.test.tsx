// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import {
  breakdownOf,
  funnelOf,
  medianSeconds,
  seriesOf,
  totalsOf,
  type DayRow,
} from '@/features/insights/model';
import type { InsightsView } from '@/features/insights/server/api';
import { InsightsScreen } from '@/features/insights/ui/InsightsScreen';
import { UiProvider } from '@/lib/i18n/provider';
import { insightsEn } from '@/lib/i18n/insights.en';
import { insightsHe } from '@/lib/i18n/insights.he';

// The insights tab as the host reads it: the range control names the range the numbers are for (a
// failed load leaves it there, and choosing the range again tries again), one reply / one open in the
// singular, and the median time with its units small enough to stay on one line in a phone's card.

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const ID = '11111111-1111-4111-8111-111111111111';

const dayRow = (d: string, over: Partial<DayRow> = {}): DayRow => ({
  day: d,
  visits: 0,
  opened: 0,
  readEnd: 0,
  rsvpStarted: 0,
  rsvpSent: 0,
  calendar: 0,
  map: 0,
  gallery: 0,
  langSwitch: 0,
  depth: {},
  byLang: {},
  bySource: {},
  byDevice: {},
  timeHist: {},
  ...over,
});

function view(range: number, from: string, over: Partial<InsightsView> = {}): InsightsView {
  const days = [dayRow('2026-12-10', { visits: 3, opened: 3, readEnd: 1, timeHist: { '60': 3 } })];
  const totals = totalsOf(days);
  const personal = { guests: 4, sent: 4, opened: 1, opens: 1, firstOpens: [] };
  return {
    id: ID,
    range,
    from,
    to: '2026-12-13',
    timezone: 'Asia/Jerusalem',
    status: 'published',
    eventDate: '2027-06-17',
    publishedAt: '2026-11-01T10:00:00Z',
    feature: { on: true, why: null, package: 'premium', plan: 'pro' } as InsightsView['feature'],
    totals,
    funnel: funnelOf(totals),
    medianSeconds: medianSeconds(totals.timeHist),
    byLang: breakdownOf(totals.byLang),
    bySource: breakdownOf(totals.bySource),
    byDevice: breakdownOf(totals.byDevice),
    series: seriesOf(days, [], from, '2026-12-13'),
    personal,
    responses: { total: 1, attending: 1 },
    gallery: null,
    ...over,
  };
}

let replies: { status: number; body: unknown }[];
beforeEach(() => {
  replies = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const r = replies.shift() ?? { status: 500, body: { ok: false } };
      return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
    }),
  );
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(v: InsightsView, locale: 'he' | 'en' = 'he') {
  return render(
    <UiProvider locale={locale}>
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <InsightsScreen initial={{ id: ID, view: v, off: null }} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const I = insightsHe;
const radio = (name: string) => screen.getByRole('radio', { name });
const choose = async (name: string) => {
  await act(async () => {
    fireEvent.click(radio(name));
  });
};

describe('the insights range', () => {
  it('after a failed load names the range shown, and choosing the range again tries again', async () => {
    mount(view(30, '2026-11-14'));
    expect(radio(I.range['30']).getAttribute('aria-checked')).toBe('true');
    replies.push({ status: 500, body: { ok: false } });
    await choose(I.range['7']);
    // the numbers are still the 30 days': so is the control
    expect(radio(I.range['30']).getAttribute('aria-checked')).toBe('true');
    expect(radio(I.range['7']).getAttribute('aria-checked')).toBe('false');
    replies.push({ status: 200, body: { ok: true, view: view(7, '2026-12-07') } });
    await choose(I.range['7']);
    expect(radio(I.range['7']).getAttribute('aria-checked')).toBe('true');
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it('the latest choice decides when answers come back out of order', async () => {
    mount(view(30, '2026-11-14'));
    let slow!: (r: Response) => void;
    vi.mocked(fetch)
      .mockImplementationOnce(() => new Promise<Response>((resolve) => (slow = resolve)))
      .mockImplementationOnce(
        async () =>
          ({
            ok: true,
            status: 200,
            json: async () => ({ ok: true, view: view(0, '2026-11-01') }),
          }) as Response,
      );
    await choose(I.range['7']);
    await choose(I.range['0']);
    expect(radio(I.range['0']).getAttribute('aria-checked')).toBe('true');
    await act(async () => {
      slow({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, view: view(7, '2026-12-07') }),
      } as Response);
    });
    expect(radio(I.range['0']).getAttribute('aria-checked')).toBe('true');
    // the numbers are the ones chosen last: since 1 November, not the late answer's 7 days
    expect(screen.getByText(/^1 בנובמבר – /)).toBeTruthy();
    expect(screen.queryByText(/^7 בדצמבר – /)).toBeNull();
  });
});

describe('the insights in the singular', () => {
  it('one reply, one coming, one open — in Hebrew and in English', () => {
    mount(view(30, '2026-11-14'));
    const card = (id: string) => within(screen.getByTestId(id));
    expect(card('insights-replies').getByText(/^תשובה אחת, מגיע אחד —/)).toBeTruthy();
    expect(card('insights-personal').getByText('פתיחה אחת בסך הכל')).toBeTruthy();
    cleanup();
    mount(view(30, '2026-11-14', { responses: { total: 3, attending: 2 } }), 'en');
    expect(within(screen.getByTestId('insights-replies')).getByText(/^3 replies, 2 coming —/)).toBeTruthy();
    expect(within(screen.getByTestId('insights-personal')).getByText('1 open in total')).toBeTruthy();
    expect(insightsEn.personal.opens.other).toBe('{n} opens in total');
  });
});

describe('the median time on a phone', () => {
  it('keeps each number with its unit, the units small', () => {
    mount(view(30, '2026-11-14', { medianSeconds: 73 }));
    const value = screen.getByText(I.kpi.median).closest('dl')!.querySelector('dd')!;
    expect(value.textContent).toBe('1 דק׳ 13 שנ׳');
    const pairs = value.querySelectorAll(':scope > span.whitespace-nowrap');
    expect([...pairs].map((p) => p.textContent)).toEqual(['1 דק׳', '13 שנ׳']);
    expect([...value.querySelectorAll('span.whitespace-nowrap > span')].map((u) => u.className)).toEqual([
      'text-[0.5em] font-semibold',
      'text-[0.5em] font-semibold',
    ]);
  });
});
