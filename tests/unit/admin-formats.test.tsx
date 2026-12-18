// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatDateTime, formatMoney } from '@/features/admin/ui/formats';

// The console's money, date-time and count formats (features/admin/ui/formats.ts, AdminUi's money,
// dateTime and plural): one way on every screen.

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider, useAdminUi } = await import('@/features/admin/ui/AdminUi.client');
const { useReportFormat } = await import('@/features/admin/ui/charts/parts.client');

const digits = (s: string) => s.replace(/[^\d.,]/g, '');

afterEach(cleanup);

describe('money', () => {
  it('always to the agora: ₪39.20 and never ₪39.2, in tiles as in tables and tooltips', () => {
    expect(digits(formatMoney('he-IL', 39.2))).toBe('39.20');
    expect(digits(formatMoney('en-IL', 1.7))).toBe('1.70');
    expect(digits(formatMoney('he-IL', 0))).toBe('0.00');
    expect(digits(formatMoney('he-IL', 3252.4))).toBe('3,252.40');
    expect(digits(formatMoney('he-IL', 1000))).toBe('1,000.00');
    expect(formatMoney('he-IL', 39.2)).toContain('₪');
    expect(formatMoney('en-IL', 0.25, 'USD')).toMatch(/\$|US/);
  });
});

describe('a date and time', () => {
  const NOW = Date.parse('2026-12-13T10:00:00Z');
  it('with the year when it isn’t this year’s (Israel time), without it when it is', () => {
    const old = formatDateTime('he-IL', new Date('2020-05-31T20:50:00Z'), NOW);
    expect(old).toContain('2020');
    expect(old).toContain('23:50');
    expect(formatDateTime('he-IL', new Date('2026-05-31T20:50:00Z'), NOW)).not.toMatch(/2026|2020/);
    // New Year's Eve in UTC is already next year in Israel
    expect(formatDateTime('en-IL', new Date('2025-12-31T23:30:00Z'), NOW)).not.toContain('2025');
    expect(formatDateTime('en-IL', new Date('2025-12-31T21:30:00Z'), NOW)).toContain('2025');
  });
});

describe('the console’s formats on a page', () => {
  it('money and exact agree; counts in words carry thousands separators', () => {
    let seen: { money: string; exact: string; tile: string; plural: string } | null = null;
    function Probe() {
      const ui = useAdminUi();
      const f = useReportFormat();
      seen = {
        money: ui.money(39.2),
        exact: f.exact(39.2),
        tile: f.money(39.2),
        plural: ui.plural({ one: 'תשלום אחד', two: 'שני תשלומים', other: '{n} תשלומים' }, 10000),
      };
      return null;
    }
    render(
      <AdminUiProvider
        locale="he"
        staff={{ email: 'owner@example.com', role: 'owner', permissions: [] }}
        realtime={null}
      >
        <Probe />
      </AdminUiProvider>,
    );
    expect(seen).not.toBeNull();
    const s = seen!;
    expect(s.money).toBe(s.exact);
    expect(s.tile).toBe(s.exact);
    expect(digits(s.money)).toBe('39.20');
    expect(s.plural).toBe('10,000 תשלומים');
  });
});
