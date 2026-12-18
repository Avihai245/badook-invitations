// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import type { PlanView } from '@/features/planning/model/plan';
import { Onboarding } from '@/features/planning/ui/Onboarding';
import { PlanProvider } from '@/features/planning/ui/PlanProvider';
import { UiProvider } from '@/lib/i18n/provider';
import { planningHe } from '@/lib/i18n/planning.he';

// Setting a plan up: what step 1 says for an event with no ready plan, step 3's cards, and the cards as
// radio groups a keyboard can move through with the arrows.

const O = planningHe.onboarding;
const ID = '11111111-1111-4111-8111-111111111111';

const view = (over: Partial<PlanView['invitation']> = {}): PlanView => ({
  invitation: {
    id: ID,
    slug: 's',
    status: 'published',
    eventType: 'wedding',
    date: '2027-06-17',
    timezone: 'Asia/Jerusalem',
    rsvpDeadline: null,
    ...over,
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
  features: { ai: true, export: true, templates: false, seating: true, checkin: true },
});

function mount(over: Partial<PlanView['invitation']> = {}) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="התראה" viewportLabel="התראות" closeLabel="סגירה">
        <HintProvider>
          <PlanProvider id={ID} initial={view(over)}>
            <Onboarding />
          </PlanProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const next = () => fireEvent.click(screen.getByRole('button', { name: O.next }));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ ok: false }) }) as Response),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('step 1: the event', () => {
  it('an event with its own plan says it starts from it', () => {
    mount();
    expect(screen.getByText(O.event.template)).toBeTruthy();
    expect(screen.queryByText(O.event.other)).toBeNull();
    expect(screen.getByText(O.event.body)).toBeTruthy();
  });

  it('"other": the intro doesn’t say a plan was built, right above "no ready plan"', () => {
    mount({ eventType: 'other' });
    expect(screen.queryByText(O.event.body)).toBeNull();
    expect(screen.getByText(O.event.bodyOther)).toBeTruthy();
    expect(O.event.bodyOther).not.toMatch(/תוכנית/);
  });

  it('"other" has no ready plan: only the question of how to start, not a ready plan as well', () => {
    mount({ eventType: 'other' });
    expect(screen.queryByText(O.event.template)).toBeNull();
    expect(screen.getAllByText(O.event.other).length).toBeGreaterThan(0);
    const group = screen.getByRole('radiogroup', { name: O.event.other });
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
  });

  it('the ways to start move with the arrows, one tab stop for the group', () => {
    mount({ eventType: 'other' });
    const group = screen.getByRole('radiogroup', { name: O.event.other });
    const [blank, draft] = within(group).getAllByRole('radio') as [HTMLElement, HTMLElement];
    expect(blank.getAttribute('aria-checked')).toBe('true');
    expect([blank.tabIndex, draft.tabIndex]).toEqual([0, -1]);
    blank.focus();
    fireEvent.keyDown(blank, { key: 'ArrowDown' });
    expect(draft.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(draft);
    expect([blank.tabIndex, draft.tabIndex]).toEqual([-1, 0]);
  });
});

describe('step 3: how the plan follows the invitation', () => {
  it('the recommended card says "recommended" once', () => {
    mount();
    next();
    next();
    const group = screen.getByRole('radiogroup', { name: O.link.title });
    const recommended = within(group).getAllByRole('radio')[1]!;
    expect(recommended.textContent!.split(O.link.recommended)).toHaveLength(2);
  });

  it('the arrows move the choice and the focus; Home and End jump', () => {
    mount();
    next();
    next();
    const group = screen.getByRole('radiogroup', { name: O.link.title });
    const [standalone, recommended, full] = within(group).getAllByRole('radio') as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect([standalone.tabIndex, recommended.tabIndex, full.tabIndex]).toEqual([-1, 0, -1]);
    recommended.focus();
    fireEvent.keyDown(recommended, { key: 'ArrowDown' });
    expect(full.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(full);
    fireEvent.keyDown(full, { key: 'Home' });
    expect(standalone.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(standalone);
    expect([standalone.tabIndex, recommended.tabIndex, full.tabIndex]).toEqual([0, -1, -1]);
  });
});
