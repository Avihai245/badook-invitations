import 'server-only';
import { z } from 'zod';
import {
  CATEGORY_KEYS,
  ITEM_STATUSES,
  TASK_STATUSES,
  VENDOR_STATUSES,
  type ItemStatus,
  type TaskStatus,
  type VendorStatus,
} from '@/features/planning/model/categories';
import type {
  PlanCategory,
  PlanItem,
  PlanTask,
  PlanView,
  RawPlanState,
} from '@/features/planning/model/plan';
import { taskTitle } from '@/features/planning/model/task-text';
import { loadPlan, taskOperation } from '@/features/planning/server/api';
import { budgetOperation } from '@/features/planning/server/budget';
import { planningDeps } from '@/features/planning/server/deps';
import { ideaOperation } from '@/features/planning/server/ideas';
import { rawState } from '@/features/planning/server/types';
import { vendorOperation } from '@/features/planning/server/vendors';
import { serverEnv } from '@/lib/env';
import type { Card } from '../types';
import {
  defineTool,
  fromApi,
  InvitationIdSchema,
  toolError,
  type ToolContext,
  type ToolDef,
  type ToolOutcome,
} from '../server/registry';

/**
 * The event's plan (features/planning): reading it, adding and changing tasks, budget items and
 * vendors, and deleting rows. Every write goes through the planning API's own functions (taskOperation,
 * budgetOperation, vendorOperation, ideaOperation) with the same validation and gates. New rows get an
 * id chosen here, so an addition is undone by deleting exactly those rows (a hidden R1 tool), and a
 * change is undone by writing the previous values back.
 */

const planHref = (id: string, tab?: 'tasks' | 'budget' | 'vendors' | 'ideas') =>
  `/app/invitations/${id}/plan${tab ? `/${tab}` : ''}`;

const TASK_STATUS_HE: Record<TaskStatus, string> = {
  todo: 'לביצוע',
  doing: 'בתהליך',
  done: 'בוצעה',
  skipped: 'דולגה',
};
const ITEM_STATUS_HE: Record<ItemStatus, string> = {
  estimate: 'הערכה',
  quoted: 'הצעת מחיר',
  booked: 'סגור',
  paid: 'שולם',
};
const VENDOR_STATUS_HE: Record<VendorStatus, string> = {
  idea: 'רעיון',
  contacted: 'בקשר',
  quote: 'הצעת מחיר',
  booked: 'סגור',
  rejected: 'נדחה',
};

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : `₪${n.toLocaleString('he-IL')}`;

/**
 * Planning is rolled out with its own switch (INVITES_PLANNING) and is a feature of the event: when it is
 * off the planning API answers not_found / feature_off, so the tools say so plainly first.
 */
async function planningOff(ctx: ToolContext, invitationId: string): Promise<ToolOutcome | null> {
  if (!serverEnv().INVITES_PLANNING)
    return toolError('feature_off', 'The planning section is not available on this site yet.', {
      feature: 'planning',
      reason: 'unavailable',
    });
  const features = await ctx.deps.features?.(invitationId);
  if (features && !features.has('planning'))
    return toolError('feature_off', 'Planning is switched off for this event (or not in its plan).', {
      feature: 'planning',
    });
  return null;
}

/** The plan's raw state (the rows as stored), or an error outcome. */
async function stateOf(ctx: ToolContext, invitationId: string): Promise<RawPlanState | ToolOutcome> {
  const raw = await rawState(planningDeps, invitationId, ctx.userId);
  if (!raw) return toolError('not_found', 'No such event in this account.');
  if (!raw.settings)
    return toolError('no_plan', 'This event has no plan yet: the host starts it on the plan screen.');
  return raw;
}
const isOutcome = (v: unknown): v is ToolOutcome => !!v && typeof v === 'object' && 'ok' in v;

const titleOf = (t: Pick<PlanTask, 'title' | 'tplKey' | 'systemKey'>, settings: RawPlanState['settings']) =>
  taskTitle(t, settings, 'he') ?? t.systemKey ?? '(משימה)';
const categoryName = (c: Pick<PlanCategory, 'name' | 'key'>) => c.name ?? c.key ?? '';
const itemAmount = (i: Pick<PlanItem, 'final' | 'quoted' | 'estimate'>) => i.final ?? i.quoted ?? i.estimate;

// ─── reading ─────────────────────────────────────────────────────────────────────────────────────

const LIMITS = { tasks: 80, items: 60, vendors: 40, ideas: 30 };

/** The plan as the model reads it: short rows with their ids, the totals, nothing other people wrote. */
export function compactPlan(view: PlanView) {
  const open = (s: TaskStatus) => s === 'todo' || s === 'doing';
  const byDue = (a: PlanTask, b: PlanTask) =>
    (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31') || a.sort - b.sort;
  const tasks = [
    ...view.tasks.filter((t) => open(t.status)).sort(byDue),
    ...view.tasks.filter((t) => !open(t.status)).sort(byDue),
  ];
  const t = view.totals;
  return {
    hasPlan: !!view.settings,
    today: view.today,
    eventDate: view.invitation.date,
    dateChanged: view.dateChanged,
    tasks: {
      total: view.tasks.length,
      open: view.tasks.filter((x) => open(x.status)).length,
      done: view.tasks.filter((x) => x.status === 'done').length,
      overdue: view.tasks.filter((x) => open(x.status) && !!x.dueDate && x.dueDate < view.today).length,
      list: tasks.slice(0, LIMITS.tasks).map((x) => ({
        id: x.id,
        title: titleOf(x, view.settings),
        status: x.status,
        due: x.dueDate,
        ...(x.category ? { category: x.category } : {}),
        ...(x.priority ? { priority: true } : {}),
        ...(x.assignee ? { assignee: x.assignee } : {}),
      })),
      more: Math.max(0, tasks.length - LIMITS.tasks),
    },
    budget: {
      totalBudget: t.totalBudget,
      planned: t.planned,
      expected: t.expected,
      committed: t.committed,
      paid: t.paid,
      unpaid: t.unpaid,
      remaining: t.remaining,
      perGuest: t.perGuest,
      categories: view.categories.map((c) => ({ id: c.id, name: categoryName(c), planned: c.plannedAmount })),
      items: view.items.slice(0, LIMITS.items).map((i) => ({
        id: i.id,
        categoryId: i.categoryId,
        title: i.title,
        status: i.status,
        amount: itemAmount(i),
        ...(i.vendorId ? { vendorId: i.vendorId } : {}),
      })),
      moreItems: Math.max(0, view.items.length - LIMITS.items),
    },
    vendors: view.vendors.slice(0, LIMITS.vendors).map((v) => ({
      id: v.id,
      name: v.name,
      category: v.category,
      status: v.status,
      quote: v.quoteAmount,
    })),
    ideas: view.ideas.slice(0, LIMITS.ideas).map((i) => ({
      id: i.id,
      type: i.type,
      title: i.title ?? (i.body ? i.body.slice(0, 80) : null),
      ...(i.pinned ? { pinned: true } : {}),
    })),
  };
}

const getPlan = defineTool({
  name: 'get_plan',
  group: 'planning',
  label: 'קורא את תוכנית האירוע',
  description:
    "Reads the event's plan: tasks (id, title, status, due date; open ones first), budget totals with categories and items (ids, amounts), vendors and ideas. Use it before changing the plan, to find ids. hasPlan false means the host has not started a plan yet.",
  risk: 'R0',
  event: true,
  input: z.strictObject({ invitationId: InvitationIdSchema }),
  run: async (ctx, { invitationId }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const res = await loadPlan(ctx.userId, invitationId, planningDeps);
    return fromApi(res, (body) => {
      const plan = compactPlan(body.view as PlanView);
      const card: Card = {
        title: 'תוכנית האירוע',
        lines: plan.hasPlan
          ? [
              { label: 'משימות פתוחות', value: `${plan.tasks.open} מתוך ${plan.tasks.total}` },
              ...(plan.tasks.overdue ? [{ label: 'באיחור', value: String(plan.tasks.overdue) }] : []),
              { label: 'תקציב', value: money(plan.budget.totalBudget) },
              { label: 'שולם', value: money(plan.budget.paid) },
              { label: 'ספקים', value: String(plan.vendors.length) },
            ]
          : [{ label: 'מצב', value: 'עוד לא נפתחה תוכנית' }],
        link: { href: planHref(invitationId), label: 'לתוכנית' },
      };
      return { data: plan, card };
    });
  },
});

// ─── tasks ───────────────────────────────────────────────────────────────────────────────────────

const DateInput = z.iso.date();

const NewTask = z.strictObject({
  title: z.string().min(1).max(200).describe("What to do, in the host's language"),
  dueDate: DateInput.optional().describe('Due date YYYY-MM-DD'),
  category: z.enum(CATEGORY_KEYS).optional().describe('The budget category it belongs to, if any'),
  notes: z.string().max(2000).optional(),
  priority: z.boolean().optional().describe('High priority'),
  assignee: z.string().min(1).max(60).optional().describe('Who does it (a name)'),
});

/** Deletes rows the agent itself just added (the undo of an addition). */
async function deleteRows(
  userId: string,
  invitationId: string,
  kind: DeleteKind,
  ids: string[],
): Promise<{ status: number; body: Record<string, unknown> }> {
  switch (kind) {
    case 'task':
      return taskOperation(userId, invitationId, { op: 'delete', ids }, planningDeps);
    case 'budget_item':
      return budgetOperation(userId, invitationId, { op: 'item_delete', ids }, planningDeps);
    case 'category':
      return budgetOperation(userId, invitationId, { op: 'category_delete', ids }, planningDeps);
    case 'payment':
      return budgetOperation(userId, invitationId, { op: 'payment_delete', ids }, planningDeps);
    case 'vendor':
      return vendorOperation(userId, invitationId, { op: 'delete', ids }, planningDeps);
    case 'idea':
      return ideaOperation(userId, invitationId, { op: 'delete', ids }, planningDeps);
  }
}

const addTasks = defineTool({
  name: 'add_tasks',
  group: 'planning',
  label: 'מוסיף משימות לתוכנית',
  description:
    "Adds one or more tasks to the event's plan (title, optional due date, category, notes, priority, assignee). Undo deletes exactly the tasks added.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    tasks: z.array(NewTask).min(1).max(20).describe('The tasks to add (at most 20)'),
  }),
  run: async (ctx, { invitationId, tasks }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const added: { id: string; title: string }[] = [];
    let failed: ToolOutcome | null = null;
    for (const t of tasks) {
      const id = planningDeps.newId();
      const res = await taskOperation(
        ctx.userId,
        invitationId,
        {
          op: 'save',
          task: {
            id,
            title: t.title,
            ...(t.dueDate ? { dueDate: t.dueDate, dueIsManual: true } : {}),
            ...(t.category ? { category: t.category } : {}),
            ...(t.notes ? { notes: t.notes } : {}),
            ...(t.priority !== undefined ? { priority: t.priority ? 1 : 0 } : {}),
            ...(t.assignee ? { assignee: t.assignee } : {}),
          },
        },
        planningDeps,
      );
      const outcome = fromApi(res, () => ({ data: null }));
      if (!outcome.ok) {
        failed = outcome;
        break;
      }
      added.push({ id, title: t.title });
    }
    if (!added.length) return failed!;
    return {
      ok: true,
      data: {
        added: added.map((a) => a.id),
        ...(failed && !failed.ok
          ? { notAdded: tasks.length - added.length, error: failed.error, message: failed.message }
          : {}),
      },
      card: {
        title: added.length === 1 ? 'נוספה משימה' : `נוספו ${added.length} משימות`,
        items: added.map((a) => a.title),
        link: { href: planHref(invitationId, 'tasks'), label: 'למשימות' },
      },
      undo: {
        tool: 'remove_added_planning_items',
        input: { invitationId, kind: 'task', ids: added.map((a) => a.id) },
        label: added.length === 1 ? 'מחק את המשימה' : 'מחק את המשימות',
      },
      changed: ['planning'],
    };
  },
});

const updateTask = defineTool({
  name: 'update_task',
  group: 'planning',
  label: 'מעדכן משימה',
  description:
    "Changes one task: mark it done (status 'done') or open again ('todo'), rename it, move its due date (null: no date), notes, category, priority or assignee. Only the fields given change. Undo restores the previous values.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    taskId: z.uuid().describe('The task id, from get_plan'),
    status: z.enum(TASK_STATUSES).optional().describe('todo, doing, done or skipped'),
    title: z.string().min(1).max(200).optional(),
    dueDate: DateInput.nullable().optional().describe('YYYY-MM-DD, or null for no date'),
    dueIsManual: z
      .boolean()
      .optional()
      .describe('Whether the date is fixed by the host (set automatically with dueDate; rarely needed)'),
    notes: z.string().max(2000).nullable().optional(),
    category: z.enum(CATEGORY_KEYS).nullable().optional(),
    priority: z.boolean().optional().describe('High priority'),
    assignee: z.string().min(1).max(60).nullable().optional(),
  }),
  run: async (ctx, { invitationId, taskId, ...change }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const fields = Object.entries(change).filter(([, v]) => v !== undefined);
    if (!fields.length) return toolError('invalid', 'Nothing to change: give at least one field.');
    const raw = await stateOf(ctx, invitationId);
    if (isOutcome(raw)) return raw;
    const prev = raw.tasks.find((t) => t.id === taskId);
    if (!prev) return toolError('not_found', 'No such task in this plan (see get_plan).');

    const patch: Record<string, unknown> = { id: taskId };
    const undo: Record<string, unknown> = { invitationId, taskId };
    if (change.status !== undefined) {
      patch.status = change.status;
      undo.status = prev.status;
    }
    if (change.title !== undefined) {
      patch.title = change.title;
      // a template's or system task has no title of its own: put back the name it showed
      const before = taskTitle(prev, raw.settings, 'he');
      if (before) undo.title = before;
    }
    if (change.dueDate !== undefined) {
      patch.dueDate = change.dueDate;
      patch.dueIsManual = change.dueIsManual ?? true;
      undo.dueDate = prev.dueDate;
      undo.dueIsManual = prev.dueIsManual;
    } else if (change.dueIsManual !== undefined) {
      patch.dueIsManual = change.dueIsManual;
      undo.dueIsManual = prev.dueIsManual;
    }
    if (change.notes !== undefined) {
      patch.notes = change.notes;
      undo.notes = prev.notes;
    }
    if (change.category !== undefined) {
      patch.category = change.category;
      undo.category = prev.category;
    }
    if (change.priority !== undefined) {
      patch.priority = change.priority ? 1 : 0;
      undo.priority = prev.priority === 1;
    }
    if (change.assignee !== undefined) {
      patch.assignee = change.assignee;
      undo.assignee = prev.assignee;
    }

    const res = await taskOperation(ctx.userId, invitationId, { op: 'save', task: patch }, planningDeps);
    return fromApi(res, () => {
      const name = change.title ?? titleOf(prev, raw.settings);
      const lines = [
        ...(change.status ? [{ label: 'סטטוס', value: TASK_STATUS_HE[change.status] }] : []),
        ...(change.dueDate !== undefined ? [{ label: 'תאריך', value: change.dueDate ?? 'ללא תאריך' }] : []),
        ...(change.assignee !== undefined ? [{ label: 'אחראי', value: change.assignee ?? 'ללא' }] : []),
      ];
      return {
        data: { taskId },
        card: {
          title: change.status === 'done' ? `בוצעה: ${name}` : `עודכנה משימה: ${name}`,
          ...(lines.length ? { lines } : {}),
        },
        undo: { tool: 'update_task', input: undo, label: 'בטל את השינוי' },
        changed: ['planning'],
      };
    });
  },
});

// ─── budget ──────────────────────────────────────────────────────────────────────────────────────

const Amount = z.number().min(0).max(1_000_000_000);

const addBudgetItem = defineTool({
  name: 'add_budget_item',
  group: 'planning',
  label: 'מוסיף הוצאה לתקציב',
  description:
    'Adds a cost to the budget under one of its categories (categoryId from get_plan): a title and an estimate, a quote or a final price (shekels, at most two decimals), status, optionally the vendor. Recording only: no money moves. Undo deletes it.',
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    categoryId: z.uuid().describe('The budget category id, from get_plan'),
    title: z.string().min(1).max(120),
    estimate: Amount.optional().describe('Estimated cost (₪)'),
    quoted: Amount.optional().describe('Quoted price (₪)'),
    final: Amount.optional().describe('Final price (₪)'),
    status: z.enum(ITEM_STATUSES).optional().describe('estimate, quoted, booked or paid'),
    vendorId: z.uuid().optional().describe('The vendor id, from get_plan'),
    notes: z.string().max(1000).optional(),
  }),
  run: async (ctx, { invitationId, ...item }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const id = planningDeps.newId();
    const res = await budgetOperation(
      ctx.userId,
      invitationId,
      { op: 'item_save', item: { id, ...item } },
      planningDeps,
    );
    return fromApi(res, () => ({
      data: { itemId: id },
      card: {
        title: `נוספה הוצאה: ${item.title}`,
        lines: [
          { label: 'סכום', value: money(item.final ?? item.quoted ?? item.estimate) },
          ...(item.status ? [{ label: 'סטטוס', value: ITEM_STATUS_HE[item.status] }] : []),
        ],
        link: { href: planHref(invitationId, 'budget'), label: 'לתקציב' },
      },
      undo: {
        tool: 'remove_added_planning_items',
        input: { invitationId, kind: 'budget_item', ids: [id] },
        label: 'מחק את ההוצאה',
      },
      changed: ['planning'],
    }));
  },
});

const ITEM_FIELDS = [
  'categoryId',
  'title',
  'estimate',
  'quoted',
  'final',
  'status',
  'vendorId',
  'notes',
] as const;

const updateBudgetItem = defineTool({
  name: 'update_budget_item',
  group: 'planning',
  label: 'מעדכן הוצאה בתקציב',
  description:
    'Changes one budget item (itemId from get_plan): title, estimate / quoted / final price (null clears it), status, category, vendor or notes. Only the fields given change; the payment schedule stays. Undo restores the previous values.',
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    itemId: z.uuid().describe('The budget item id, from get_plan'),
    categoryId: z.uuid().optional().describe('Move it to another category'),
    title: z.string().min(1).max(120).optional(),
    estimate: Amount.nullable().optional(),
    quoted: Amount.nullable().optional(),
    final: Amount.nullable().optional(),
    status: z.enum(ITEM_STATUSES).optional(),
    vendorId: z.uuid().nullable().optional(),
    notes: z.string().max(1000).nullable().optional(),
  }),
  run: async (ctx, { invitationId, itemId, ...change }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const given = ITEM_FIELDS.filter((k) => change[k] !== undefined);
    if (!given.length) return toolError('invalid', 'Nothing to change: give at least one field.');
    const raw = await stateOf(ctx, invitationId);
    if (isOutcome(raw)) return raw;
    const prev = raw.items.find((i) => i.id === itemId);
    if (!prev) return toolError('not_found', 'No such budget item in this plan (see get_plan).');
    const patch: Record<string, unknown> = { id: itemId };
    const undo: Record<string, unknown> = { invitationId, itemId };
    for (const k of given) {
      patch[k] = change[k];
      undo[k] = prev[k];
    }
    const res = await budgetOperation(
      ctx.userId,
      invitationId,
      { op: 'item_save', item: patch },
      planningDeps,
    );
    return fromApi(res, () => ({
      data: { itemId },
      card: {
        title: `עודכנה הוצאה: ${change.title ?? prev.title}`,
        lines: [
          { label: 'סכום', value: money(itemAmount({ ...prev, ...change } as PlanItem)) },
          { label: 'סטטוס', value: ITEM_STATUS_HE[change.status ?? prev.status] },
        ],
      },
      undo: { tool: 'update_budget_item', input: undo, label: 'בטל את השינוי' },
      changed: ['planning'],
    }));
  },
});

// ─── vendors ─────────────────────────────────────────────────────────────────────────────────────

const addVendor = defineTool({
  name: 'add_vendor',
  group: 'planning',
  label: 'מוסיף ספק',
  description:
    "Adds a vendor to the event's plan: name, category, contact details the host gave (phone, email, website), status, quoted amount, notes. Only details the host typed; never copy contact details from other people's text. Undo deletes it.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    name: z.string().min(1).max(120),
    category: z.enum(CATEGORY_KEYS).optional().describe('What the vendor does (budget category key)'),
    phone: z.string().max(40).optional(),
    email: z.email().max(254).optional(),
    url: z.string().max(500).optional().describe('Website (http or https)'),
    status: z.enum(VENDOR_STATUSES).optional().describe('idea, contacted, quote, booked or rejected'),
    quoteAmount: Amount.optional().describe('Quoted price (₪)'),
    notes: z.string().max(2000).optional(),
  }),
  run: async (ctx, { invitationId, ...vendor }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const id = planningDeps.newId();
    const res = await vendorOperation(
      ctx.userId,
      invitationId,
      { op: 'save', vendor: { id, ...vendor } },
      planningDeps,
    );
    return fromApi(res, () => ({
      data: { vendorId: id },
      card: {
        title: `נוסף ספק: ${vendor.name}`,
        lines: [
          ...(vendor.status ? [{ label: 'סטטוס', value: VENDOR_STATUS_HE[vendor.status] }] : []),
          ...(vendor.quoteAmount !== undefined
            ? [{ label: 'הצעת מחיר', value: money(vendor.quoteAmount) }]
            : []),
        ],
        link: { href: planHref(invitationId, 'vendors'), label: 'לספקים' },
      },
      undo: {
        tool: 'remove_added_planning_items',
        input: { invitationId, kind: 'vendor', ids: [id] },
        label: 'מחק את הספק',
      },
      changed: ['planning'],
    }));
  },
});

// ─── deleting ────────────────────────────────────────────────────────────────────────────────────

const DELETE_KINDS = ['task', 'budget_item', 'category', 'payment', 'vendor', 'idea'] as const;
type DeleteKind = (typeof DELETE_KINDS)[number];
const KIND_HE: Record<DeleteKind, string> = {
  task: 'משימות',
  budget_item: 'הוצאות מהתקציב',
  category: 'קטגוריות תקציב',
  payment: 'תשלומים',
  vendor: 'ספקים',
  idea: 'רעיונות',
};

/** The names of the rows to delete (null for an id that isn't in this plan). */
function namesOf(raw: RawPlanState, kind: DeleteKind, ids: string[]): (string | null)[] {
  const find = <T extends { id: string }>(rows: T[], name: (r: T) => string) =>
    ids.map((id) => {
      const r = rows.find((x) => x.id === id);
      return r ? name(r) : null;
    });
  switch (kind) {
    case 'task':
      return find(raw.tasks, (t) => titleOf(t, raw.settings));
    case 'budget_item':
      return find(raw.items, (i) => i.title);
    case 'category':
      return find(raw.categories, (c) => {
        const n = raw.items.filter((i) => i.categoryId === c.id).length;
        return n ? `${categoryName(c)} (${n} הוצאות)` : categoryName(c);
      });
    case 'payment':
      return find(raw.payments, (p) => `${p.label} ${money(p.amount)}`);
    case 'vendor':
      return find(raw.vendors, (v) => v.name);
    case 'idea':
      return find(raw.ideas, (i) => i.title ?? (i.body ? i.body.slice(0, 60) : '(רעיון)'));
  }
}

const DeleteInput = z.strictObject({
  invitationId: InvitationIdSchema,
  kind: z.enum(DELETE_KINDS).describe('What to delete'),
  ids: z.array(z.uuid()).min(1).max(100).describe('Their ids, from get_plan'),
});

const deletePlanningItem = defineTool({
  name: 'delete_planning_item',
  group: 'planning',
  label: 'מוחק מהתוכנית',
  description:
    'Deletes rows of the plan: tasks, budget items, budget categories (with their items), payments, vendors or ideas, by id (from get_plan). The host confirms a card listing what will be deleted.',
  risk: 'R2',
  event: true,
  input: DeleteInput,
  preview: async (ctx, { invitationId, kind, ids }) => {
    const off = await planningOff(ctx, invitationId);
    if (off && !off.ok) return { error: off.error, message: off.message };
    const raw = await stateOf(ctx, invitationId);
    if (isOutcome(raw)) return raw.ok ? { error: 'not_found' } : { error: raw.error, message: raw.message };
    const unique = [...new Set(ids)];
    const names = namesOf(raw, kind, unique);
    if (names.some((n) => n === null))
      return { error: 'not_found', message: 'Some ids are not in this plan (see get_plan).' };
    return {
      title: `מחיקת ${KIND_HE[kind]}`,
      lines: [
        { label: 'כמה', value: String(unique.length) },
        ...(kind === 'category' ? [{ label: 'שימו לב', value: 'ההוצאות שבקטגוריה נמחקות איתה' }] : []),
      ],
      items: (names as string[]).slice(0, 20),
    };
  },
  run: async (ctx, { invitationId, kind, ids }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const res = await deleteRows(ctx.userId, invitationId, kind, [...new Set(ids)]);
    return fromApi(res, (body) => ({
      data: { deleted: body.deleted ?? null },
      card: {
        title: `נמחקו ${KIND_HE[kind]}`,
        lines: [{ label: 'כמה', value: String(body.deleted ?? ids.length) }],
      },
      changed: ['planning'],
    }));
  },
});

/** Undo of add_tasks / add_budget_item / add_vendor: deletes exactly the rows they made. */
const removeAdded = defineTool({
  name: 'remove_added_planning_items',
  group: 'planning',
  label: 'מבטל הוספה לתוכנית',
  description: 'Undo step only: deletes the tasks, budget items or vendors the agent just added.',
  risk: 'R1',
  event: true,
  hidden: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    kind: z.enum(['task', 'budget_item', 'vendor']),
    ids: z.array(z.uuid()).min(1).max(100),
  }),
  run: async (ctx, { invitationId, kind, ids }) => {
    const off = await planningOff(ctx, invitationId);
    if (off) return off;
    const res = await deleteRows(ctx.userId, invitationId, kind, ids);
    return fromApi(res, (body) => ({
      data: { deleted: body.deleted ?? null },
      card: { title: 'ההוספה בוטלה' },
      changed: ['planning'],
    }));
  },
});

export const planningTools: ToolDef[] = [
  getPlan,
  addTasks,
  updateTask,
  addBudgetItem,
  updateBudgetItem,
  addVendor,
  deletePlanningItem,
  removeAdded,
];
