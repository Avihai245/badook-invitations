import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanTask, RawPlanOverview } from '@/features/planning/model/plan';
import type { InvitationSummary } from '@/features/invitations/server/host-db';

// The plan's numbers outside the planning screens (the event's home, its navigation): counted the way the
// tasks screen counts them, so the system tasks the app ticks by itself are done there too.

vi.mock('server-only', () => ({}));

const state = vi.hoisted(() => ({
  raw: null as unknown,
  states: [] as { status: string; systemKey: string | null }[],
  statesFail: false,
}));

const input = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('@/features/planning/server/deps', () => ({
  planningDeps: { rpc: async () => state.raw },
  planTaskStates: async () => {
    if (state.statesFail) throw new Error('plan_tasks: not found');
    return state.states;
  },
}));
vi.mock('@/features/flags/server', async () => {
  const { FEATURES } = await import('@/features/flags/features');
  return { deploymentFeatures: () => new Set(FEATURES), featureInput: async () => input.value };
});
vi.mock('@/features/invitations/server/guests', () => ({ guestsDb: { list: async () => [] } }));
vi.mock('@/features/invitations/server/host-db', () => ({
  hostDb: {
    get: async () => ({ draft: { timezone: 'Asia/Jerusalem', event: { startTime: '19:00' } } }),
    responses: async () => ({ responses: [] }),
  },
}));

const { loadEventHome } = await import('@/features/invitations/server/event-home');
const { planningTab } = await import('@/features/planning/server/badge');
const { journey } = await import('@/features/invitations/app/home/journey');
const { FEATURES, NO_OVERRIDES } = await import('@/features/flags/features');

const ID = '11111111-1111-4111-8111-111111111111';
const OWNER = '22222222-2222-4222-8222-222222222222';
// 2027-05-01, noon in Jerusalem
const NOW = Date.UTC(2027, 4, 1, 9);

let n = 0;
const task = (over: Partial<PlanTask> = {}): PlanTask => ({
  id: `t${++n}`,
  title: 'x',
  notes: null,
  dueDate: null,
  dueIsManual: false,
  offsetDays: null,
  status: 'todo',
  category: null,
  priority: 0,
  assignee: null,
  budgetItemId: null,
  vendorId: null,
  systemKey: null,
  tplKey: null,
  suggestHide: false,
  completedAt: null,
  sort: n * 10,
  ...over,
});

function item(over: Partial<InvitationSummary> = {}): InvitationSummary {
  return {
    id: ID,
    slug: 'dana-and-noam',
    status: 'published',
    eventType: 'wedding',
    date: '2027-08-01',
    unpublishedChanges: false,
    responses: 0,
    attending: 0,
    guests: 2,
    sent: 0,
    ...over,
  } as InvitationSummary;
}

/** The overview the database answers with: its own totals count only status = 'done'. */
function overview(
  date: string,
  tasks: PlanTask[],
  integrations: Record<string, unknown> = { mode: 'recommended' },
): RawPlanOverview {
  return {
    invitation: {
      id: ID,
      slug: 'dana-and-noam',
      status: 'published',
      eventType: 'wedding',
      date,
      timezone: 'Asia/Jerusalem',
      rsvpDeadline: null,
    },
    settings: { templateKey: 'wedding', integrations } as unknown as RawPlanOverview['settings'],
    totals: {
      totalBudget: 100000,
      committed: 20000,
      paid: 5000,
      planned: 90000,
    } as RawPlanOverview['totals'],
    facts: { tables: 0, confirmedUnseated: 0, stationReady: false },
    taskTotals: {
      total: tasks.length,
      done: tasks.filter((t) => t.status === 'done').length,
      skipped: tasks.filter((t) => t.status === 'skipped').length,
    },
    // only the open ones near today, like planning_overview
    tasks: tasks.filter((t) => t.status === 'todo' || t.status === 'doing'),
  };
}

function plan(date: string, tasks: PlanTask[], integrations?: Record<string, unknown>) {
  state.raw = overview(date, tasks, integrations);
  state.states = tasks.map((t) => ({ status: t.status, systemKey: t.systemKey }));
}

const summary = (i: InvitationSummary) => ({
  eventType: i.eventType,
  status: i.status,
  unpublishedChanges: i.unpublishedChanges,
  guests: i.guests,
  sent: i.sent,
  responses: i.responses,
});

beforeEach(() => {
  state.statesFail = false;
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  input.value = {
    ownerId: OWNER,
    plan: 'business',
    admin: false,
    overrides: NO_OVERRIDES,
    available: new Set(FEATURES),
    tools: null,
  };
});

describe('the plan’s progress on the event’s home and in its navigation', () => {
  it('a published invitation with guests: the app’s own ticks count as done', async () => {
    plan('2027-08-01', [
      task({ systemKey: 'invitation_designed', dueDate: '2027-04-20' }),
      task({ systemKey: 'invitation_published', dueDate: '2027-04-25' }),
      task({ systemKey: 'guests_uploaded', dueDate: '2027-04-30' }),
      task({ systemKey: 'invites_sent', dueDate: '2027-05-05' }),
      task({ status: 'done' }),
      task({ dueDate: '2027-06-01' }),
      task({ status: 'skipped' }),
    ]);
    const home = await loadEventHome(OWNER, item(), 'https://example.test', NOW);
    expect(home!.planning!.tasks).toMatchObject({ total: 6, done: 4 });
    expect(home!.facts.planning).toMatchObject({ planned: true, open: 2 });
    const tab = await planningTab(OWNER, item(), summary(item()), input.value as never);
    expect(tab).toMatchObject({ planned: true, open: 2 });
  });

  it('everything the host can tick is ticked and the app did the rest: the plan is done everywhere', async () => {
    const sent = item({ sent: 2 });
    plan('2027-08-01', [
      task({ systemKey: 'invitation_designed', dueDate: '2027-04-20' }),
      task({ systemKey: 'invitation_published', dueDate: '2027-04-25' }),
      task({ systemKey: 'guests_uploaded', dueDate: '2027-04-30' }),
      task({ systemKey: 'invites_sent', dueDate: '2027-05-05' }),
      task({ systemKey: 'final_headcount', status: 'done' }),
      task({ status: 'done' }),
      task({ status: 'skipped' }),
    ]);
    const home = await loadEventHome(OWNER, sent, 'https://example.test', NOW);
    expect(home!.planning!.tasks).toMatchObject({ total: 6, done: 6, week: 0, next: null });
    expect(home!.facts.planning).toMatchObject({ open: 0 });
    const step = journey(ID, home!.facts, new Set(['plan'] as const)).steps[0];
    expect(step).toMatchObject({ key: 'plan', variant: 'done', state: 'done' });
    const tab = await planningTab(OWNER, sent, summary(sent), input.value as never);
    expect(tab).toMatchObject({ open: 0, week: 0 });
  });

  it('after the event: no task this week and nothing up next', async () => {
    const past = item({ date: '2027-04-28' });
    plan('2027-04-28', [task({ dueDate: '2027-04-20', priority: 1 }), task()]);
    const home = await loadEventHome(OWNER, past, 'https://example.test', NOW);
    expect(home!.daysLeft).toBeLessThan(0);
    expect(home!.planning!.tasks).toMatchObject({ week: 0, next: null, total: 2, done: 0 });
  });

  it('before the event: this week’s tasks and the next one', async () => {
    const first = task({ dueDate: '2027-04-29', priority: 1 });
    plan('2027-08-01', [first, task({ dueDate: '2027-06-20' })]);
    const home = await loadEventHome(OWNER, item(), 'https://example.test', NOW);
    expect(home!.planning!.tasks.week).toBe(1);
    expect(home!.planning!.tasks.next?.id).toBe(first.id);
  });

  it('the task states can’t be read: the plan still shows, counted from the overview’s own totals', async () => {
    plan('2027-08-01', [task({ status: 'done' }), task({ dueDate: '2027-06-01' }), task({ status: 'skipped' })]);
    state.statesFail = true;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const home = await loadEventHome(OWNER, item(), 'https://example.test', NOW);
    expect(home!.planning).not.toBeNull();
    expect(home!.planning!.tasks).toMatchObject({ total: 2, done: 1 });
    expect(home!.facts.planning).toMatchObject({ planned: true, open: 1 });
    expect(logged).toHaveBeenCalledWith('[planning overview] task states', expect.any(Error));
    logged.mockRestore();
  });

  it('the budget card on the overview follows the plan’s settings', async () => {
    plan('2027-08-01', [task()], { mode: 'standalone' });
    expect((await loadEventHome(OWNER, item(), 'https://example.test', NOW))!.planning!.overview).toBe(false);
    plan('2027-08-01', [task()], { mode: 'recommended', overview: false });
    expect((await loadEventHome(OWNER, item(), 'https://example.test', NOW))!.planning!.overview).toBe(false);
    plan('2027-08-01', [task()], { mode: 'recommended' });
    const home = await loadEventHome(OWNER, item(), 'https://example.test', NOW);
    expect(home!.planning!.overview).toBe(true);
    // the plan's own step still knows the budget is set
    expect(home!.facts.planning!.totalBudget).toBe(100000);
  });
});
