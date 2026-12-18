import { describe, expect, it, vi } from 'vitest';
import { formatRelative } from '@/lib/i18n/relative-time';

vi.mock('server-only', () => ({}));
vi.mock('@/features/invitations/server/guests', () => ({ guestsDb: {} }));
vi.mock('@/features/invitations/server/host-db', () => ({ hostDb: {} }));

const { receivedLabel } = await import('@/features/invitations/server/responses');

// "… ago" everywhere (the replies' "received" column, the admin console, support tickets, the live
// gallery's stories): Node's and the browsers' ICU differ, and ICU 78 writes Hebrew's one and two
// forms with the count in brackets after them ("לפני דקה (1)", "לפני שעתיים (2)").

describe('formatRelative', () => {
  const he = new Intl.RelativeTimeFormat('he-IL', { numeric: 'auto' });
  const heShort = new Intl.RelativeTimeFormat('he', { numeric: 'auto', style: 'short' });
  const en = new Intl.RelativeTimeFormat('en-GB', { numeric: 'auto' });

  it('says a minute, an hour, two hours and two weeks in words, without the count in brackets', () => {
    expect(formatRelative(he, -1, 'minute')).toBe('לפני דקה');
    expect(formatRelative(he, -1, 'hour')).toBe('לפני שעה');
    expect(formatRelative(he, -2, 'hour')).toBe('לפני שעתיים');
    expect(formatRelative(he, -2, 'week')).toBe('לפני שבועיים');
    expect(formatRelative(he, 1, 'minute')).toBe('בעוד דקה');
    expect(formatRelative(heShort, -1, 'minute')).not.toMatch(/\(/);
    for (const unit of ['second', 'minute', 'hour', 'day', 'week'] as const)
      for (const n of [-1, -2, -3, 1, 2])
        expect(formatRelative(he, n, unit), `${n} ${unit}`).not.toMatch(/[()]/);
  });

  it('leaves the rest as Intl writes it', () => {
    expect(formatRelative(he, -5, 'minute')).toBe(he.format(-5, 'minute'));
    expect(formatRelative(he, -1, 'day')).toBe('אתמול');
    expect(formatRelative(he, 0, 'second')).toBe('עכשיו');
    expect(formatRelative(en, -1, 'minute')).toBe('1 minute ago');
    expect(formatRelative(en, -3, 'hour')).toBe('3 hours ago');
  });
});

describe('the replies\u2019 "received" column', () => {
  const now = Date.parse('2027-05-20T12:00:00Z');
  const ago = (s: number) => new Date(now - s * 1000).toISOString();
  it('reads "לפני דקה" / "לפני שעה", not "(1)"', () => {
    expect(receivedLabel(ago(70), now, 'he', 'Asia/Jerusalem')).toBe('לפני דקה');
    expect(receivedLabel(ago(3700), now, 'he', 'Asia/Jerusalem')).toBe('לפני שעה');
    expect(receivedLabel(ago(2 * 3600), now, 'he', 'Asia/Jerusalem')).toBe('לפני שעתיים');
    expect(receivedLabel(ago(70), now, 'en', 'Asia/Jerusalem')).toBe('1 minute ago');
  });
});
