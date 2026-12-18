'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { PlanTask, TaskView } from '../../model/plan';
import { reorderWithin } from '../../model/tasks-view';
import { usePlan } from '../PlanProvider';
import { DELETE_UNDO_MS, useDeferredDelete } from '../useDeferredDelete';

export { DELETE_UNDO_MS };

/** The fields a save may carry (the route's TaskPatch). */
export type TaskChange = Partial<
  Pick<
    PlanTask,
    | 'title'
    | 'notes'
    | 'dueDate'
    | 'status'
    | 'category'
    | 'priority'
    | 'assignee'
    | 'budgetItemId'
    | 'vendorId'
    | 'suggestHide'
    | 'sort'
  >
>;

/**
 * Every change to the tasks, optimistic: the screen changes at once, the server follows, a failure puts
 * the task back and says so, and the changes worth taking back come with an Undo. A delete waits out
 * its Undo window before it is sent (sooner when the host leaves).
 */
export function useTaskActions() {
  const plan = usePlan();
  const { toast } = useToast();
  const { t } = useUi();
  const P = t.planning;
  const T = P.tasks;
  // the tasks as they are now: an Undo can be pressed long after its toast was made
  const latest = useRef(plan.view.tasks);
  useEffect(() => {
    latest.current = plan.view.tasks;
  });

  const failed = useCallback(
    () => toast({ title: P.common.failed, variant: 'danger' }),
    [toast, P.common.failed],
  );

  const setTask = useCallback(
    (id: string, patch: Partial<TaskView>) =>
      plan.patch((v) => ({ ...v, tasks: v.tasks.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
    [plan],
  );
  const drop = useCallback(
    (id: string) => plan.patch((v) => ({ ...v, tasks: v.tasks.filter((x) => x.id !== id) })),
    [plan],
  );

  const undoable = useCallback(
    (title: string, undo: () => void, duration?: number) =>
      toast({
        title,
        variant: 'success',
        duration,
        action: { label: P.common.undo, altText: P.common.undo, onClick: undo },
      }),
    [toast, P.common.undo],
  );

  // A delete waits out its Undo window before it is sent, so Undo re-creates nothing: a template's task
  // keeps its template link (and with no name of its own it could not be made again).
  const { remove, isWaiting } = useDeferredDelete('tasks', {
    offer: (_task, undo) => undoable(T.toast.deleted, undo, DELETE_UNDO_MS),
    restored: () => toast({ title: T.toast.restored }),
    failed,
  });

  /** Saves a change to one task. True when it went through. */
  const update = useCallback(
    async (task: TaskView, change: TaskChange): Promise<boolean> => {
      // deleted meanwhile (an older toast's Undo): there is nothing to change, and a save for an id
      // the server no longer has would try to make a task with no name
      if (isWaiting(task.id) || !latest.current.some((x) => x.id === task.id)) return false;
      setTask(task.id, change);
      const res = await plan.call<{ task?: PlanTask; code?: string }>('/tasks', {
        op: 'save',
        task: { id: task.id, ...change },
      });
      if (!res.ok || !res.body?.task) {
        // deleted on the server (another tab or device): it leaves this list too
        if (res.body?.code === 'task_not_found') {
          drop(task.id);
          toast({ title: T.toast.gone });
        } else {
          setTask(task.id, task);
          failed();
        }
        return false;
      }
      // the server's word on what it stored (the time it was done, the dates it kept)
      setTask(task.id, res.body.task);
      return true;
    },
    [plan, isWaiting, setTask, drop, failed, toast, T.toast.gone],
  );

  const complete = useCallback(
    async (task: TaskView) => {
      const before = task.status;
      if (!(await update(task, { status: 'done' }))) return false;
      undoable(T.toast.done, () => void update({ ...task, status: 'done' }, { status: before }));
      return true;
    },
    [update, undoable, T.toast.done],
  );

  const reopen = useCallback(
    async (task: TaskView) => {
      if (await update(task, { status: 'todo' })) toast({ title: T.toast.reopened });
    },
    [update, toast, T.toast.reopened],
  );

  const hide = useCallback(
    async (task: TaskView) => {
      const before = task.status;
      if (!(await update(task, { status: 'skipped', suggestHide: false }))) return;
      undoable(
        T.toast.hidden,
        () => void update({ ...task, status: 'skipped' }, { status: before, suggestHide: task.suggestHide }),
      );
    },
    [update, undoable, T.toast.hidden],
  );

  const unhide = useCallback(
    async (task: TaskView) => {
      if (await update(task, { status: 'todo' })) toast({ title: T.toast.unhidden });
    },
    [update, toast, T.toast.unhidden],
  );

  const add = useCallback(
    async (title: string, extra: TaskChange = {}) => {
      const clean = title.trim();
      if (!clean) return false;
      const id = crypto.randomUUID();
      const sort = Math.max(0, ...plan.view.tasks.map((x) => x.sort)) + 10;
      const draft: TaskView = {
        id,
        title: clean,
        notes: null,
        dueDate: null,
        dueIsManual: extra.dueDate ? true : false,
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
        sort,
        derived: null,
        ...extra,
      };
      plan.patch((v) => ({ ...v, tasks: [...v.tasks, draft] }));
      const res = await plan.call<{ task?: PlanTask }>('/tasks', {
        op: 'save',
        task: { id, title: clean, sort, ...extra },
      });
      if (!res.ok || !res.body?.task) {
        plan.patch((v) => ({ ...v, tasks: v.tasks.filter((x) => x.id !== id) }));
        failed();
        return false;
      }
      setTask(id, res.body.task);
      return true;
    },
    [plan, setTask, failed],
  );

  /** After a drag: `moved` is the group's new order; the whole list keeps every other task where it was. */
  const reorder = useCallback(
    async (group: readonly string[], moved: readonly string[]) => {
      const order = reorderWithin(plan.view.tasks, group, moved);
      const pos = new Map(order.map((id, i) => [id, (i + 1) * 10]));
      plan.patch((v) => ({ ...v, tasks: v.tasks.map((x) => ({ ...x, sort: pos.get(x.id) ?? x.sort })) }));
      const res = await plan.call('/tasks', { op: 'reorder', ids: order });
      if (!res.ok) {
        failed();
        void plan.refresh();
      }
    },
    [plan, failed],
  );

  const hideMany = useCallback(
    async (ids: string[]) => {
      const set = new Set(ids);
      plan.patch((v) => ({
        ...v,
        tasks: v.tasks.map((x) => (set.has(x.id) ? { ...x, status: 'skipped', suggestHide: false } : x)),
      }));
      const res = await plan.call('/tasks', {
        op: 'bulk',
        ids,
        patch: { status: 'skipped', suggestHide: false },
      });
      if (!res.ok) {
        failed();
        void plan.refresh();
        return;
      }
      toast({ title: T.suggest.hiddenAll, variant: 'success' });
    },
    [plan, failed, toast, T.suggest.hiddenAll],
  );

  return { update, complete, reopen, hide, unhide, add, remove, reorder, hideMany, setTask };
}
