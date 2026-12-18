// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { PlanView } from '@/features/planning/model/plan';
import { Onboarding } from '@/features/planning/ui/Onboarding';
import { PlanFrame } from '@/features/planning/ui/PlanFrame';
import { PlanProvider } from '@/features/planning/ui/PlanProvider';
import { PlanSettings } from '@/features/planning/ui/PlanSettings';
import { fmt } from '@/lib/i18n/app';
import { UiProvider } from '@/lib/i18n/provider';
import { planningHe } from '@/lib/i18n/planning.he';

// The planning's locks and lists: "a suggestion from a description" locked on the plan offers the way
// to it (council m88-d3), each delete button of the host's templates and of the AI draft says what it
// deletes (m62-d2), and closing the planning settings gives the focus back to the button that opened
// it, not to the top of the page (m36-d3); after a save in them the focus stays in the form — the
// pressed control is disabled while it saves — so one Escape closes them, a toast over them or not
// (r62-n1).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/app/invitations/x/plan',
}));

const P = planningHe;
const O = P.onboarding;
const ID = '11111111-1111-4111-8111-111111111111';

const SETTINGS = {
  templateKey: 'wedding',
  variant: 'full',
  totalBudget: null,
  vatMode: 'included',
  vatPct: 18,
  guestBasis: 'invited',
  manualAdults: null,
  manualChildren: null,
  manualTables: null,
  integrations: { mode: 'recommended' },
  reminders: { email: false },
  requiredVendors: [],
  onboardingDone: true,
  anchorDate: null,
  headcountSeen: null,
} as unknown as NonNullable<PlanView['settings']>;

const view = (over: Partial<PlanView> = {}): PlanView => ({
  invitation: {
    id: ID,
    slug: 's',
    status: 'published',
    eventType: 'other',
    date: '2027-06-17',
    timezone: 'Asia/Jerusalem',
    rsvpDeadline: null,
  },
  settings: null,
  tasks: [],
  categories: [],
  items: [],
  payments: [],
  vendors: [],
  ideas: [],
  headcount: {
    basis: 'invited',
    adults: 0,
    children: 0,
    guests: 0,
    tables: 0,
    invited: 0,
    confirmedAdults: 0,
    confirmedChildren: 0,
  },
  totals: {
    totalBudget: null,
    planned: 0,
    expected: 0,
    committed: 0,
    paid: 0,
    unpaid: 0,
    remaining: null,
    perGuest: null,
    byCategory: [],
  },
  headcountChange: null,
  facts: { tables: 0, confirmedUnseated: 0, stationReady: false },
  today: '2026-10-03',
  summary: { guests: 0, sent: 0, responses: 0, unpublishedChanges: false },
  dateChanged: false,
  features: { ai: true, export: true, templates: true, seating: true, checkin: true },
  ...over,
});

function mount(v: PlanView, children: ReactNode) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>
          <PlanProvider id={ID} initial={v}>
            {children}
          </PlanProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

/** the planning API: by the path after /planning and the operation, the answer */
function api(route: (path: string, body: Record<string, unknown>) => unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^.*\/planning/, '');
      const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
      const answer = route(path, body) ?? { ok: false };
      return new Response(JSON.stringify(answer), { status: 200 });
    }),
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

describe('a suggestion from a description, not in the plan', () => {
  it('offers the way to Pro beside the locked option', () => {
    api(() => null);
    mount(
      view({ features: { ai: false, export: false, templates: false, seating: true, checkin: true } }),
      <Onboarding />,
    );
    const locked = screen.getByTestId('plan-describe-locked');
    expect(locked.textContent).toContain(fmt(O.event.lockedUpgrade, { plan: 'Pro' }));
    expect(
      within(locked)
        .getByRole('link', { name: fmt(P.common.upgrade, { plan: 'Pro' }) })
        .getAttribute('href'),
    ).toBe('/app/billing?plan=pro');
  });

  it('with the plan there is nothing to offer', () => {
    api(() => null);
    mount(view(), <Onboarding />);
    expect(screen.queryByTestId('plan-describe-locked')).toBeNull();
  });
});

describe('delete buttons say what they delete', () => {
  it('each task of the AI draft', async () => {
    api((path) =>
      path === '/ai'
        ? {
            ok: true,
            draft: {
              tasks: [{ title: 'הזמנת אולם' }, { title: 'צלם לאירוע' }],
              categories: [],
              requiredVendors: [],
            },
          }
        : null,
    );
    mount(view(), <Onboarding />);
    fireEvent.click(screen.getByRole('radio', { name: new RegExp(O.event.describe) }));
    fireEvent.change(screen.getByRole('textbox', { name: O.event.describeLabel }), {
      target: { value: 'מסיבת פרישה לשלושים עובדים' },
    });
    fireEvent.click(screen.getByRole('button', { name: O.event.describeCta }));
    expect(
      await screen.findByRole('button', { name: fmt(O.event.draftDelete, { name: 'הזמנת אולם' }) }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: fmt(O.event.draftDelete, { name: 'צלם לאירוע' }) }),
    ).toBeTruthy();
    expect(screen.queryAllByRole('button', { name: P.common.delete })).toHaveLength(0);
  });

  it('each of the host’s templates', async () => {
    api((path, body) =>
      path === '/templates' && body.op === 'list'
        ? {
            ok: true,
            templates: [
              { id: 'a', name: 'חתונה קטנה בגן', tasks: 12 },
              { id: 'b', name: 'בר מצווה', tasks: 8 },
            ],
          }
        : null,
    );
    mount(view({ settings: SETTINGS }), <PlanSettings open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByRole('button', {
        name: fmt(P.templates.delete, { name: 'חתונה קטנה בגן' }),
      }),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('button', { name: fmt(P.templates.delete, { name: 'בר מצווה' }) }),
    ).toBeTruthy();
  });
});

describe('the planning settings', () => {
  it('closing them gives the focus back to the button that opened them', async () => {
    api(() => null);
    mount(
      view({ settings: SETTINGS }),
      <PlanFrame tool="overview" title="תכנון" description="">
        <p>…</p>
      </PlanFrame>,
    );
    const opener = screen.getByRole('button', { name: P.settings.open });
    opener.focus();
    fireEvent.click(opener);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getAllByRole('button', { name: P.common.close })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  /**
   * The planning API with the saves held until `release()`, so the test sees the control disabled
   * meanwhile — and the focus falling to the window's frame, as in a browser (council r62-n1; jsdom
   * keeps it on the disabled control).
   */
  function heldApi() {
    let held: (() => void) | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = url.replace(/^.*\/planning/, '');
        const body = JSON.parse((init?.body as string | undefined) ?? '{}') as Record<string, unknown>;
        let answer: unknown = { ok: false };
        if (path === '/templates' && body.op === 'list') answer = { ok: true, templates: [] };
        if (path === '/templates' && body.op === 'save')
          answer = { ok: true, template: { id: 'n', name: String(body.name), tasks: 3 } };
        if (path === '' && body.op === 'settings')
          answer = {
            ok: true,
            view: view({ settings: { ...SETTINGS, integrations: { mode: 'recommended', vendors: false } } }),
          };
        if (body.op !== 'list') await new Promise<void>((resolve) => (held = resolve));
        return new Response(JSON.stringify(answer), { status: 200 });
      }),
    );
    return {
      /** the control was disabled while saving: the focus falls to the window's frame */
      async dropFocus(control: HTMLElement) {
        await waitFor(() => expect(held).not.toBeNull());
        await waitFor(() => expect((control as HTMLButtonElement).disabled).toBe(true));
        act(() => screen.getByRole('dialog').focus());
        expect(document.activeElement?.getAttribute('role')).toBe('dialog');
      },
      release: () => act(async () => held?.()),
    };
  }

  async function openSettings() {
    mount(
      view({ settings: SETTINGS }),
      <PlanFrame tool="overview" title="תכנון" description="">
        <p>…</p>
      </PlanFrame>,
    );
    const opener = screen.getByRole('button', { name: P.settings.open });
    opener.focus();
    fireEvent.click(opener);
    return { opener, dialog: within(await screen.findByRole('dialog')) };
  }

  it('after "save as a template" the focus goes to the name field, and one Escape closes them', async () => {
    const server = heldApi();
    const { opener, dialog } = await openSettings();
    const field = dialog.getByRole('textbox', { name: P.templates.name });
    fireEvent.change(field, { target: { value: 'החתונה שלנו' } });
    const save = dialog.getByRole('button', { name: P.templates.save });
    save.focus();
    fireEvent.click(save);
    await server.dropFocus(save);
    await server.release();
    expect(await screen.findByText(P.templates.saved)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field));

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('after a setting is changed the focus is back on its switch', async () => {
    const server = heldApi();
    const { dialog } = await openSettings();
    const vendors = dialog.getByRole('switch', { name: P.settings.integrations.vendors });
    vendors.focus();
    fireEvent.click(vendors);
    await server.dropFocus(vendors);
    await server.release();
    expect(await screen.findByText(P.settings.saved)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(vendors));
  });
});
