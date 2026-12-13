// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { NO_OVERRIDES, FEATURES } from '@/features/flags/features';
import type { PlanTask, PlanView, RawPlanState } from '@/features/planning/model/plan';
import { composeView } from '@/features/planning/server/view';
import { PlanProvider, usePlan } from '@/features/planning/ui/PlanProvider';
import { DELETE_UNDO_MS, useTaskActions } from '@/features/planning/ui/tasks/useTaskActions';
import { UiProvider } from '@/lib/i18n/provider';
import { planningTasksHe } from '@/lib/i18n/planning-tasks.he';
import { planningHe } from '@/lib/i18n/planning.he';

// The tasks' actions as the screen uses them (jsdom, the server faked): a delete waits out its Undo window
// before it is sent, so Undo re-creates nothing (a template's task keeps its template link); leaving sends
// it at once; and an Undo for a task that is gone sends nothing.

const T = planningTasksHe;
const C = planningHe.common;
const ID = '11111111-1111-4111-8111-111111111111';
const TPL = '44444444-4444-4444-8444-444444444441';
const OWN = '44444444-4444-4444-8444-444444444442';
const NOW = Date.parse('2026-10-03T09:00:00Z');

const task = (over: Partial<PlanTask> = {}): PlanTask => ({
  id: OWN,
  title: 'לסגור צלם',
  notes: 'שלושה צלמים להשוות',
  dueDate: '2027-01-10',
  dueIsManual: false,
  offsetDays: -158,
  status: 'todo',
  category: 'photographer',
  priority: 0,
  assignee: null,
  budgetItemId: null,
  vendorId: null,
  systemKey: null,
  tplKey: null,
  suggestHide: false,
  completedAt: null,
  sort: 20,
  ...over,
});
// a template's task nobody renamed: the template names it, so it has no title of its own
const templateTask = task({
  id: TPL,
  title: null,
  notes: null,
  tplKey: 'set_budget',
  offsetDays: -410,
  sort: 10,
});

const raw = (tasks: PlanTask[]): RawPlanState => ({
  invitation: {
    id: ID,
    slug: 's',
    status: 'published',
    eventType: 'wedding',
    date: '2027-06-17',
    timezone: 'Asia/Jerusalem',
    rsvpDeadline: null,
  },
  settings: null,
  tasks,
  categories: [],
  items: [],
  payments: [],
  vendors: [],
  ideas: [],
  headcount: {
    basis: 'manual',
    adults: 100,
    children: 0,
    guests: 100,
    tables: 0,
    invited: 80,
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
});
const makeView = (tasks: PlanTask[]): PlanView =>
  composeView(
    raw(tasks),
    {
      eventType: 'wedding',
      status: 'published',
      unpublishedChanges: false,
      guests: 80,
      sent: 0,
      responses: 0,
    },
    { plan: 'pro', admin: false, overrides: NO_OVERRIDES, available: new Set(FEATURES) },
    NOW,
  );

type Sent = { url: string; body: Record<string, unknown>; keepalive: boolean };
let sent: Sent[];
/** the tasks the server has */
let stored: Map<string, PlanTask>;
/** the status the next delete answers with */
let deleteStatus: number;

/** The server, faked like the route answers: a save for an id it does not have and no title is refused. */
function fakeServer(tasks: PlanTask[]) {
  sent = [];
  stored = new Map(tasks.map((x) => [x.id, x]));
  deleteStatus = 200;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sent.push({ url, body, keepalive: init?.keepalive === true });
      let status = 200;
      let answer: Record<string, unknown> = { ok: true };
      if (body.op === 'save') {
        const given = body.task as Partial<PlanTask> & { id: string };
        const old = stored.get(given.id);
        if (!old && given.title === undefined) {
          status = 404;
          answer = { ok: false, code: 'task_not_found' };
        } else {
          const saved = { ...task({ id: given.id }), ...old, ...given } as PlanTask;
          stored.set(saved.id, saved);
          answer = { ok: true, task: saved };
        }
      } else if (body.op === 'delete') {
        status = deleteStatus;
        if (status === 200) for (const id of body.ids as string[]) stored.delete(id);
        answer = status === 200 ? { ok: true, deleted: 1 } : { ok: false, code: 'server_error' };
      }
      return { status, ok: status < 300, json: async () => answer };
    }),
  );
}

function mount(tasks: PlanTask[] = [templateTask, task()]) {
  fakeServer(tasks);
  const view = makeView(tasks);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <UiProvider locale="he">
      <ToastProvider label="alert" viewportLabel="alerts" closeLabel="close">
        <PlanProvider id={ID} initial={view}>
          {children}
        </PlanProvider>
      </ToastProvider>
    </UiProvider>
  );
  return renderHook(() => ({ actions: useTaskActions(), plan: usePlan() }), { wrapper });
}
type Mounted = ReturnType<typeof mount>;

const ids = (h: Mounted) => h.result.current.plan.view.tasks.map((x) => x.id);
const find = (h: Mounted, id: string) => h.result.current.plan.view.tasks.find((x) => x.id === id)!;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const deletes = () => sent.filter((s) => s.body.op === 'delete');
const saves = () => sent.filter((s) => s.body.op === 'save');
const undoButtons = () => screen.queryAllByRole('button', { name: C.undo });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('deleting a task, with Undo', () => {
  it('a template task leaves the list at once, nothing is sent while Undo is possible, and Undo brings it back as it was', async () => {
    const h = mount();
    const before = find(h, TPL);
    act(() => h.result.current.actions.remove(before));
    expect(ids(h)).not.toContain(TPL);
    // the delete is not on the server yet: the line does not say "saved"
    expect(h.result.current.plan.status).toBe('saving');
    expect(sent).toHaveLength(0);
    expect(screen.getAllByText(T.toast.deleted).length).toBeGreaterThan(0);

    fireEvent.click(undoButtons()[0]!);
    // the same task, template link and offset from the event's date included, and nothing re-created
    expect(find(h, TPL)).toEqual(before);
    expect(find(h, TPL)).toMatchObject({ title: null, tplKey: 'set_budget', offsetDays: -410 });
    expect(h.result.current.plan.status).toBe('saved');
    expect(screen.getAllByText(T.toast.restored).length).toBeGreaterThan(0);
    await advance(DELETE_UNDO_MS * 2);
    expect(sent).toHaveLength(0);
    expect(stored.has(TPL)).toBe(true);
  });

  it('a renamed template task keeps its template key through delete and Undo', async () => {
    const renamed = { ...templateTask, title: 'M58 שם חדש לתבנית', tplKey: 'update_details', offsetDays: 12 };
    const h = mount([renamed]);
    act(() => h.result.current.actions.remove(find(h, TPL)));
    fireEvent.click(undoButtons()[0]!);
    await advance(DELETE_UNDO_MS * 2);
    expect(find(h, TPL)).toMatchObject({ tplKey: 'update_details', offsetDays: 12 });
    expect(stored.get(TPL)).toMatchObject({ tplKey: 'update_details', offsetDays: 12 });
    expect(sent).toHaveLength(0);
  });

  it('the delete goes out when the window runs out, and its Undo goes with it', async () => {
    const h = mount();
    act(() => h.result.current.actions.remove(find(h, OWN)));
    await advance(DELETE_UNDO_MS - 1);
    expect(sent).toHaveLength(0);
    await advance(1);
    expect(deletes()).toEqual([
      { url: `/api/invitations/${ID}/planning/tasks`, body: { op: 'delete', ids: [OWN] }, keepalive: false },
    ]);
    expect(stored.has(OWN)).toBe(false);
    expect(h.result.current.plan.status).toBe('saved');
    expect(ids(h)).not.toContain(OWN);
    // the toast closes as the delete is sent: there is no Undo left to press
    await advance(500);
    expect(undoButtons()).toHaveLength(0);
  });

  it('a delete that does not go through puts the task back and says so', async () => {
    const h = mount();
    deleteStatus = 500;
    act(() => h.result.current.actions.remove(find(h, OWN)));
    await advance(DELETE_UNDO_MS);
    expect(deletes()).toHaveLength(1);
    expect(ids(h)).toContain(OWN);
    expect(h.result.current.plan.status).toBe('failed');
    expect(screen.getAllByText(C.failed).length).toBeGreaterThan(0);
  });

  it('a task whose delete is waiting stays off the list when the plan is read again', () => {
    const h = mount();
    const own = find(h, OWN);
    act(() => h.result.current.actions.remove(own));
    act(() => h.result.current.plan.setView((v) => ({ ...v, tasks: [...v.tasks, { ...own }] })));
    expect(ids(h)).toEqual([TPL]);
  });
});

describe('leaving before the Undo window runs out', () => {
  it('another screen of the app (the actions unmount): the delete goes out at once', () => {
    const h = mount();
    act(() => h.result.current.actions.remove(find(h, OWN)));
    h.unmount();
    expect(deletes()).toEqual([
      { url: `/api/invitations/${ID}/planning/tasks`, body: { op: 'delete', ids: [OWN] }, keepalive: true },
    ]);
  });

  it('closing the page sends every waiting delete in one request, with keepalive', async () => {
    const h = mount();
    act(() => h.result.current.actions.remove(find(h, OWN)));
    act(() => h.result.current.actions.remove(find(h, TPL)));
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(deletes()).toHaveLength(1);
    expect(deletes()[0]).toMatchObject({ keepalive: true, body: { op: 'delete' } });
    expect((deletes()[0]!.body.ids as string[]).sort()).toEqual([TPL, OWN].sort());
    expect(h.result.current.plan.status).toBe('saved');
    // sent once: the window running out later sends nothing more
    await advance(DELETE_UNDO_MS * 2);
    expect(deletes()).toHaveLength(1);
  });

  it('another app on a phone (the page goes out of view): the delete goes out at once', () => {
    const h = mount();
    act(() => h.result.current.actions.remove(find(h, OWN)));
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    visibility.mockRestore();
    expect(deletes()).toEqual([
      expect.objectContaining({ body: { op: 'delete', ids: [OWN] }, keepalive: true }),
    ]);
  });
});

describe('an Undo for a task that is gone', () => {
  it('an older toast’s Undo for a task deleted meanwhile sends no save', async () => {
    const h = mount();
    await act(() => h.result.current.actions.complete(find(h, OWN)));
    await act(() => h.result.current.actions.reopen(find(h, OWN)));
    act(() => h.result.current.actions.remove(find(h, OWN)));
    expect(saves()).toHaveLength(2);
    // the tick toast's Undo (the older of the two)
    fireEvent.click(undoButtons()[0]!);
    await advance(0);
    expect(saves()).toHaveLength(2);
    expect(ids(h)).not.toContain(OWN);
    await advance(DELETE_UNDO_MS);
    expect(deletes()).toHaveLength(1);
    // and once the delete is on the server, a late change to the task sends nothing either
    let done = true;
    await act(async () => {
      done = await h.result.current.actions.update(
        { ...task(), status: 'done', derived: null },
        { status: 'todo' },
      );
    });
    expect(done).toBe(false);
    expect(saves()).toHaveLength(2);
  });

  it('a task deleted elsewhere (the server no longer has it) leaves the list when a change to it is refused', async () => {
    const h = mount();
    stored.delete(OWN);
    let done = true;
    await act(async () => {
      done = await h.result.current.actions.update(find(h, OWN), { status: 'done' });
    });
    expect(done).toBe(false);
    expect(saves()).toHaveLength(1);
    expect(ids(h)).toEqual([TPL]);
    expect(screen.getAllByText(T.toast.gone).length).toBeGreaterThan(0);
  });
});
