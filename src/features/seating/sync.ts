import { DEFAULT_UNIT, type Plan } from './model';
import { mergePlans } from './plan';

/**
 * What the autosave decides (ui/useSeatingSave.ts), apart from the browser: whether an answer from the
 * server may take the place of the plan on the screen, and what a save that met another window's
 * leaves to do. Unit-tested in tests/unit/seating-sync.test.ts.
 */

/** Keys in one order, so two plans that say the same are equal however they were put together. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.entries(v)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => [k, plain(x)]),
  );
}
const byId = <T extends { id: string }>(list: readonly T[]) =>
  [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

/**
 * Do two plans say the same? The order of tables, landmarks and rules doesn't count, nor a unit's
 * settings that are all at their defaults (the server doesn't send those back).
 */
export function samePlan(a: Plan, b: Plan): boolean {
  if (a === b) return true;
  const blank = JSON.stringify(plain(DEFAULT_UNIT));
  const words = (p: Plan) =>
    JSON.stringify(
      plain({
        ...p,
        layout: { ...p.layout, landmarks: byId(p.layout.landmarks) },
        tables: byId(p.tables),
        rules: byId(p.rules),
        units: Object.fromEntries(
          Object.entries(p.units).filter(([, u]) => JSON.stringify(plain(u)) !== blank),
        ),
      }),
    );
  return words(a) === words(b);
}

/**
 * May the plan in a server's answer take the place of the one here? Only a newer one, asked for after
 * the last save was stored (an answer that was on its way meanwhile is older than what is here), and
 * only while nothing here is unsaved or being saved.
 */
export const takesOver = (now: {
  /** the version here when the answer was asked for, and now */
  asked: number;
  version: number;
  /** the answer's */
  server: number;
  /** changes here that aren't stored, or a save on its way */
  unsaved: boolean;
  saving: boolean;
}): boolean => !now.unsaved && !now.saving && now.asked === now.version && now.server > now.version;

export type Conflict =
  /** the server has this very plan: a save of ours that did arrive, though its answer didn't */
  | { kind: 'stored' }
  /** nothing new from the other window: this plan is saved again, and nothing changes on the screen */
  | { kind: 'again' }
  /** the other window's changes too: show them */
  | { kind: 'merged'; plan: Plan };

/** Another save was first (409): what this window does with the plan that is stored now. */
export function resolveConflict(base: Plan, local: Plan, server: Plan): Conflict {
  if (samePlan(local, server)) return { kind: 'stored' };
  const merged = mergePlans(base, local, server);
  return samePlan(merged, local) ? { kind: 'again' } : { kind: 'merged', plan: merged };
}

/**
 * The most a request may carry and still finish after its page is gone (fetch's `keepalive`: browsers
 * refuse more than 64 KB, all such requests together).
 */
export const KEEPALIVE_BYTES = 60_000;
export const fitsKeepalive = (body: unknown): boolean =>
  new TextEncoder().encode(JSON.stringify(body)).length <= KEEPALIVE_BYTES;
