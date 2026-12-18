// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { ResponseRecord } from '@/features/invitations/lib/responses';
import type { DashboardData } from '@/features/invitations/server/responses';
import { UiProvider } from '@/lib/i18n/provider';

// The replies' board shows what each reply holds. A reply the hosts set on the guests page, or one sent
// before a question was added, has no answer to it: a dash in the table and in the reply's window, and
// it is left out of the question's bars — as in the export — not the first option or "no".

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => '/app',
}));

const { ResponsesDashboard } = await import('@/features/invitations/app/responses/ResponsesDashboard');

const ID = '11111111-1111-4111-8111-111111111111';
const NOW = Date.parse('2027-05-20T12:00:00Z');

const reply = (over: Partial<ResponseRecord> & { id: string; name: string }) => ({
  attending: true,
  locale: 'he' as const,
  phone: null,
  email: null,
  adults: 1,
  children: 0,
  message: null,
  answers: {},
  createdAt: '2027-05-19T10:00:00Z',
  updatedAt: '2027-05-19T10:00:00Z',
  source: 'guest' as const,
  attendees: [],
  phoneDisplay: null,
  receivedLabel: 'אתמול',
  ...over,
});

const data: DashboardData = {
  id: ID,
  slug: 'noa-and-itay',
  status: 'published',
  title: 'נועה & איתי',
  dateLine: '',
  deadline: null,
  notify: 'each',
  responses: [
    reply({ id: 'r1', name: 'רון לוי', answers: { shuttle: 'haifa', stay: true } }),
    reply({ id: 'r2', name: 'דנה כהן', answers: { stay: false } }),
    // set by the hosts on the guests page: no answers at all
    reply({ id: 'r3', name: 'אבי מנואל', adults: 2, source: 'host' }),
  ],
  listed: [],
  dietary: [],
  questions: [
    {
      id: 'shuttle',
      type: 'select',
      label: 'צריכים הסעה?',
      options: [
        { value: 'tlv', label: 'הסעה מתל אביב' },
        { value: 'haifa', label: 'הסעה מחיפה' },
      ],
    },
    { id: 'stay', type: 'boolean', label: 'נשארים ללון?', options: [] },
  ],
  rawQuestions: [],
  timeZone: 'Asia/Jerusalem',
  locale: 'he',
  now: NOW,
};

beforeEach(() => {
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
afterEach(cleanup);

function mount() {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <ResponsesDashboard data={data} />
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const row = (name: string) =>
  [...screen.getByRole('table').querySelectorAll<HTMLElement>('tbody tr')].find((tr) =>
    tr.textContent?.includes(name),
  )!;
const cells = (name: string) => [...row(name).querySelectorAll('td, th')].map((c) => c.textContent);

describe('the replies’ answers to the custom questions', () => {
  it('a reply without an answer shows a dash, and the bars count only answers given', async () => {
    mount();
    expect(cells('רון לוי')).toEqual(expect.arrayContaining(['הסעה מחיפה', 'כן']));
    // Dana unticked "staying" (a "no" she sent) and has no shuttle answer
    expect(cells('דנה כהן')).toEqual(expect.arrayContaining(['—', 'לא']));
    expect(cells('דנה כהן')).not.toContain('הסעה מתל אביב');
    // Avi's reply was set by the hosts: no answers, no made-up ones
    expect(cells('אבי מנואל')).not.toContain('הסעה מתל אביב');
    expect(cells('אבי מנואל')).not.toContain('לא');
    // the shuttle's bars: Tel Aviv 0 (no one chose it), Haifa 1; staying: yes 1, no 1 (Avi's 2 left out)
    const bars = (title: string) =>
      [...screen.getByRole('heading', { name: title }).nextElementSibling!.querySelectorAll('li')].map((li) =>
        [...li.children].map((c) => c.textContent).filter(Boolean),
      );
    expect(bars('צריכים הסעה?')).toEqual([
      ['הסעה מתל אביב', '0'],
      ['הסעה מחיפה', '1'],
    ]);
    expect(bars('נשארים ללון?')).toEqual([
      ['כן', '1'],
      ['לא', '1'],
    ]);

    // the reply's window says the same
    await act(async () => {
      fireEvent.click(within(row('אבי מנואל')).getByRole('button'));
    });
    const drawer = within(screen.getByRole('dialog'));
    expect(drawer.getByText('צריכים הסעה?').nextElementSibling?.textContent).toBe('—');
    expect(drawer.getByText('נשארים ללון?').nextElementSibling?.textContent).toBe('—');
  });
});
