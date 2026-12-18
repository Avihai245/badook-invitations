// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AdminReport, AdminRequest } from '@/features/legal-requests/types';

// The console's legal screen, with a keyboard (council r98-n0): a confirmed decision whose button the
// page's refresh takes away ("hide" becomes "restore", "keep" resolves the report) left the focus on
// <body>. It goes to the button that took its place, else to the decisions' heading.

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
const { ReportDetail } = await import('@/features/legal-requests/admin/ReportDetail.client');
const { RequestDetail } = await import('@/features/legal-requests/admin/RequestDetail.client');
const { dictFor } = await import('@/lib/i18n/dict');

const s = dictFor('he').legalRequests.admin;

afterEach(cleanup);

const LIVE: AdminReport = {
  id: 'r-1',
  number: 1001,
  surface: 'gallery',
  category: 'privacy',
  intimate: false,
  role: 'subject',
  urgent: false,
  status: 'reviewing',
  resolution: null,
  resolutionNote: null,
  description: 'זו תמונה שלי',
  reference: null,
  invitationId: null,
  itemId: 'item-1',
  hiddenByReport: false,
  priorStatus: null,
  item: { status: 'published', reason: 'ok', kind: 'photo', deleted: false },
  reporterName: null,
  reporterEmail: null,
  reporterPhone: null,
  canReply: false,
  teamNotifiedAt: null,
  hostNotifiedAt: null,
  reporterNotifiedAt: null,
  createdAt: '2026-12-13T09:58:30Z',
  resolvedAt: null,
  events: [],
} as unknown as AdminReport;
const HIDDEN = {
  ...LIVE,
  hiddenByReport: true,
  priorStatus: 'published',
  item: { status: 'hidden', reason: 'report', kind: 'photo', deleted: false },
} as unknown as AdminReport;
const KEPT = { ...LIVE, status: 'dismissed', resolution: 'kept' } as unknown as AdminReport;

function frame(node: ReactNode) {
  return (
    <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
      <AdminUiProvider
        locale="he"
        staff={{ email: 's@example.com', role: 'support', permissions: ['support.reply'] }}
        realtime={null}
      >
        {node}
      </AdminUiProvider>
    </ToastProvider>
  );
}

/** The decision's button has the focus (its confirmation gave it back), then the page is refreshed. */
function decideThenRefresh(before: AdminReport, testId: string, after: AdminReport) {
  const view = render(frame(<ReportDetail s={s} report={before} back="/app/admin/legal" />));
  screen.getByTestId(testId).focus();
  view.rerender(frame(<ReportDetail s={s} report={after} back="/app/admin/legal" />));
}

describe('a decision on a report, with the keyboard', () => {
  it('"hide": the focus goes to "restore", which took its place', () => {
    decideThenRefresh(LIVE, 'report-action-hide', HIDDEN);
    expect(screen.queryByTestId('report-action-hide')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('report-action-restore'));
  });

  it('"restore": the focus goes to "hide"', () => {
    decideThenRefresh(HIDDEN, 'report-action-restore', LIVE);
    expect(document.activeElement).toBe(screen.getByTestId('report-action-hide'));
  });

  it('"keep" resolves it and takes the decisions away: the focus goes to the decisions’ heading', () => {
    decideThenRefresh(LIVE, 'report-action-keep', KEPT);
    expect(screen.queryByTestId('report-action-keep')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: s.actions.title }));
  });

  it('a button that stays keeps the focus; the focus elsewhere is left there', () => {
    const view = render(frame(<ReportDetail s={s} report={LIVE} back="/app/admin/legal" />));
    screen.getByTestId('report-action-note').focus();
    view.rerender(frame(<ReportDetail s={s} report={HIDDEN} back="/app/admin/legal" />));
    expect(document.activeElement).toBe(screen.getByTestId('report-action-note'));
    screen.getByTestId('report-note').focus();
    view.rerender(frame(<ReportDetail s={s} report={KEPT} back="/app/admin/legal" />));
    expect(document.activeElement).toBe(screen.getByTestId('report-note'));
  });
});

describe('a new status on a request, with the keyboard', () => {
  it('the status just set has no button any more: the focus goes to the decisions’ heading', () => {
    const request = (status: string) =>
      ({
        id: 'q-1',
        number: 2001,
        kind: 'access',
        relation: 'self',
        status,
        details: 'בקשה',
        reference: null,
        decisionNote: null,
        name: 'דנה',
        email: 'd***@example.com',
        phone: null,
        teamNotifiedAt: null,
        requesterNotifiedAt: null,
        createdAt: '2026-12-13T09:58:30Z',
        dueAt: '2027-01-13T09:58:30Z',
        resolvedAt: null,
        overdue: false,
        events: [],
      }) as unknown as AdminRequest;
    const view = render(frame(<RequestDetail s={s} request={request('new')} back="/app/admin/legal" />));
    screen.getByTestId('request-status-verifying').focus();
    view.rerender(frame(<RequestDetail s={s} request={request('verifying')} back="/app/admin/legal" />));
    expect(screen.queryByTestId('request-status-verifying')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: s.request.title }));
  });
});
