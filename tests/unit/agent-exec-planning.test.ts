import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostDeps } from '@/features/invitations/server/host-api';
import type { PlanView, RawPlanState } from '@/features/planning/model/plan';

vi.mock('server-only', () => ({}));

const env = vi.hoisted(() => ({ INVITES_PLANNING: true }));
vi.mock('@/lib/env', () => ({ serverEnv: () => env }));

const DEPS = vi.hoisted(() => ({ newId: vi.fn() }));
vi.mock('@/features/planning/server/deps', () => ({ planningDeps: DEPS }));

const api = vi.hoisted(() => ({
  loadPlan: vi.fn(),
  taskOperation: vi.fn(),
  budgetOperation: vi.fn(),
  vendorOperation: vi.fn(),
  ideaOperation: vi.fn(),
  rawState: vi.fn(),
}));
vi.mock('@/features/planning/server/api', () => ({
  loadPlan: api.loadPlan,
  taskOperation: api.taskOperation,
}));
vi.mock('@/features/planning/server/budget', () => ({ budgetOperation: api.budgetOperation }));
vi.mock('@/features/planning/server/vendors', () => ({ vendorOperation: api.vendorOperation }));
vi.mock('@/features/planning/server/ideas', () => ({ ideaOperation: api.ideaOperation }));
vi.mock('@/features/planning/server/types', () => ({ rawState: api.rawState }));

const { planningTools } = await import('@/features/agent-exec/tools/planning');
const { inputSchemaOf } = await import('@/features/agent-exec/server/registry');
import type { ToolContext, ToolDef } from '@/features/agent-exec/server/registry';

const USER = '22222222-2222-4222-8222-222222222222';
const EVENT = '11111111-1111-4111-8111-111111111111';
const TASK = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ITEM = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CAT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VENDOR = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const NEW1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
const NEW2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

const tool = (name: string): ToolDef => {
  const t = planningTools.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};

const features = vi.fn(async (): Promise<ReadonlySet<string>> => new Set(['planning']));
const ctx = (): ToolContext => ({
  userId: USER,
  email: null,
  actingAs: false,
  deps: { features } as unknown as HostDeps,
  base: 'https://example.test',
  invitationId: EVENT,
  now: () => Date.parse('2027-01-01T10:00:00Z'),
  upload: async () => null,
});

const ok = (body: Record<string, unknown> = {}) => ({ status: 200, body: { ok: true, ...body } });

const raw = (): RawPlanState =>
  ({
    invitation: {
      id: EVENT,
      slug: 's',
      status: 'published',
      eventType: 'wedding',
      date: '2027-06-17',
      timezone: null,
      rsvpDeadline: null,
    },
    settings: { templateKey: 'blank', integrations: {} },
    tasks: [
      {
        id: TASK,
        title: 'להזמין צלם',
        notes: null,
        dueDate: '2027-02-01',
        dueIsManual: false,
        offsetDays: -120,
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
        sort: 1,
      },
    ],
    categories: [
      {
        id: CAT,
        key: 'photographer',
        name: null,
        plannedAmount: 8000,
        costBasis: 'fixed',
        unitPrice: null,
        childPrice: null,
        required: true,
        sort: 1,
      },
    ],
    items: [
      {
        id: ITEM,
        categoryId: CAT,
        vendorId: null,
        title: 'צלם',
        estimate: 7000,
        quoted: null,
        final: null,
        status: 'estimate',
        vatIncluded: null,
        attachments: [],
        notes: null,
        sort: 1,
      },
    ],
    payments: [],
    vendors: [
      {
        id: VENDOR,
        name: 'סטודיו אור',
        category: 'photographer',
        phone: '+972500000000',
        email: null,
        url: null,
        status: 'quote',
        quoteAmount: 7500,
        paymentTerms: null,
        included: null,
        rating: null,
        notes: 'secret notes',
        attachments: [],
        sort: 1,
      },
    ],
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
      totalBudget: 100000,
      planned: 8000,
      expected: 7000,
      committed: 0,
      paid: 0,
      unpaid: 0,
      remaining: 92000,
      perGuest: null,
      byCategory: [],
    },
    headcountChange: null,
    facts: { tables: 0, confirmedUnseated: 0, stationReady: false },
  }) as unknown as RawPlanState;

const writes = () =>
  [api.taskOperation, api.budgetOperation, api.vendorOperation, api.ideaOperation].flatMap(
    (f) => f.mock.calls,
  );

beforeEach(() => {
  vi.clearAllMocks();
  env.INVITES_PLANNING = true;
  features.mockImplementation(async () => new Set(['planning']));
  let n = 0;
  DEPS.newId.mockImplementation(() => [NEW1, NEW2][n++]);
  api.rawState.mockResolvedValue(raw());
});

describe('planning tools: definitions', () => {
  it('has the expected tools, groups and risk levels', () => {
    const risks = Object.fromEntries(planningTools.map((t) => [t.name, t.risk]));
    expect(risks).toEqual({
      get_plan: 'R0',
      add_tasks: 'R1',
      update_task: 'R1',
      add_budget_item: 'R1',
      update_budget_item: 'R1',
      add_vendor: 'R1',
      delete_planning_item: 'R2',
      remove_added_planning_items: 'R1',
    });
    for (const t of planningTools) {
      expect(t.group).toBe('planning');
      expect(t.event).toBe(true);
      expect(() => inputSchemaOf(t)).not.toThrow();
    }
    expect(tool('remove_added_planning_items').hidden).toBe(true);
    expect(typeof tool('delete_planning_item').preview).toBe('function');
  });

  it('rejects bad input', () => {
    const add = tool('add_tasks').input;
    expect(add.safeParse({ invitationId: EVENT, tasks: [{ title: 'x' }] }).success).toBe(true);
    expect(add.safeParse({ invitationId: EVENT, tasks: [] }).success).toBe(false);
    expect(add.safeParse({ invitationId: 'nope', tasks: [{ title: 'x' }] }).success).toBe(false);
    expect(add.safeParse({ invitationId: EVENT, tasks: [{ title: 'x' }], userId: USER }).success).toBe(false);
    expect(
      add.safeParse({ invitationId: EVENT, tasks: Array.from({ length: 21 }, () => ({ title: 'x' })) })
        .success,
    ).toBe(false);
    expect(add.safeParse({ invitationId: EVENT, tasks: [{ title: 'x', dueDate: '1.2.27' }] }).success).toBe(
      false,
    );
    const upd = tool('update_task').input;
    expect(upd.safeParse({ invitationId: EVENT, taskId: TASK, status: 'finished' }).success).toBe(false);
    expect(
      tool('add_budget_item').input.safeParse({
        invitationId: EVENT,
        categoryId: CAT,
        title: 'x',
        estimate: -1,
      }).success,
    ).toBe(false);
    expect(
      tool('delete_planning_item').input.safeParse({ invitationId: EVENT, kind: 'guest', ids: [TASK] })
        .success,
    ).toBe(false);
  });
});

describe('feature off', () => {
  it('answers feature_off when the deployment has no planning, without calling the API', async () => {
    env.INVITES_PLANNING = false;
    const out = await tool('get_plan').run(ctx(), { invitationId: EVENT });
    expect(out).toMatchObject({ ok: false, error: 'feature_off' });
    expect(api.loadPlan).not.toHaveBeenCalled();
  });

  it('answers feature_off when the event has planning switched off', async () => {
    features.mockImplementation(async () => new Set(['seating']));
    const out = await tool('add_tasks').run(ctx(), { invitationId: EVENT, tasks: [{ title: 'x' }] });
    expect(out).toMatchObject({ ok: false, error: 'feature_off' });
    expect(features).toHaveBeenCalledWith(EVENT);
    expect(writes()).toHaveLength(0);
    const preview = await tool('delete_planning_item').preview!(ctx(), {
      invitationId: EVENT,
      kind: 'task',
      ids: [TASK],
    });
    expect(preview).toMatchObject({ error: 'feature_off' });
  });

  it("passes the API's own feature_off through", async () => {
    api.loadPlan.mockResolvedValue({
      status: 403,
      body: { ok: false, code: 'feature_off', feature: 'planning', reason: 'plan' },
    });
    const out = await tool('get_plan').run(ctx(), { invitationId: EVENT });
    expect(out).toMatchObject({ ok: false, error: 'feature_off', details: { feature: 'planning' } });
  });
});

describe('get_plan', () => {
  it('reads the plan as the session user and answers compactly', async () => {
    const view = {
      ...raw(),
      today: '2027-03-01',
      tasks: raw().tasks.map((t) => ({ ...t, derived: null })),
      dateChanged: false,
    } as unknown as PlanView;
    api.loadPlan.mockResolvedValue(ok({ view }));
    const out = await tool('get_plan').run(ctx(), { invitationId: EVENT });
    expect(api.loadPlan).toHaveBeenCalledWith(USER, EVENT, DEPS);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    const data = out.data as ReturnType<typeof import('@/features/agent-exec/tools/planning').compactPlan>;
    expect(data.tasks).toMatchObject({ total: 1, open: 1, overdue: 1 });
    expect(data.tasks.list[0]).toEqual({
      id: TASK,
      title: 'להזמין צלם',
      status: 'todo',
      due: '2027-02-01',
      category: 'photographer',
    });
    expect(data.budget).toMatchObject({
      totalBudget: 100000,
      categories: [{ id: CAT, name: 'photographer', planned: 8000 }],
    });
    expect(data.budget.items[0]).toMatchObject({ id: ITEM, amount: 7000 });
    expect(data.vendors[0]).toEqual({
      id: VENDOR,
      name: 'סטודיו אור',
      category: 'photographer',
      status: 'quote',
      quote: 7500,
    });
    // contact details and notes stay out of the model's view
    expect(JSON.stringify(out.data)).not.toContain('+972');
    expect(JSON.stringify(out.data)).not.toContain('secret');
    expect(out.card?.link?.href).toBe(`/app/invitations/${EVENT}/plan`);
    expect(out.changed).toBeUndefined();
  });
});

describe('tasks', () => {
  it('add_tasks saves each task with its own id and undoes by deleting exactly those', async () => {
    api.taskOperation.mockResolvedValue(ok({ task: {} }));
    const out = await tool('add_tasks').run(ctx(), {
      invitationId: EVENT,
      tasks: [{ title: 'לבחור אולם', dueDate: '2027-02-10', priority: true }, { title: 'טעימות' }],
    });
    expect(api.taskOperation).toHaveBeenNthCalledWith(
      1,
      USER,
      EVENT,
      {
        op: 'save',
        task: { id: NEW1, title: 'לבחור אולם', dueDate: '2027-02-10', dueIsManual: true, priority: 1 },
      },
      DEPS,
    );
    expect(api.taskOperation).toHaveBeenNthCalledWith(
      2,
      USER,
      EVENT,
      { op: 'save', task: { id: NEW2, title: 'טעימות' } },
      DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      data: { added: [NEW1, NEW2] },
      undo: {
        tool: 'remove_added_planning_items',
        input: { invitationId: EVENT, kind: 'task', ids: [NEW1, NEW2] },
      },
      changed: ['planning'],
    });
  });

  it('add_tasks keeps what was added when a later task is refused', async () => {
    api.taskOperation
      .mockResolvedValueOnce(ok({ task: {} }))
      .mockResolvedValueOnce({ status: 422, body: { ok: false, code: 'too_many' } });
    const out = await tool('add_tasks').run(ctx(), {
      invitationId: EVENT,
      tasks: [{ title: 'a' }, { title: 'b' }],
    });
    expect(out).toMatchObject({
      ok: true,
      data: { added: [NEW1], notAdded: 1, error: 'too_many' },
      undo: { input: { ids: [NEW1] } },
    });
  });

  it('add_tasks returns the error when nothing was added', async () => {
    api.taskOperation.mockResolvedValue({ status: 404, body: { ok: false, code: 'not_found' } });
    const out = await tool('add_tasks').run(ctx(), { invitationId: EVENT, tasks: [{ title: 'a' }] });
    expect(out).toMatchObject({ ok: false, error: 'not_found' });
  });

  it('update_task writes the change and an undo with the previous values', async () => {
    api.taskOperation.mockResolvedValue(ok({ task: {} }));
    const out = await tool('update_task').run(ctx(), {
      invitationId: EVENT,
      taskId: TASK,
      status: 'done',
      dueDate: '2027-03-01',
    });
    expect(api.rawState).toHaveBeenCalledWith(DEPS, EVENT, USER);
    expect(api.taskOperation).toHaveBeenCalledWith(
      USER,
      EVENT,
      { op: 'save', task: { id: TASK, status: 'done', dueDate: '2027-03-01', dueIsManual: true } },
      DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      undo: {
        tool: 'update_task',
        input: {
          invitationId: EVENT,
          taskId: TASK,
          status: 'todo',
          dueDate: '2027-02-01',
          dueIsManual: false,
        },
      },
      changed: ['planning'],
    });
    // the undo is itself a valid input of the same tool
    if (out.ok) expect(tool('update_task').input.safeParse(out.undo!.input).success).toBe(true);
  });

  it('update_task refuses an id not in the plan, and an empty change, without writing', async () => {
    const other = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    expect(
      await tool('update_task').run(ctx(), { invitationId: EVENT, taskId: other, status: 'done' }),
    ).toMatchObject({ ok: false, error: 'not_found' });
    expect(await tool('update_task').run(ctx(), { invitationId: EVENT, taskId: TASK })).toMatchObject({
      ok: false,
      error: 'invalid',
    });
    expect(writes()).toHaveLength(0);
  });
});

describe('budget and vendors', () => {
  it('add_budget_item saves an item under its category, undo deletes it', async () => {
    api.budgetOperation.mockResolvedValue(ok({ item: {}, payments: [] }));
    const out = await tool('add_budget_item').run(ctx(), {
      invitationId: EVENT,
      categoryId: CAT,
      title: 'מגנטים',
      quoted: 2500,
      status: 'quoted',
    });
    expect(api.budgetOperation).toHaveBeenCalledWith(
      USER,
      EVENT,
      {
        op: 'item_save',
        item: { id: NEW1, categoryId: CAT, title: 'מגנטים', quoted: 2500, status: 'quoted' },
      },
      DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      data: { itemId: NEW1 },
      undo: {
        tool: 'remove_added_planning_items',
        input: { invitationId: EVENT, kind: 'budget_item', ids: [NEW1] },
      },
      changed: ['planning'],
    });
  });

  it('update_budget_item undoes to the previous values', async () => {
    api.budgetOperation.mockResolvedValue(ok({ item: {}, payments: [] }));
    const out = await tool('update_budget_item').run(ctx(), {
      invitationId: EVENT,
      itemId: ITEM,
      final: 7200,
      status: 'booked',
    });
    expect(api.budgetOperation).toHaveBeenCalledWith(
      USER,
      EVENT,
      { op: 'item_save', item: { id: ITEM, final: 7200, status: 'booked' } },
      DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      undo: {
        tool: 'update_budget_item',
        input: { invitationId: EVENT, itemId: ITEM, final: null, status: 'estimate' },
      },
    });
    if (out.ok) expect(tool('update_budget_item').input.safeParse(out.undo!.input).success).toBe(true);
  });

  it('add_vendor saves the vendor, undo deletes it', async () => {
    api.vendorOperation.mockResolvedValue(ok({ vendor: {} }));
    const out = await tool('add_vendor').run(ctx(), {
      invitationId: EVENT,
      name: 'DJ רון',
      category: 'dj',
      phone: '050-1234567',
    });
    expect(api.vendorOperation).toHaveBeenCalledWith(
      USER,
      EVENT,
      { op: 'save', vendor: { id: NEW1, name: 'DJ רון', category: 'dj', phone: '050-1234567' } },
      DEPS,
    );
    expect(out).toMatchObject({
      ok: true,
      undo: { input: { kind: 'vendor', ids: [NEW1] } },
      changed: ['planning'],
    });
  });

  it('the hidden undo tool deletes the added rows', async () => {
    api.vendorOperation.mockResolvedValue(ok({ deleted: 1 }));
    const out = await tool('remove_added_planning_items').run(ctx(), {
      invitationId: EVENT,
      kind: 'vendor',
      ids: [NEW1],
    });
    expect(api.vendorOperation).toHaveBeenCalledWith(USER, EVENT, { op: 'delete', ids: [NEW1] }, DEPS);
    expect(out).toMatchObject({ ok: true, data: { deleted: 1 }, changed: ['planning'] });
  });
});

describe('delete_planning_item', () => {
  it('previews what will be deleted without writing', async () => {
    const card = await tool('delete_planning_item').preview!(ctx(), {
      invitationId: EVENT,
      kind: 'category',
      ids: [CAT, CAT],
    });
    expect(card).toMatchObject({
      title: expect.stringContaining('קטגוריות'),
      lines: expect.arrayContaining([{ label: 'כמה', value: '1' }]),
    });
    expect((card as { items: string[] }).items).toEqual(['photographer (1 הוצאות)']);
    expect(writes()).toHaveLength(0);
  });

  it('refuses ids that are not in the plan', async () => {
    const card = await tool('delete_planning_item').preview!(ctx(), {
      invitationId: EVENT,
      kind: 'vendor',
      ids: [TASK],
    });
    expect(card).toMatchObject({ error: 'not_found' });
  });

  it('runs the matching delete operation', async () => {
    api.budgetOperation.mockResolvedValue(ok({ deleted: 1 }));
    api.ideaOperation.mockResolvedValue(ok({ deleted: 2 }));
    await tool('delete_planning_item').run(ctx(), { invitationId: EVENT, kind: 'budget_item', ids: [ITEM] });
    expect(api.budgetOperation).toHaveBeenCalledWith(USER, EVENT, { op: 'item_delete', ids: [ITEM] }, DEPS);
    const out = await tool('delete_planning_item').run(ctx(), {
      invitationId: EVENT,
      kind: 'idea',
      ids: [NEW1, NEW2],
    });
    expect(api.ideaOperation).toHaveBeenCalledWith(USER, EVENT, { op: 'delete', ids: [NEW1, NEW2] }, DEPS);
    expect(out).toMatchObject({ ok: true, data: { deleted: 2 }, changed: ['planning'] });
    expect(out.ok && out.undo).toBeFalsy();
  });
});
