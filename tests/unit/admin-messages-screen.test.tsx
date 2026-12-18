// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { messagesHe } from '@/features/admin/i18n/messages.he';
import type { MessagesPageData } from '@/features/admin/messages/server';

// The console's messages page (features/admin/messages/ui/MessagesScreen.client.tsx): every kind the
// system's number sends, by name; on a phone a tap opens what "stuck" and "not sent" mean; the stuck
// ones' explanation says what really happens; every email kind has a name; the cost is in agorot.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/app/admin/messages',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { MessagesScreen } = await import('@/features/admin/messages/ui/MessagesScreen.client');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const queue = (kind: MessagesPageData['queue'][number]['kind']) => ({
  kind,
  queued: 0,
  retrying: 0,
  sending: 0,
  stuck: 0,
  oldestAt: null,
});
const DATA: MessagesPageData = {
  from: '2026-12-12',
  to: '2026-12-13',
  days: [{ day: '2026-12-13', kind: 'reminder', status: 'read', n: 2 }],
  totals: [
    { kind: 'invitation', status: 'read', n: 3, usd: 0.1059 },
    { kind: 'reminder', status: 'read', n: 2, usd: 0.0706 },
    { kind: 'thanks', status: 'delivered', n: 1, usd: 0.0353 },
  ],
  monthUsd: 0.4594,
  queue: [queue('invitation'), { ...queue('reminder'), sending: 1, stuck: 1 }],
  errors: [],
  failures: [],
  optOuts: { total: 0, last30: 0, reply: 0, meta: 0 },
  emails: [
    { day: '2026-12-13', kind: 'plan_reminder', status: 'sent', n: 2 },
    { day: '2026-12-13', kind: 'scheduled_send', status: 'skipped', n: 1 },
  ],
  monthIls: 1.7,
  usdRate: 3.7,
};

function show() {
  render(
    <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
      <AdminUiProvider
        locale="he"
        staff={{ email: 's@example.com', role: 'support', permissions: ['messages.view'] }}
        realtime={null}
      >
        <HintProvider>
          <MessagesScreen data={DATA} />
        </HintProvider>
      </AdminUiProvider>
    </ToastProvider>,
  );
}

afterEach(cleanup);

describe('the messages page', () => {
  it('names each kind that went out, the reminders and the thank-yous too', () => {
    show();
    const page = screen.getByTestId('admin-messages').textContent ?? '';
    expect(page).toContain(`3 ${messagesHe.kinds.invitation}`);
    expect(page).toContain(`2 ${messagesHe.kinds.reminder}`);
    expect(page).toContain(`1 ${messagesHe.kinds.thanks}`);
    const kinds = screen.getByTestId('messages-kind') as HTMLSelectElement;
    expect([...kinds.options].map((o) => o.value)).toEqual([
      'all',
      'invitation',
      'reminder',
      'event_reminder',
      'table',
      'gallery',
      'thanks',
      'album',
    ]);
    expect(within(screen.getByTestId('queues')).getByText(messagesHe.kinds.reminder)).toBeTruthy();
  });

  it.each([
    ['stuck-info', messagesHe.queue.stuckHelp],
    ['skipped-info', messagesHe.emails.skippedHelp],
  ])('a tap on %s opens its explanation', (testId, text) => {
    show();
    fireEvent.click(screen.getByTestId(testId));
    expect(within(screen.getByRole('dialog')).getByText(text)).toBeTruthy();
  });

  it('the stuck ones are marked failed and their credit comes back — never “tries again”', () => {
    expect(messagesHe.queue.stuckHelp).toContain('timeout');
    expect(messagesHe.queue.stuckHelp).not.toMatch(/תנסה שוב|עד 3 פעמים/);
  });

  it('every email kind by its name, and the month’s cost in agorot', () => {
    show();
    const emails = screen.getByTestId('emails-by-kind').textContent ?? '';
    expect(emails).toContain(messagesHe.emails.kinds.plan_reminder);
    expect(emails).toContain(messagesHe.emails.kinds.scheduled_send);
    expect(emails).not.toMatch(/plan_reminder|scheduled_send/);
    const page = screen.getByTestId('admin-messages').textContent ?? '';
    expect(page).toContain('1.70');
    expect(page).not.toMatch(/1\.7(?!0)/);
  });
});
