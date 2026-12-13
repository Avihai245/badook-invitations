// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The event's settings: duplicating (or restoring from the archive) past the plan's number of events says
// why and offers a bigger plan — the same dialog as the list's menu — not "something went wrong".

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/invitations/inv-1/settings',
}));
vi.mock('@/features/planning/ui/PlanSettings', () => ({ PlanSettings: () => null }));

const { EventSettingsScreen } = await import('@/features/invitations/app/workspace/EventSettings');
const t = dictFor('he');

const ITEM = {
  id: 'inv-1',
  status: 'draft',
  eventType: 'wedding',
  date: '2027-06-17',
  locales: ['he'],
  defaultLocale: 'he',
  hosts: { primary: { he: 'דנה' }, secondary: { he: 'יואב' } },
} as never;

function show(status = 'draft') {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <EventSettingsScreen
            item={{ ...(ITEM as object), status } as never}
            planning={false}
            tools={{ tools: ['invite'], offered: [], locked: [] }}
          />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const answer = (status: number, body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );

describe('event settings at the plan’s limit', () => {
  it('duplicating offers the upgrade dialog, not an error', async () => {
    answer(402, { code: 'plan_limit', limit: 1 });
    show();
    fireEvent.click(screen.getByRole('button', { name: t.eventSettings.duplicate.cta }));
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).toContain(t.billing.upgrade.planLimitTitle),
    );
    expect(document.body.textContent).not.toContain(t.common.error);
    expect(push).not.toHaveBeenCalled();
  });

  it('restoring from the archive does the same', async () => {
    answer(402, { code: 'plan_limit', limit: 3 });
    show('archived');
    fireEvent.click(screen.getByRole('button', { name: t.eventSettings.archive.restore }));
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).toContain(t.billing.upgrade.planLimitTitle),
    );
  });

  it('another failure still says something went wrong', async () => {
    answer(500, { code: 'failed' });
    show();
    fireEvent.click(screen.getByRole('button', { name: t.eventSettings.duplicate.cta }));
    await waitFor(() => expect(document.body.textContent).toContain(t.common.error));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
