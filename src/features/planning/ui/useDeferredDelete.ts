'use client';

import { useCallback, useEffect, useRef } from 'react';
import { useToast } from '@/components/app';
import type { PlanView } from '../model/plan';
import { usePlan } from './PlanProvider';

/**
 * How long a deleted row can be taken back; its toast shows as long. The delete is sent only when this
 * runs out, so Undo re-creates nothing: the row comes back as the server still has it (a template's task
 * with its template link, a card with its links to the task, vendor or budget line it became).
 */
export const DELETE_UNDO_MS = 6000;

/** The plan's lists whose deletes wait out an Undo window, and the route each one's delete goes to. */
const ROUTES = { tasks: '/tasks', ideas: '/ideas' } as const;
type Listed = keyof typeof ROUTES;
export type ListRow<K extends Listed> = PlanView[K][number];

const rowsOf = <K extends Listed>(v: PlanView, list: K) => v[list] as readonly ListRow<K>[];
const withRows = <K extends Listed>(v: PlanView, list: K, rows: readonly ListRow<K>[]): PlanView => ({
  ...v,
  [list]: rows,
});

/** A delete waiting out its Undo window. */
interface Waiting<R> {
  row: R;
  timer: ReturnType<typeof setTimeout>;
  toastId: string;
  /** ends its part in the "saving" line */
  release: () => void;
}

/** What the screen says along the way, in its own words. */
export interface DeferredDeleteText<R> {
  /** the toast with the Undo, shown for DELETE_UNDO_MS; answers the toast's id */
  offer(row: R, undo: () => void): string;
  /** Undo was pressed: the row is back */
  restored(row: R): void;
  /** the delete did not reach the server: the row is back */
  failed(): void;
}

/**
 * A delete that can be taken back: the row leaves the list at once and the delete is sent only when the
 * Undo window runs out (sooner when the host leaves: another screen, closing the page, another app on a
 * phone — then with keepalive). Undo cancels it, so nothing is re-created; a delete the server refuses
 * puts the row back and says so. Meanwhile the plan's line says "saving".
 */
export function useDeferredDelete<K extends Listed>(list: K, text: DeferredDeleteText<ListRow<K>>) {
  const plan = usePlan();
  const { dismiss } = useToast();
  const waiting = useRef(new Map<string, Waiting<ListRow<K>>>());
  // the words of the latest render: an Undo and the window's end come long after the delete
  const say = useRef(text);
  useEffect(() => {
    say.current = text;
  });

  const drop = useCallback(
    (id: string) =>
      plan.patch((v) =>
        withRows(
          v,
          list,
          rowsOf(v, list).filter((x) => x.id !== id),
        ),
      ),
    [plan, list],
  );
  const putBack = useCallback(
    (row: ListRow<K>) =>
      plan.patch((v) =>
        rowsOf(v, list).some((x) => x.id === row.id) ? v : withRows(v, list, [...rowsOf(v, list), row]),
      ),
    [plan, list],
  );

  /** Whether a row's delete is waiting (it is off the list, and a change to it has nothing to change). */
  const isWaiting = useCallback((id: string) => waiting.current.has(id), []);

  /** The window ran out: the delete goes out now; when it fails the row comes back. */
  const commit = useCallback(
    async (id: string) => {
      const w = waiting.current.get(id);
      if (!w) return;
      waiting.current.delete(id);
      dismiss(w.toastId);
      const sent = plan.call(ROUTES[list], { op: 'delete', ids: [id] });
      // released once the call is tracked, so the line goes on saying "saving" without a blink
      w.release();
      if (!(await sent).ok) {
        putBack(w.row);
        say.current.failed();
      }
    },
    [plan, list, dismiss, putBack],
  );

  /** Undo: the delete was never sent, so the row comes back as it was. */
  const restore = useCallback(
    (id: string) => {
      const w = waiting.current.get(id);
      // already sent (its toast is on its way out): too late to take back
      if (!w) return;
      clearTimeout(w.timer);
      waiting.current.delete(id);
      w.release();
      putBack(w.row);
      say.current.restored(w.row);
    },
    [putBack],
  );

  const remove = useCallback(
    (row: ListRow<K>) => {
      if (waiting.current.has(row.id)) return;
      drop(row.id);
      waiting.current.set(row.id, {
        row,
        toastId: say.current.offer(row, () => restore(row.id)),
        timer: setTimeout(() => void commit(row.id), DELETE_UNDO_MS),
        release: plan.hold(),
      });
    },
    [plan, drop, restore, commit],
  );

  // a row whose delete is waiting stays off the list, even when the plan is read again meanwhile
  useEffect(() => {
    if (rowsOf(plan.view, list).some((x) => waiting.current.has(x.id)))
      plan.patch((v) =>
        withRows(
          v,
          list,
          rowsOf(v, list).filter((x) => !waiting.current.has(x.id)),
        ),
      );
  }, [plan, list]);

  // Leaving before a window runs out sends its delete at once, with keepalive so a closing page still
  // sends it. Read through a ref: the listeners below are set once and must not flush on a re-render.
  const leave = useRef(() => {});
  useEffect(() => {
    leave.current = () => {
      const gone = [...waiting.current.values()];
      if (gone.length === 0) return;
      waiting.current.clear();
      for (const w of gone) {
        clearTimeout(w.timer);
        dismiss(w.toastId);
        w.release();
      }
      void fetch(`/api/invitations/${plan.id}/planning${ROUTES[list]}`, {
        method: 'POST',
        keepalive: true,
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op: 'delete', ids: gone.map((w) => w.row.id) }),
      })
        .then(
          (res) => res.ok,
          () => false,
        )
        .then((sent) => {
          // still on the page (back from another app): the rows the server kept come back
          if (sent) return;
          gone.forEach((w) => putBack(w.row));
          say.current.failed();
        });
    };
  });
  useEffect(() => {
    const flush = () => leave.current();
    // phones may drop a tab in the background without a pagehide
    const hidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', hidden);
      // leaving by a link inside the app fires neither event: the deletes go out now, not never
      flush();
    };
  }, []);

  return { remove, isWaiting };
}
