// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { NO_OVERRIDES, FEATURES } from '@/features/flags/features';
import type { PlanView, RawPlanState } from '@/features/planning/model/plan';
import { composeView } from '@/features/planning/server/view';
import { PlanProvider } from '@/features/planning/ui/PlanProvider';
import { QuickAdd } from '@/features/planning/ui/QuickAdd';
import { planningHe } from '@/lib/i18n/planning.he';
import { UiProvider } from '@/lib/i18n/provider';

// The phone's quick add (jsdom, the server faked): Enter in any field adds — an expense or a vendor
// too, whose forms have more than one field (the footer's button is the form's own submit button); an
// expense without a sum says so at the field instead of doing nothing; an address typed without
// https:// is a link idea, as on the ideas board.

const Q = planningHe.quick;
const ID = '11111111-1111-4111-8111-111111111111';
const CAT = '55555555-5555-4555-8555-555555555555';
const NOW = Date.parse('2026-10-03T09:00:00Z');

const raw: RawPlanState = {
  invitation: {
    id: ID,
    slug: 's',
    status: 'published',
    eventType: 'wedding',
    date: '2027-06-17',
    timezone: 'Asia/Jerusalem',
    rsvpDeadline: null,
  },
  settings: {
    templateKey: 'wedding',
    variant: 'default',
    totalBudget: 100000,
    vatMode: 'included',
    vatPct: 18,
    guestBasis: 'invited',
    manualAdults: 100,
    manualChildren: 10,
    manualTables: 12,
    integrations: { mode: 'recommended' },
    reminders: {},
    requiredVendors: [],
    onboardingDone: true,
    anchorDate: '2027-06-17',
    headcountSeen: null,
  } as unknown as RawPlanState['settings'],
  tasks: [],
  categories: [
    {
      id: CAT,
      key: 'venue',
      name: null,
      plannedAmount: 0,
      costBasis: 'fixed',
      unitPrice: null,
      childPrice: null,
      required: true,
      sort: 10,
    },
  ],
  items: [],
  payments: [],
  vendors: [],
  ideas: [],
  headcount: {
    basis: 'manual',
    adults: 100,
    children: 10,
    guests: 110,
    tables: 12,
    invited: 80,
    confirmedAdults: 0,
    confirmedChildren: 0,
  },
  totals: {
    totalBudget: 100000,
    planned: 0,
    expected: 0,
    committed: 0,
    paid: 0,
    unpaid: 0,
    remaining: 100000,
    perGuest: null,
    byCategory: [],
  },
  headcountChange: null,
  facts: { tables: 0, confirmedUnseated: 0, stationReady: false },
} as RawPlanState;

const view: PlanView = composeView(
  raw,
  { eventType: 'wedding', status: 'published', unpublishedChanges: false, guests: 80, sent: 0, responses: 0 },
  { plan: 'pro', admin: false, overrides: NO_OVERRIDES, available: new Set(FEATURES) },
  NOW,
);

let posts: { url: string; body: Record<string, unknown> }[];

beforeEach(() => {
  posts = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST')
        posts.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      const body = url.endsWith('/planning') ? { ok: true, view } : { ok: true };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function quick(kind: string) {
  render(
    <UiProvider locale="he">
      <ToastProvider label="alert" viewportLabel="alerts" closeLabel="close">
        <PlanProvider id={ID} initial={view}>
          <QuickAdd />
        </PlanProvider>
      </ToastProvider>
    </UiProvider>,
  );
  fireEvent.pointerDown(screen.getByTestId('plan-quick-add'), { button: 0 });
  fireEvent.click(await screen.findByRole('menuitem', { name: kind }));
  const dialog = within(await screen.findByRole('dialog'));
  const add = dialog.getByRole('button', { name: Q.add }) as HTMLButtonElement;
  return { dialog, add };
}

/** What pressing Enter in a field does: the form's implicit submission, through its submit button. */
function pressEnter(add: HTMLButtonElement) {
  expect(add.type).toBe('submit');
  expect(add.form).toBeTruthy();
  fireEvent.submit(add.form!);
}

const posted = (path: string) => posts.filter((p) => p.url.endsWith(`/planning/${path}`)).map((p) => p.body);

describe('the quick add', () => {
  it('a tap on the dimmed page keeps what was typed (r60-n0): a vendor, a task; an empty form still closes', async () => {
    // jsdom has no PointerEvent: a mouse event with the pointer's fields is enough for Radix
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerId = 1;
        pointerType = 'mouse';
      },
    );
    /** a tap outside the dialog, once it listens for one */
    const tapOutside = async () => {
      await act(() => new Promise((r) => setTimeout(r, 0)));
      // (Radix waits for the tap's click)
      fireEvent.pointerDown(document.body, { button: 0 });
      fireEvent.pointerUp(document.body, { button: 0 });
      fireEvent.click(document.body, { button: 0 });
    };
    for (const [kind, label] of [
      ['ספק', Q.vendor.name],
      ['משימה', Q.task.name],
    ] as const) {
      const { dialog } = await quick(kind);
      fireEvent.change(dialog.getByLabelText(label), { target: { value: 'פרחי השרון' } });
      await tapOutside();
      expect(screen.getByRole('dialog'), kind).toBeTruthy();
      expect((dialog.getByLabelText(label) as HTMLInputElement).value).toBe('פרחי השרון');
      cleanup();
    }
    await quick('ספק');
    await tapOutside();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Enter adds an expense: the add button is the form’s own submit button', async () => {
    const { dialog, add } = await quick('הוצאה');
    fireEvent.change(dialog.getByLabelText(Q.expense.name), { target: { value: 'מקדמה לאולם' } });
    fireEvent.change(dialog.getByLabelText(Q.expense.amount, { exact: false }), {
      target: { value: '5,000' },
    });
    expect(add.form!.contains(dialog.getByLabelText(Q.expense.name))).toBe(true);
    pressEnter(add);
    await waitFor(() =>
      expect(posted('budget')).toEqual([
        { op: 'item_save', item: { categoryId: CAT, title: 'מקדמה לאולם', estimate: 5000 } },
      ]),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Enter adds a vendor', async () => {
    const { dialog, add } = await quick('ספק');
    fireEvent.change(dialog.getByLabelText(Q.vendor.name), { target: { value: 'פרחי השרון' } });
    fireEvent.change(dialog.getByLabelText(Q.vendor.phone), { target: { value: '0521112233' } });
    pressEnter(add);
    await waitFor(() =>
      expect(posted('vendors')).toEqual([
        { op: 'save', vendor: { name: 'פרחי השרון', phone: '0521112233' } },
      ]),
    );
  });

  it('an expense without a sum says so at the field, and saves nothing', async () => {
    const { dialog, add } = await quick('הוצאה');
    fireEvent.change(dialog.getByLabelText(Q.expense.name), { target: { value: 'בלי סכום' } });
    fireEvent.click(add);
    const amount = dialog.getByLabelText(Q.expense.amount, { exact: false });
    await waitFor(() => expect(dialog.getByText(Q.expense.amountMissing)).toBeTruthy());
    expect(amount.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(amount);
    expect(posted('budget')).toEqual([]);
    expect(screen.getByRole('dialog')).toBeTruthy();
    // typing a sum takes the message away
    fireEvent.change(amount, { target: { value: '300' } });
    expect(dialog.queryByText(Q.expense.amountMissing)).toBeNull();
  });

  it('an address without https:// is a link idea', async () => {
    const { dialog, add } = await quick('רעיון');
    fireEvent.change(dialog.getByLabelText(Q.idea.text), { target: { value: 'example.org/cake' } });
    pressEnter(add);
    await waitFor(() =>
      expect(posted('ideas')).toEqual([
        { op: 'save', idea: { type: 'link', url: 'https://example.org/cake' } },
      ]),
    );
  });
});
