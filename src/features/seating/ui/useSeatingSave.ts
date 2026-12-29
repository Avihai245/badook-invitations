'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { hostApi, loginUrl } from '@/features/invitations/app/api';
import type { Plan, SeatingState } from '../model';
import { fitsKeepalive, resolveConflict, takesOver } from '../sync';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'failed' | 'over';

/** How long after the last change the plan is saved, and how often replies are looked up. */
const DEBOUNCE_MS = 800;
const REFRESH_MS = 60_000;

/** Saves on their way, by event: one made while leaving the screen outlives it (`leave` below). */
const onTheWay = new Map<string, number>();
const saving = (id: string, by: 1 | -1) => onTheWay.set(id, (onTheWay.get(id) ?? 0) + by);

/**
 * Autosave for the seating plan: 800 ms after the last change the whole plan is saved on top of the
 * version it was loaded at. Another window (or the other host) saved first → the stored plan is read,
 * this window's changes since its version are applied on top (mergePlans) and saved again. While the
 * screen is open, replies are looked up every minute and when the window comes back into focus (a
 * family that confirmed shows up; the plan follows another window's saves when this one has none).
 * The plan never changes under a finger or a mouse that is down on the map (`held`), and a change made
 * just before leaving the screen is saved on the way out. What it decides is in sync.ts.
 */
export function useSeatingSave({
  id,
  initial,
  plan,
  onServerPlan,
  onUnits,
  held,
}: {
  id: string;
  initial: SeatingState;
  plan: Plan;
  /** the plan to show now (a merge, or another window's save), with the undo history reset */
  onServerPlan(plan: Plan, merged: boolean): void;
  /** fresh units and venue from the server */
  onUnits(state: SeatingState): void;
  /** the map is being pressed: a table may be on its way somewhere */
  held(): boolean;
}) {
  const [status, setStatus] = useState<SaveStatus>('saved');
  const [overTable, setOverTable] = useState<number | null>(null);
  const version = useRef(initial.version);
  /** the plan as stored at `version` */
  const base = useRef<Plan>(initial.plan);
  const latest = useRef(plan);
  latest.current = plan;
  const busy = useRef(false);
  const again = useRef(false);
  const timer = useRef<number | null>(null);
  const heldRef = useRef(held);
  heldRef.current = held;
  /** the screen was left (a save on its way still finishes, and the next one is still made) */
  const gone = useRef(false);

  /** once nobody is holding the map */
  const released = useCallback(async () => {
    while (!gone.current && heldRef.current()) await new Promise((r) => setTimeout(r, 100));
  }, []);

  const fetchState = useCallback(async (): Promise<SeatingState | null> => {
    const res = await hostApi<{ ok: boolean; state: SeatingState }>(`/api/invitations/${id}/seating`);
    if (res.status === 401) {
      // (from the page they went on to, there is nothing to sign in again for)
      if (!gone.current) window.location.assign(loginUrl());
      return null;
    }
    return res.ok && res.body?.ok ? res.body.state : null;
  }, [id]);

  const flush = useCallback(async (): Promise<void> => {
    if (busy.current) {
      again.current = true;
      return;
    }
    const sent = latest.current;
    if (sent === base.current) {
      setStatus('saved');
      return;
    }
    busy.current = true;
    setStatus('saving');
    const body = { version: version.current, plan: sent };
    saving(id, 1);
    const res = await hostApi<{ ok: boolean; version?: number; table?: number; code?: string }>(
      `/api/invitations/${id}/seating`,
      { method: 'POST', body, keepalive: fitsKeepalive(body) },
    ).finally(() => saving(id, -1));
    busy.current = false;
    if (res.ok && res.body?.ok && typeof res.body.version === 'number') {
      version.current = res.body.version;
      base.current = sent;
      setOverTable(null);
      if (latest.current !== sent || again.current) {
        again.current = false;
        void flush();
      } else setStatus('saved');
      return;
    }
    if (res.status === 401) {
      if (!gone.current) window.location.assign(loginUrl());
      return;
    }
    if (res.status === 409) {
      // another window saved first: its plan, with this window's changes on top
      busy.current = true;
      const server = await fetchState();
      await released();
      busy.current = false;
      if (!server) {
        setStatus('failed');
        return;
      }
      const found = resolveConflict(base.current, latest.current, server.plan);
      version.current = server.version;
      onUnits(server);
      if (found.kind === 'stored') {
        // (the very plan on the screen, so it counts as the stored one: isStored)
        base.current = latest.current;
        again.current = false;
        setOverTable(null);
        setStatus('saved');
        return;
      }
      base.current = server.plan;
      if (found.kind === 'merged') {
        latest.current = found.plan;
        if (!gone.current) onServerPlan(found.plan, true);
      }
      void flush();
      return;
    }
    if (res.status === 422 && res.body?.code === 'over_capacity') {
      // replies grew since the screen loaded: the fresh numbers, and the table to fix
      setOverTable(res.body.table ?? null);
      setStatus('over');
      const server = await fetchState();
      if (server) onUnits(server);
      return;
    }
    setStatus('failed');
  }, [id, fetchState, onServerPlan, onUnits, released]);

  // a change: saved a moment after the last one
  useEffect(() => {
    if (plan === base.current) {
      // back to what is stored (a quick undo): nothing waits to be saved. The last change's timer
      // went with its effect, so without this the status stayed "saving…" and print and Excel
      // waited for a save that never comes. A save on its way checks again when it is back.
      if (!busy.current) setStatus('saved');
      return;
    }
    setStatus((s) => (s === 'saving' ? s : 'pending'));
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), DEBOUNCE_MS);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [plan, flush]);

  // replies (and other windows' saves) while the screen is open
  const refresh = useCallback(async () => {
    if (document.visibilityState !== 'visible' || busy.current) return;
    const asked = version.current;
    const server = await fetchState();
    if (!server || gone.current) return;
    onUnits(server);
    await released();
    const now = {
      asked,
      version: version.current,
      server: server.version,
      unsaved: latest.current !== base.current,
      saving: busy.current,
    };
    if (!gone.current && takesOver(now)) {
      version.current = server.version;
      base.current = server.plan;
      latest.current = server.plan;
      onServerPlan(server.plan, false);
    }
  }, [fetchState, onServerPlan, onUnits, released]);
  useEffect(() => {
    const every = window.setInterval(() => void refresh(), REFRESH_MS);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(every);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  // The browser's "back" shows the screen as it was first opened, before anything was moved (the app
  // keeps a page's data for that): the stored plan is looked up right away — once a save made on the
  // way out is in — or every table would seem to have jumped back.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    let left = false;
    void (async () => {
      for (let i = 0; i < 50 && !left && onTheWay.get(id); i++) await new Promise((r) => setTimeout(r, 100));
      if (!left) await refreshRef.current();
    })();
    return () => {
      left = true;
    };
  }, [id]);

  // leaving with unsaved changes: the browser asks first
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (latest.current !== base.current) e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, []);

  // leaving the screen (another page of the app, or the browser moving on) before the last change's
  // moment is up: it is saved now. A save already on its way is followed by one more if it needs to be.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    gone.current = false;
    const leave = () => {
      if (latest.current !== base.current) void flushRef.current();
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      gone.current = true;
      leave();
    };
  }, []);

  // (the event day's freeze: a confirmed change's families are told their new table once it is stored)
  const isStored = useCallback((p: Plan) => p === base.current, []);
  return {
    status,
    overTable,
    retry: () => void flush(),
    /** the plan changed on the server (an undo in the history): show it now (after a save in flight) */
    reload: () =>
      void (async () => {
        for (let i = 0; i < 20 && busy.current; i++) await new Promise((r) => setTimeout(r, 250));
        await refresh();
      })(),
    isStored,
  };
}
