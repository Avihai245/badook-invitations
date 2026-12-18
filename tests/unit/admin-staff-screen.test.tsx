// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import { staffHe } from '@/features/admin/i18n/staff.he';
import type { StaffMember } from '@/features/admin/server/db';

// The console's staff (features/admin/ui/staff/StaffScreen.client.tsx, core/ActionDialog.client.tsx):
// a note over 200 characters keeps the button off and says why; a field the server refuses is named in
// words; Enter in a field sends the form; an add or a change says which it is; and on a phone, the ?
// card says what each action does and why a row's actions are off.

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/admin/staff',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/live/client', () => ({ useLiveRefresh: () => 'live' }));

const { AdminUiProvider } = await import('@/features/admin/ui/AdminUi.client');
const { StaffScreen } = await import('@/features/admin/ui/staff/StaffScreen.client');

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const member = (email: string, role: StaffMember['role'], source: StaffMember['source'] = 'console') =>
  ({
    email,
    role,
    source,
    note: null,
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    addedBy: null,
    account: null,
  }) satisfies StaffMember;
const MEMBERS = [
  member('me@example.com', 'owner'),
  member('boss@example.com', 'owner', 'env'),
  member('fin@example.com', 'finance'),
];

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show() {
  render(
    <ToastProvider label="הודעות" viewportLabel="הודעות" closeLabel="סגירה">
      <AdminUiProvider
        locale="he"
        staff={{ email: 'me@example.com', role: 'owner', permissions: ['staff.manage', 'staff.view'] }}
        realtime={null}
      >
        <HintProvider>
          <StaffScreen members={MEMBERS} />
        </HintProvider>
      </AdminUiProvider>
    </ToastProvider>,
  );
}

function openAdd() {
  fireEvent.click(screen.getByTestId('admin-staff-add'));
  const form = screen.getByTestId('admin-staff-add-dialog') as HTMLFormElement;
  const field = (name: string) => form.querySelector(`[name="${name}"]`) as HTMLInputElement;
  const fill = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
  // (looked up each time: the button is wrapped differently while it is off)
  const confirm = () => screen.getByTestId('admin-staff-add-dialog-confirm') as HTMLButtonElement;
  return { form, field, fill, confirm };
}

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('adding a staff member', () => {
  it('a note over 200 characters: the button stays off and the field says why', () => {
    show();
    const { fill, confirm } = openAdd();
    fill('email', 'new@example.com');
    fill('reason', 'joins the support team');
    expect(confirm().disabled).toBe(false);
    fill('note', 'x'.repeat(210));
    expect(confirm().disabled).toBe(true);
    expect(screen.getByText(staffHe.errors.invalid_note!)).toBeTruthy();
    fill('note', 'x'.repeat(200));
    expect(confirm().disabled).toBe(false);
  });

  it('a field the server refuses is named in words, not "some fields are invalid"', async () => {
    fetchMock.mockResolvedValueOnce(answer(400, { ok: false, code: 'invalid', fields: ['note'] }));
    show();
    const { fill, confirm } = openAdd();
    fill('email', 'new@example.com');
    fill('reason', 'joins the support team');
    await act(async () => fireEvent.click(confirm()));
    expect(screen.getByRole('alert').textContent).toBe(staffHe.errors.invalid_note);
  });

  it('says it is an add: someone already on the staff is refused in words', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { ok: false, code: 'already_staff' }));
    show();
    const { fill, confirm } = openAdd();
    fill('email', 'fin@example.com');
    fill('reason', 'joins the support team');
    await act(async () => fireEvent.click(confirm()));
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toMatchObject({
      email: 'fin@example.com',
      mode: 'add',
    });
    expect(screen.getByRole('alert').textContent).toBe(staffHe.errors.already_staff);
  });

  it('Enter in a field sends it: the form has its own submit button (the visible one is in the footer)', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { ok: true }));
    show();
    const { form, fill } = openAdd();
    const submit = form.querySelector('button[type="submit"]');
    expect(submit).not.toBeNull();
    expect(submit!.getAttribute('tabindex')).toBe('-1');
    fill('email', 'new@example.com');
    fill('reason', 'joins the support team');
    await act(async () => fireEvent.submit(form));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('changing a role', () => {
  it('says it is a change (the server refuses it for someone removed meanwhile)', async () => {
    fetchMock.mockResolvedValueOnce(answer(404, { ok: false, code: 'not_found' }));
    show();
    const row = screen.getByText('fin@example.com').closest('tr')!;
    fireEvent.click(within(row).getByTestId('admin-staff-change'));
    const form = screen.getByTestId('admin-staff-change-dialog');
    fireEvent.change(form.querySelector('[name="reason"]')!, { target: { value: 'moves to support' } });
    await act(async () => fireEvent.click(screen.getByTestId('admin-staff-change-dialog-confirm')));
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1]!.body))).toMatchObject({ mode: 'change' });
    expect(screen.getByRole('alert').textContent).toBe(staffHe.errors.not_found);
  });
});

describe('on a phone (no tooltips)', () => {
  it('the ? card says what each action does and why a row’s actions are off', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'הסבר על הפעולות באזור הזה' }));
    const list = screen.getByTestId('area-help-list');
    for (const text of [
      staffHe.add,
      staffHe.change,
      staffHe.remove,
      staffHe.why.self,
      staffHe.why.env,
      staffHe.why.rank,
    ])
      expect(within(list).getByText(text)).toBeTruthy();
  });
});
