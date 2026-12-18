// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The console's list controls (features/admin/ui/core): a date filter follows only a whole date, the
// filters and the pager keep the keyboard's focus while the list reads again, another page starts at
// the top, and a page past the last one says so and leads back.

const replace = vi.fn<(url: string, options?: { scroll?: boolean }) => unknown>();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, refresh: vi.fn() }),
  usePathname: () => '/app/admin/invitations',
  useSearchParams: () => new URLSearchParams('q=noa'),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { FilterDate, FilterSelect } = await import('@/features/admin/ui/core/Filters.client');
const { Pager, PastLastPage } = await import('@/features/admin/ui/core/Pager.client');
const { HintProvider } = await import('@/components/app/Hint');

// a hint opened by the keyboard's focus mounts its bubble (Radix measures it)
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const STAFF = { email: 'owner@example.com', role: 'owner' as const, permissions: [] };
const show = (ui: ReactNode) =>
  render(
    <AdminUiProvider locale="he" staff={STAFF} realtime={null}>
      <HintProvider>{ui}</HintProvider>
    </AdminUiProvider>,
  );

afterEach(() => {
  cleanup();
  replace.mockReset();
});

describe('the date filter', () => {
  it('filters only by a whole date: not by each digit of the year on the way', () => {
    show(<FilterDate label="עד תאריך" param="to" value={undefined} testId="to" />);
    const input = screen.getByTestId('to') as HTMLInputElement;
    for (const typing of ['0002-12-13', '0020-12-13', '0202-12-13'])
      fireEvent.change(input, { target: { value: typing } });
    expect(replace).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '2026-12-13' } });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith('/app/admin/invitations?q=noa&to=2026-12-13', { scroll: false });
  });

  it('goes back to the date in force when left half typed; an emptied field drops the filter', () => {
    show(<FilterDate label="מתאריך" param="from" value="2026-11-01" testId="from" />);
    const input = screen.getByTestId('from') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '0020-11-01' } });
    fireEvent.blur(input);
    expect(replace).not.toHaveBeenCalled();
    expect(input.value).toBe('2026-11-01');
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(replace).toHaveBeenCalledWith('/app/admin/invitations?q=noa', { scroll: false });
  });
});

describe('while the list reads again', () => {
  it('the filter used keeps the focus (it isn’t turned off under the keyboard)', async () => {
    // the navigation doesn't end: the transition stays pending
    replace.mockImplementation(() => new Promise(() => undefined));
    show(
      <FilterSelect
        label="מצב"
        param="status"
        value={undefined}
        anyLabel="הכול"
        options={[
          { value: 'draft', label: 'טיוטה' },
          { value: 'published', label: 'באוויר' },
        ]}
        testId="status"
      />,
    );
    const select = screen.getByTestId('status') as HTMLSelectElement;
    select.focus();
    await act(async () => {
      fireEvent.change(select, { target: { value: 'draft' } });
    });
    expect(replace).toHaveBeenCalled();
    expect(select.disabled).toBe(false);
    expect(document.activeElement).toBe(select);
  });
});

describe('the pager', () => {
  it('opens another page at its top, and stays usable while it loads', async () => {
    replace.mockImplementation(() => new Promise(() => undefined));
    show(<Pager page={2} pageSize={50} total={417} />);
    const next = screen.getByRole('button', { name: 'הבא' });
    // the keyboard's focus (it opens the hint), drawn before the press as in a browser
    act(() => next.focus());
    await act(async () => {
      fireEvent.click(next);
    });
    expect(replace).toHaveBeenCalledWith('/app/admin/invitations?q=noa&page=3', { scroll: true });
    expect((next as HTMLButtonElement).disabled).toBe(false);
    expect(document.activeElement).toBe(next);
    // the click closed the hint that the focus opened
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('past the last page: says which page this is, and "previous" goes to the last one', () => {
    show(<Pager page={14} pageSize={50} total={417} />);
    expect(screen.getByText('עמוד 14 מתוך 9')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'הקודם' }));
    expect(replace).toHaveBeenCalledWith('/app/admin/invitations?q=noa&page=9', { scroll: true });
  });

  it('a page past the last one says so instead of "nothing here yet", with the way to the last page', () => {
    show(<PastLastPage page={17} pageSize={50} total={556} />);
    expect(screen.getByRole('heading', { name: 'אין עמוד 17 ברשימה' })).toBeTruthy();
    expect(screen.getByText('ברשימה יש עכשיו 12 עמודים.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'לעמוד האחרון' }));
    expect(replace).toHaveBeenCalledWith('/app/admin/invitations?q=noa&page=12', { scroll: true });
  });
});
