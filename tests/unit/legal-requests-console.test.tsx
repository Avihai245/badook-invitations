import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminReport } from '@/features/legal-requests/types';

// The console's legal screen (features/legal-requests/admin): the reported item's state in words, and a
// page from the server that doesn't depend on its clock — how long ago is counted in the browser (the
// server's clock and ICU differ from the browser's: React's hydration error #418).

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/app/admin/legal',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { ToastProvider } = await import('@/components/app');
const { LegalConsole } = await import('@/features/legal-requests/admin/LegalConsole.client');
const { itemState } = await import('@/features/legal-requests/admin/ReportDetail.client');
const { dictFor } = await import('@/lib/i18n/dict');

const he = dictFor('he').legalRequests.admin;
const en = dictFor('en').legalRequests.admin;

const REPORT: AdminReport = {
  id: 'r-1',
  number: 1001,
  surface: 'gallery',
  category: 'privacy',
  intimate: false,
  role: 'subject',
  urgent: false,
  status: 'new',
  resolution: null,
  resolutionNote: null,
  description: 'זו תמונה שלי',
  reference: null,
  invitationId: null,
  itemId: 'item-1',
  hiddenByReport: true,
  priorStatus: 'published',
  item: { status: 'hidden', reason: 'report', kind: 'photo', deleted: false },
  reporterName: null,
  reporterEmail: null,
  reporterPhone: null,
  canReply: false,
  teamNotifiedAt: '2026-12-13T09:58:00Z',
  hostNotifiedAt: null,
  reporterNotifiedAt: null,
  createdAt: '2026-12-13T09:58:30Z',
  resolvedAt: null,
  events: [],
} as unknown as AdminReport;

function page(locale: 'he' | 'en' = 'he') {
  return renderToStaticMarkup(
    <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
      <AdminUiProvider
        locale={locale}
        staff={{ email: 's@example.com', role: 'support', permissions: ['support.reply'] }}
        realtime={null}
      >
        <LegalConsole
          s={locale === 'he' ? he : en}
          tab="reports"
          show="open"
          selected={REPORT.id}
          reports={[REPORT]}
          requests={[]}
          report={REPORT}
          request={null}
        />
      </AdminUiProvider>
    </ToastProvider>,
  );
}

afterEach(() => vi.useRealTimers());

describe('the reported item', () => {
  it('its state in words, in the console’s language', () => {
    expect(itemState(he, 'hidden', 'report')).toBe('מוסתר (בגלל דיווח)');
    expect(itemState(he, 'published', 'ok')).toBe('מוצג בגלריה');
    expect(itemState(he, 'published', 'host')).toBe('מוצג בגלריה (החלטת המארחים)');
    expect(itemState(en, 'rejected', 'blurry')).toBe('Rejected (blurry)');
    expect(itemState(en, 'pending', null)).toBe('Waiting for the hosts’ approval');
    // a value without words yet: as it is, never an empty line
    expect(itemState(he, 'archived', 'later')).toBe('archived (later)');
    for (const s of [he, en]) {
      for (const status of ['uploading', 'pending', 'published', 'hidden', 'rejected'])
        expect(s.detail.itemStates[status]).toBeTruthy();
      for (const reason of [
        'approval',
        'nsfw',
        'unsafe',
        'quality',
        'blurry',
        'dark',
        'duplicate',
        'unchecked',
        'no_preview',
        'host',
        'report',
      ])
        expect(s.detail.itemReasons[reason]).toBeTruthy();
    }
    const html = page();
    expect(html).toContain('מצב הפריט: מוסתר (בגלל דיווח)');
    expect(html).not.toContain('hidden (report)');
  });
});

describe('the page from the server', () => {
  it('is the same a minute or three hours later: the times are exact, the browser says how long ago', () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-13T09:59:30Z'), toFake: ['Date'] });
    const soon = page();
    vi.setSystemTime(Date.parse('2026-12-13T13:10:00Z'));
    const later = page();
    expect(later).toBe(soon);
    expect(soon).toContain('dateTime="2026-12-13T09:58:30Z"');
    expect(soon).not.toMatch(/לפני/);
  });
});
