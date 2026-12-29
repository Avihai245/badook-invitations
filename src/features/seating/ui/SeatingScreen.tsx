'use client';

import {
  CircleAlert,
  FileSpreadsheet,
  LoaderCircle,
  Maximize,
  PlayCircle,
  Printer,
  Sparkles,
  WandSparkles,
} from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Hint, PageHeader, Segmented, cn, useToast } from '@/components/app';
import type { SeatingDayInfo } from '@/features/event-day/server/pages';
import { useSeatingDay } from '@/features/event-day/ui/SeatingDay';
import { hostApi } from '@/features/invitations/app/api';
import { commit, createHistory, redo, undo, type History } from '@/features/invitations/editor/history';
import { useUi } from '@/lib/i18n/client';
import { applySolution, keptUnits, movableSeated, solverInput, undoRun, type AutoRun } from '../auto';
import { calibrate, moveTogether, planScale, type Point } from '../geometry';
import {
  LIMITS,
  newId,
  type LandmarkKind,
  type Plan,
  type PlanBackground,
  type SeatingSettings,
  type SeatingState,
  type TableShape,
  type UnitInfo,
} from '../model';
import {
  addLandmark,
  addRule,
  addTable,
  assign,
  bringInside,
  calibrateHall,
  canSeat,
  changeHall,
  dropStale,
  duplicateTable,
  isRemovalOf,
  moveItems,
  occupancy as occupancyOf,
  outsideTables,
  removeItems,
  removeRule,
  restoreItems,
  rotateItems,
  seatingStats,
  setUnitSettings,
  unassign,
  unitsAt,
  unitsById,
  updateLandmark,
  updateTable,
  type TablePatch,
} from '../plan';
import { panelShape, placePanel, type PanelPlace } from '../panel';
import type { SolverProgress, SolverResult } from '../solver';
import { applyTemplate, templateCount, type HallTemplate } from '../templates';
import { wordsChange } from '../words';
import { applyArrange, type ArrangeAnswer } from '../arrange';
import { ArrangeDialog } from './ArrangeDialog';
import { AutoDialog, AutoResult, AutoUpgrade, runSolver, WordsPanel } from './auto';
import { CanvasToolbar, SeatingHelp } from './CanvasToolbar';
import { AddGuestsPicker, RulesDialog, SeatPicker, UnitDialog } from './dialogs';
import { GuestsPanel, listedUnits } from './GuestsPanel';
import { LandmarkInspector, TableInspector, type PanelDock } from './Inspector';
import { PlanFileError, isPdf, preparePlanFile, renderStoredPdf, uploadTo } from './plan-file';
import { LineLengthDialog, PlanDialog, type PlanBusy } from './PlanDialog';
import { SeatingCanvas, type CanvasControls } from './SeatingCanvas';
import { LearnCard, SeatingTutorial } from './SeatingTutorial';
import { TemplatePicker } from './TemplatePicker';
import { isTyping, useEscapeBack } from './useEscapeBack';
import { useSeatingSave, type SaveStatus } from './useSeatingSave';

export type AutoAccess = 'on' | 'plan' | 'off';

type DialogState =
  | { kind: 'seat'; unitId: string }
  | { kind: 'add'; tableId: string }
  | { kind: 'unit'; unitId: string }
  | { kind: 'rules' }
  | { kind: 'plan' }
  | { kind: 'line'; a: Point; b: Point }
  | { kind: 'auto' }
  | { kind: 'arrange' }
  /** `tool`: the one that was asked for (the dialog is named after it) */
  | { kind: 'upgrade'; tool: 'auto' | 'arrange' }
  | null;

type Drag = { unitId: string; x: number; y: number; over: { tableId: string; ok: boolean } | null };

/** Between the picked table's panel and the map's edge, px */
const PANEL_EDGE = 12;
/** The notice along the map's top (tables outside the hall): the room a panel leaves it, px */
const NOTICE_ROOM = 60;

/** One toast for seating people: the next one takes its place, so a run of drops doesn't pile toasts over the map. */
const SEAT_TOAST = 'seating-seat';

/**
 * The seating screen (/app/invitations/[id]/seating): the map of the hall — floor plan, tables,
 * landmarks — beside the guest list, with undo / redo, autosave, the automatic seating (feature
 * `seating_auto`), print and Excel. On phones the map and the list are two views of one screen, and the
 * whole editor can go full screen. With the event day (`day`): telling guests their table, the freeze
 * (a change that moves families already told their number is asked first) and the history of changes.
 */
export function SeatingScreen({
  id,
  initial,
  auto,
  autoPlan,
  planBase,
  day = null,
  wordsAi = false,
  arrangeAi = 'off',
}: {
  id: string;
  initial: SeatingState;
  auto: AutoAccess;
  /** the AI that reads rules in words is there (with the automatic seating) */
  wordsAi?: boolean;
  /** "change it in words" (arrange.ts): there, in a bigger package, or not offered */
  arrangeAi?: AutoAccess;
  /** the plan that has the automatic seating (by the billing page's name), for the upgrade prompt */
  autoPlan: string;
  planBase: string;
  /** the event day's side of the seating: what families were told, telling them, the history */
  day?: SeatingDayInfo | null;
}) {
  const { t, fmt, plural, number, locale, dir } = useUi();
  const s = t.seating;
  const { toast } = useToast();

  const [units, setUnits] = useState<UnitInfo[]>(initial.units);
  const [venue, setVenue] = useState(initial.venue);
  const byId = useMemo(() => unitsById(units), [units]);
  const [history, setHistory] = useState<History<Plan>>(() =>
    createHistory(dropStale(initial.plan, unitsById(initial.units))),
  );
  const plan = history.present;
  const update = useCallback(
    (fn: (p: Plan) => Plan, key: string | null = null) =>
      setHistory((h) => {
        const next = fn(h.present);
        return next === h.present ? h : commit(h, next, { key });
      }),
    [],
  );

  const onServerPlan = useCallback(
    (next: Plan, merged: boolean) => {
      setHistory(createHistory(next));
      if (merged) toast({ title: s.save.merged });
    },
    [toast, s.save.merged],
  );
  const onUnits = useCallback((state: SeatingState) => {
    setUnits(state.units);
    setVenue(state.venue);
  }, []);
  const controls = useRef<CanvasControls>(null);
  const held = useCallback(() => controls.current?.busy() ?? false, []);
  const save = useSeatingSave({ id, initial, plan, onServerPlan, onUnits, held });

  const [selection, setSelection] = useState<string[]>([]);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [tab, setTab] = useState<'map' | 'guests'>('map');
  const [full, setFull] = useState(false);
  const [snap, setSnap] = useState(true);
  const [calibrating, setCalibrating] = useState(false);
  const [showPending, setShowPending] = useState(plan.layout.settings.includePending);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [tableError, setTableError] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState<PlanBusy>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [converting, setConverting] = useState<'working' | 'failed' | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SolverProgress | null>(null);
  const [autoError, setAutoError] = useState<string | null>(null);
  // what the host wrote in "write what to change": kept while the dialog is closed, until it is done
  const [arrangeText, setArrangeText] = useState('');
  // the automatic seating's latest run: its result beside the map, and what "undo the arrangement" takes back
  const [autoRun, setAutoRun] = useState<(AutoRun & { result: SolverResult }) | null>(null);
  const [keepSeated, setKeepSeated] = useState(true);
  const [runs, setRuns] = useState(0);
  const cancelRun = useRef<(() => void) | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const mapArea = useRef<HTMLDivElement>(null);

  const taken = useMemo(() => occupancyOf(plan, byId), [plan, byId]);
  const stats = useMemo(() => seatingStats(plan, units), [plan, units]);
  // the seats a ready-made hall is set for: the confirmed guests, else everyone not declined
  const planFor = useMemo(() => {
    if (stats.confirmed) return stats.confirmed;
    const expected = units.filter((u) => u.status !== 'declined').reduce((n, u) => n + u.seats, 0);
    return expected || 100;
  }, [stats.confirmed, units]);
  // the guest list's people who didn't answer yet (the notice under the summary counts them)
  const pendingPeople = useMemo(() => {
    const pending = units.filter((u) => u.status === 'pending');
    return pending.reduce((n, u) => n + u.seats, 0) || pending.length;
  }, [units]);
  const [learnOpen, setLearnOpen] = useState(false);
  // "start from the empty hall": the ready-made halls step aside until the next visit
  const [blank, setBlank] = useState(false);
  const tablesById = useMemo(() => new Map(plan.tables.map((x) => [x.id, x])), [plan.tables]);
  const names = useMemo(() => new Map(units.map((u) => [u.id, u.name])), [units]);
  const numbers = useMemo(() => new Map(plan.tables.map((x) => [x.id, x.number])), [plan.tables]);
  const dayTools = useSeatingDay({
    id,
    day,
    plan,
    names,
    saveStatus: save.status,
    isStored: save.isStored,
    onServerChange: save.reload,
  });
  /**
   * a change to who sits where or to the tables' numbers (asked first when it moves told families);
   * `then` once it is made
   */
  const edit = (fn: (p: Plan) => Plan, key: string | null = null, then?: () => void) =>
    dayTools.guard(fn, () => {
      update(fn, key);
      then?.();
    });
  /** undo / redo, the same way */
  const step = (fn: typeof undo) => {
    const next = fn(history);
    if (next !== history) dayTools.guard(next.present, () => setHistory(fn));
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  /**
   * "Undo" on the notice of a deletion brings back what that deletion took, also when something else
   * was done since: a plain undo when it is still the last step, else they return to the plan as it is
   */
  const undoRemoval = (before: Plan, ids: ReadonlySet<string>) => {
    if (isRemovalOf(history.past.at(-1), history.present, ids)) step(undo);
    else edit((p) => restoreItems(p, before, ids, byId));
  };
  const undoRemovalRef = useRef(undoRemoval);
  undoRemovalRef.current = undoRemoval;
  const bg = plan.layout.background;
  const planUrl = bg && bg.type !== 'application/pdf' && planBase ? `${planBase}/${bg.path}` : null;
  // the venue's current plan is the one in use (after a new one arrives, the old one no longer is)
  const usingVenue =
    !!bg && !!venue?.plan && plan.layout.source === 'partner' && plan.layout.venuePlan === venue.plan.path;

  // ── undo / redo from the keyboard (not while typing in a field) ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || isTyping(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        stepRef.current(undo);
      } else if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        stepRef.current(redo);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Esc steps back: out of calibrating, then the picked table's panel, then full screen — one step a
  // press, and only the top layer's: a "?" card, an ⓘ, a menu or a dialog closes on its own Esc, and
  // the map's table drops itself, without the screen stepping back too (useEscapeBack)
  useEscapeBack(root, () => {
    if (dialog) return;
    if (calibrating) setCalibrating(false);
    else if (selection.length) setSelection([]);
    else if (full) setFull(false);
  });

  // full screen: the page behind doesn't scroll
  useEffect(() => {
    if (!full) return;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = overflow;
    };
  }, [full]);

  // a venue's PDF plan becomes an image the first time (the server has no PDF renderer)
  const convertingRef = useRef(false);
  useEffect(() => {
    if (!bg || bg.type !== 'application/pdf' || convertingRef.current || !planBase) return;
    convertingRef.current = true;
    setConverting('working');
    void (async () => {
      try {
        const image = await renderStoredPdf(`${planBase}/${bg.path}`);
        const stored = await storePlan(image.blob, image.type);
        const widthM = venue?.widthMeters ?? null;
        // the same plan drawn: no step of its own, and no way back to the PDF nobody can see
        setHistory((h) => ({
          ...h,
          past: h.past.filter((p) => p.layout.background?.path !== bg.path),
          present: changeHall(h.present, {
            background: { path: stored, type: image.type, width: image.width, height: image.height },
            source: h.present.layout.source,
            venuePlan: h.present.layout.venuePlan,
            metersPerPixel: widthM ? widthM / image.width : h.present.layout.metersPerPixel,
          }),
          future: [],
          lastKey: null,
        }));
        setConverting(null);
      } catch {
        setConverting('failed');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per PDF plan
  }, [bg?.path, bg?.type]);

  /** Uploads a plan image; returns its path in storage. */
  const storePlan = async (blob: Blob, type: string, onProgress?: (p: number) => void): Promise<string> => {
    const res = await hostApi<{ ok: boolean; path: string; url: string; code?: string }>(
      `/api/invitations/${id}/seating/upload`,
      { method: 'POST', body: { contentType: type, size: blob.size } },
    );
    if (!res.ok || !res.body?.ok)
      throw new PlanFileError(res.status === 413 ? 'too_large' : res.status === 415 ? 'bad_type' : 'failed');
    await uploadTo(res.body.url, blob, type, onProgress);
    return res.body.path;
  };

  // ── tables, landmarks ──
  const select = (ids: string[]) => {
    setSelection(ids);
    setTableError(null);
  };
  // (a click is a discrete event: the plan it sees is the latest one)
  const tablesFull = () =>
    toast({ variant: 'danger', title: fmt(s.toasts.tablesFull, { max: LIMITS.tables }) });
  const addTableAt = (shape: TableShape) => {
    if (plan.tables.length >= LIMITS.tables) return tablesFull();
    const r = addTable(plan, shape, controls.current?.center() ?? null);
    update(() => r.plan);
    select([r.id]);
  };
  // a ready-made hall (templates.ts) for the guests there are — one step to undo
  const pickTemplate = (key: HallTemplate) => {
    const next = applyTemplate(plan, key, planFor);
    update(() => next);
    setSelection([]);
    const placed = next.tables.length - plan.tables.length;
    const { needed } = templateCount(key, planFor);
    toast({
      title: fmt(s.templates.applied, { name: s.templates.items[key].title }),
      // a full room holds fewer tables than the guests need: said, not found out later
      ...(placed < needed
        ? {
            description: fmt(s.templates.fewer, { n: number(placed), needed: number(needed) }),
            duration: 9000,
          }
        : {}),
      variant: 'success',
    });
  };
  const addLandmarkAt = (kind: LandmarkKind) => {
    if (plan.layout.landmarks.length >= LIMITS.landmarks) {
      toast({ variant: 'danger', title: fmt(s.toasts.landmarksFull, { max: LIMITS.landmarks }) });
      return;
    }
    const r = addLandmark(plan, kind, controls.current?.center() ?? null);
    update(() => r.plan);
    select([r.id]);
  };
  const patchTable = (tableId: string, patch: TablePatch, leaving = false) => {
    const r = updateTable(plan, byId, tableId, patch);
    if (!r.ok) {
      // typed in a panel that is closing: the refusal is not the next table's to show
      if (leaving) return;
      setTableError(
        r.reason === 'number_taken'
          ? fmt(s.inspector.numberTaken, { number: r.number })
          : fmt(s.inspector.belowSeated, { seated: r.seated }),
      );
      return;
    }
    setTableError(null);
    edit(
      (p) => {
        const next = updateTable(p, byId, tableId, patch);
        return next.ok ? next.plan : p;
      },
      `table:${tableId}:${Object.keys(patch).join(',')}`,
    );
  };
  const removeSelected = (ids: readonly string[]) => {
    if (!ids.length) return;
    const first = plan.tables.find((x) => ids.includes(x.id));
    const mark = ids.length === 1 ? plan.layout.landmarks.find((m) => m.id === ids[0]) : undefined;
    const before = plan;
    const removed = new Set(ids);
    setSelection([]);
    edit(
      (p) => removeItems(p, removed),
      null,
      () =>
        toast({
          title:
            ids.length === 1 && first
              ? fmt(s.toasts.removed.one, { number: first.number })
              : mark
                ? fmt(s.toasts.removedLandmark, { name: mark.label || s.landmarks[mark.kind] })
                : plural(s.toasts.removed, ids.length),
          action: {
            label: s.toasts.undo,
            altText: s.toasts.undo,
            onClick: () => undoRemovalRef.current(before, removed),
          },
        }),
    );
  };
  const nudge = (ids: readonly string[], dx: number, dy: number) => {
    const from = new Map<string, Point>();
    for (const x of [...plan.tables, ...plan.layout.landmarks])
      if (ids.includes(x.id)) from.set(x.id, { x: x.x, y: x.y });
    const moves = moveTogether(plan, from, { x: dx, y: dy });
    update((p) => moveItems(p, moves), `nudge:${ids.join(',')}`);
  };
  const rotate = (ids: readonly string[], degrees: number) =>
    update((p) => rotateItems(p, new Set(ids), degrees), `rotate:${ids.join(',')}`);

  // ── tables outside the hall (moved there before the walls held them, or by a smaller hall) ──
  const outside = useMemo(() => outsideTables(plan), [plan]);
  const numbersOf = (list: readonly { number: number }[]) => {
    const names = new Intl.ListFormat(locale === 'he' ? 'he' : 'en', { type: 'conjunction' });
    const shown = list.slice(0, 6).map((x) => String(x.number));
    return list.length > shown.length
      ? fmt(s.warnings.outsideMore, { numbers: shown.join(', '), n: list.length - shown.length })
      : names.format(shown);
  };
  const bringBack = () => {
    const next = bringInside(plan);
    update(() => next);
    setSelection([]);
    toast({
      variant: 'success',
      title: plural(s.toasts.broughtBack, outside.length, { numbers: numbersOf(outside) }),
    });
    // the whole hall in view, with them in it
    requestAnimationFrame(() => controls.current?.fit());
  };

  // ── seating people ──
  const seat = (unitId: string, tableId: string): boolean => {
    const check = canSeat(plan, byId, unitId, tableId);
    const unit = byId.get(unitId);
    if (!check.ok) {
      if (check.reason === 'full') {
        const vars = { number: check.table.number, name: unit?.name ?? '', needed: check.needed };
        toast({
          id: SEAT_TOAST,
          variant: 'danger',
          title: check.free > 0 ? plural(s.blocked.full, check.free, vars) : fmt(s.blocked.fullNone, vars),
        });
      } else if (check.reason === 'declined')
        toast({
          id: SEAT_TOAST,
          variant: 'danger',
          title: fmt(s.blocked.declined, { name: unit?.name ?? '' }),
        });
      return false;
    }
    const moved = !!plan.assignments[unitId] && plan.assignments[unitId]!.tableId !== tableId;
    const table = tablesById.get(tableId);
    const fn = (p: Plan) => assign(p, byId, unitId, tableId).plan;
    dayTools.guard(fn, () => {
      update(fn);
      toast({
        id: SEAT_TOAST,
        variant: 'success',
        title: fmt(moved ? s.blocked.moved : s.blocked.seated, {
          name: unit?.name ?? '',
          number: table?.number ?? '',
        }),
      });
    });
    return true;
  };

  // dragging a family from the list onto a table
  const overTable = (x: number, y: number, unitId: string) => {
    const el = document.elementFromPoint(x, y)?.closest<SVGGElement>('[data-table-id]');
    const tableId = el?.dataset.tableId;
    return tableId ? { tableId, ok: canSeat(plan, byId, unitId, tableId).ok } : null;
  };

  // ── the floor plan ──
  const commitBackground = (
    background: PlanBackground | null,
    source: Plan['layout']['source'],
    mpp: number | null,
    venuePlan: string | null = null,
  ) => update((p) => changeHall(p, { background, source, venuePlan, metersPerPixel: mpp }));
  const onPlanFile = async (file: File) => {
    setPlanError(null);
    setPlanBusy(isPdf(file) ? { kind: 'rendering' } : { kind: 'uploading', percent: 0 });
    try {
      const image = await preparePlanFile(file);
      setPlanBusy({ kind: 'uploading', percent: 0 });
      const path = await storePlan(image.blob, image.type, (percent) =>
        setPlanBusy({ kind: 'uploading', percent }),
      );
      commitBackground({ path, type: image.type, width: image.width, height: image.height }, 'upload', null);
      setDialog(null);
      toast({ variant: 'success', title: s.toasts.uploaded });
    } catch (err) {
      const code = err instanceof PlanFileError ? err.code : 'failed';
      setPlanError(
        code === 'too_large'
          ? // a PDF may be larger than an image: each is told its own limit
            isPdf(file)
            ? s.plan.tooLargePdf
            : s.plan.tooLarge
          : code === 'bad_type'
            ? s.plan.badType
            : code === 'pdf'
              ? s.plan.pdfFailed
              : s.plan.failed,
      );
    } finally {
      setPlanBusy(null);
    }
  };
  const useVenuePlan = () => {
    if (!venue?.plan) return;
    const v = venue.plan;
    commitBackground(v, 'partner', venue.widthMeters && v.width ? venue.widthMeters / v.width : null, v.path);
    convertingRef.current = false;
    setDialog(null);
  };
  const rescaleTo = (next: number | null) => {
    const current = planScale(plan.layout);
    if (!next || !current) {
      toast({ variant: 'danger', title: s.plan.lineTooShort });
      return;
    }
    update((p) => calibrateHall(p, next / current, next));
    toast({ variant: 'success', title: s.plan.calibratedToast });
  };

  /** the map, where a change just landed: on a phone it is the other view, below the buttons */
  const showMap = () => {
    setTab('map');
    requestAnimationFrame(() => {
      const el = editor.current;
      if (!el || full || el.getBoundingClientRect().top < window.innerHeight / 2) return;
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
    });
  };

  // the plan at the moment a change is made: a run, or the question about told families, can take a while
  const planNow = useRef(plan);
  planNow.current = plan;

  // ── the automatic seating ──
  /** `last`: "rearrange", the run on the screen with whoever it placed placed again */
  const run = (last: AutoRun | null = null) => {
    if (cancelRun.current) return;
    const refuse = (why: string) => {
      setAutoError(why);
      setDialog({ kind: 'auto' });
    };
    if (!plan.tables.length) return refuse(s.auto.noTables);
    const keep = last ? last.keep : keepSeated;
    const kept = keptUnits(plan, keep, last);
    const input = solverInput(plan, units, Math.floor(Math.random() * 2 ** 31), kept);
    if (!input.units.length) return refuse(s.auto.noUnits);
    const placed = new Set(input.units.map((u) => u.id).filter((uid) => !input.fixed[uid]));
    if (keep && !placed.size && movableSeated(plan, units).length) return refuse(s.auto.allKept);
    setAutoError(null);
    setRunning(true);
    setProgress(null);
    // a safety net for slow devices: a very large event stops after 10 s with the best found so far
    input.options.maxMs = 10_000;
    cancelRun.current = runSolver(input, {
      progress: setProgress,
      done: (r) => {
        setRunning(false);
        cancelRun.current = null;
        const place = (p: Plan) => applySolution(p, units, r, kept);
        const before = planNow.current;
        const after = place(before);
        dayTools.guard(after, () => {
          const now = planNow.current;
          const made = now === before ? after : place(now);
          update(() => made);
          setAutoRun({ before: now, after: made, keep, placed, result: r });
          setRuns((n) => n + 1);
        });
        setDialog(null);
        showMap();
      },
      error: () => {
        setRunning(false);
        cancelRun.current = null;
        setAutoError(s.auto.failed);
      },
    });
  };
  const openAuto = () => {
    if (auto === 'plan') setDialog({ kind: 'upgrade', tool: 'auto' });
    else {
      setAutoError(null);
      setKeepSeated(true);
      setDialog({ kind: 'auto' });
    }
  };
  // the result stays while the run can still be taken back as one; once it was undone, or people were
  // moved after it, what the panel says is no longer how they sit
  const shownRun = autoRun && undoRun(plan, autoRun) ? autoRun : null;
  const undoAuto = (last: AutoRun) => {
    if (plan === last.after) step(undo);
    else edit((p) => undoRun(p, last) ?? p);
  };
  const setSettings = (patch: Partial<SeatingSettings>) =>
    update(
      (p) => ({ ...p, layout: { ...p.layout, settings: { ...p.layout.settings, ...patch } } }),
      'settings',
    );

  // print and Excel read what is saved: wait for the last change to be stored first
  const statusRef = useRef<SaveStatus>(save.status);
  statusRef.current = save.status;
  /** resolves once the last change is stored — false when it isn't (saving failed, or is taking long) */
  const whenSaved = async (): Promise<boolean> => {
    for (let i = 0; i < 40 && statusRef.current !== 'saved'; i++) {
      if (statusRef.current === 'failed' || statusRef.current === 'over') break;
      await new Promise((r) => setTimeout(r, 150));
    }
    return statusRef.current === 'saved';
  };
  /** print and Excel would show an older seating: said, instead of opening it */
  const notSaved = () =>
    toast({
      id: 'seating-not-saved',
      variant: 'danger',
      title: s.save.notYet,
      action: { label: s.save.retry, altText: s.save.retry, onClick: save.retry },
    });
  const openPrint = async () => {
    const url = new URL(`/app/invitations/${id}/seating/print`, window.location.href).href;
    if (statusRef.current === 'saved') {
      window.open(url, '_blank', 'noopener');
      return;
    }
    // the tab opens with the click (browsers block one that opens later) and waits for the save
    const page = window.open('', '_blank');
    if (page) page.opener = null;
    if (!(await whenSaved())) {
      page?.close();
      notSaved();
    } else if (page) page.location.replace(url);
    else window.open(url, '_blank', 'noopener');
  };
  const openExcel = async () => {
    if (await whenSaved()) window.location.assign(`/api/invitations/${id}/seating/export`);
    else notSaved();
  };

  const selectedTable = selection.length === 1 ? tablesById.get(selection[0]!) : undefined;
  const selectedLandmark =
    selection.length === 1 ? plan.layout.landmarks.find((m) => m.id === selection[0]) : undefined;

  // The picked table's (or landmark's) panel opens beside it, so the map stays still: on the side of the
  // map that doesn't cover it, once the finger or the mouse is up. It is looked at again after each move
  // of the item (a drag, the arrow keys, an undo) and each new size of the map. Only when no side leaves
  // it in sight does the map move, just enough to show it (panel.ts) — and it goes back when the panel
  // closes, or a small screen's map would creep away under one table after the other.
  const [pressing, setPressing] = useState(false);
  const [measured, setMeasured] = useState(0);
  const [place, setPlace] = useState<PanelPlace>({
    sheet: false,
    side: dir === 'rtl' ? 'right' : 'left',
    width: 330,
    inset: { left: PANEL_EDGE, right: PANEL_EDGE },
  });
  const picked = selectedTable ?? selectedLandmark;
  const notice = outside.length > 0 && !calibrating && !shownRun;
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  useLayoutEffect(() => {
    const item = pickedRef.current;
    const c = controls.current;
    const area = mapArea.current;
    const panel = area?.querySelector<HTMLElement>(
      '[data-testid="table-inspector"], [data-testid="landmark-inspector"]',
    );
    if (!item && !pressing) c?.settle();
    // (a phone showing the guest list: the map has no size)
    if (!item || pressing || !c || !panel || !area?.clientWidth) return;
    const map = { w: area.clientWidth, h: area.clientHeight };
    const shape = panelShape(map, window.innerWidth < 640);
    // clear of the site's accessibility button, which floats at the side of the screen (`own`: in the
    // map's own pixels, as larger text zooms the page)
    const box = area.getBoundingClientRect();
    const own = map.w / box.width;
    const button = full ? null : document.querySelector('.a11y-launcher')?.getBoundingClientRect();
    const onLeft = !!button && button.left < box.left + box.width / 2;
    const clear = (px: number) => Math.max(PANEL_EDGE, Math.ceil(px * own) + 8);
    const inset = {
      left: button && onLeft ? clear(button.right - box.left) : PANEL_EDGE,
      right: button && !onLeft ? clear(box.right - button.left) : PANEL_EDGE,
    };
    const now = { ...shape, inset };
    if (
      now.sheet !== place.sheet ||
      now.width !== place.width ||
      inset.left !== place.inset.left ||
      inset.right !== place.inset.right
    ) {
      // its shape first (its height follows from it), then its side: this runs again before a paint
      setPlace((p) => ({ ...p, ...now }));
      return;
    }
    const { side, by } = placePanel(c.boxOf(item), map, panel.offsetHeight, place);
    if (side !== place.side) setPlace((p) => ({ ...p, side }));
    if (by.x || by.y) c.panBy(by.x, by.y);
  }, [picked?.id, picked?.x, picked?.y, pressing, measured, place, full, notice]);
  const dock: PanelDock = {
    place,
    away: pressing,
    top: notice ? NOTICE_ROOM : 0,
    launcher: !full,
  };
  // the automatic seating's result waits while a panel is in its corner, or along the bottom
  const panelAtEnd = place.sheet || (place.side === 'left') === (dir === 'rtl');
  const unseatedCandidates = (tableId: string) =>
    listedUnits(plan, units, showPending).filter(
      (u) =>
        u.status !== 'declined' &&
        (!plan.assignments[u.id] || plan.assignments[u.id]!.tableId === tableId) &&
        !unitsAt(plan, tableId).includes(u.id),
    );
  const lockedCount = plan.tables.filter((x) => x.locked).length;
  const notCalibrated = !!bg?.width && !plan.layout.metersPerPixel;

  const saveLine: Record<SaveStatus, string> = {
    saved: s.save.saved,
    pending: s.save.saving,
    saving: s.save.saving,
    failed: s.save.failed,
    over: fmt(s.save.over, { number: save.overTable ?? '' }),
  };

  const autoButton =
    auto === 'off' ? null : (
      <Hint text={auto === 'plan' ? fmt(s.actions.autoLockedHint, { plan: autoPlan }) : s.actions.autoHint}>
        <Button icon={<Sparkles />} onClick={openAuto} data-testid="auto-seat">
          {s.actions.auto}
        </Button>
      </Hint>
    );

  const arrangeButton =
    arrangeAi === 'off' ? null : (
      <Hint
        text={
          arrangeAi === 'plan' ? fmt(s.actions.autoLockedHint, { plan: autoPlan }) : s.actions.arrangeHint
        }
      >
        <Button
          variant="secondary"
          icon={<WandSparkles className="text-brand-deep" />}
          onClick={() =>
            setDialog(arrangeAi === 'plan' ? { kind: 'upgrade', tool: 'arrange' } : { kind: 'arrange' })
          }
          data-testid="arrange-open"
        >
          {s.actions.arrange}
        </Button>
      </Hint>
    );
  /**
   * the host approved an instruction in words: one step, asked first when it moves told families. The
   * dialog (with the answer) stays until the change is really made — "no" to that question is not the
   * end of what was prepared.
   */
  const applyArranged = (answer: ArrangeAnswer) => {
    const before = planNow.current;
    const asked = applyArrange(before, units, answer, newId);
    dayTools.guard(asked.plan, () => {
      // what is said is what was really done, on the plan as it is now
      const now = planNow.current;
      const made = now === before ? asked : applyArrange(now, units, answer, newId);
      if (!made.done) {
        toast({ title: s.arrange.doneNothing });
        return;
      }
      update(() => made.plan);
      setDialog(null);
      // a table that was moved is picked and shown: it is no longer where the host last saw it
      select(made.moved);
      setArrangeText('');
      showMap();
      const table = made.plan.tables.find((x) => x.id === made.moved[0]);
      if (table)
        requestAnimationFrame(() => {
          controls.current?.reveal({ x: table.x, y: table.y });
          // (its panel opened by where it was: it finds its side again)
          setMeasured((n) => n + 1);
        });
      toast({
        variant: 'success',
        title: plural(s.arrange.done, made.done),
        // long enough to read what was done and still reach "undo"
        duration: 8000,
        action: { label: s.toasts.undo, altText: s.toasts.undo, onClick: () => stepRef.current(undo) },
      });
    });
  };

  const editorHeight = full ? 'min-h-0 flex-1' : 'h-[72dvh] min-h-[460px] lg:h-[min(76dvh,860px)]';

  return (
    <div ref={root} className="mx-auto max-w-[1760px] px-4 pt-6 pb-16 sm:px-6">
      <PageHeader
        size="section"
        title={s.title}
        description={s.subtitle}
        help={<SeatingHelp />}
        actions={
          <>
            {autoButton}
            {arrangeButton}
            {dayTools.actions}
            <Hint text={s.actions.printHint}>
              <Button
                variant="secondary"
                icon={<Printer />}
                onClick={() => void openPrint()}
                data-testid="print"
              >
                {s.actions.print}
              </Button>
            </Hint>
            <Hint text={s.actions.excelHint}>
              <Button
                variant="secondary"
                icon={<FileSpreadsheet />}
                onClick={() => void openExcel()}
                data-testid="excel"
              >
                {s.actions.excel}
              </Button>
            </Hint>
            <Button
              variant="secondary"
              icon={<PlayCircle className="text-brand-deep" />}
              onClick={() => setLearnOpen(true)}
              data-testid="seating-learn"
            >
              {s.learn.button}
            </Button>
          </>
        }
      />
      <SeatingTutorial open={learnOpen} onOpenChange={setLearnOpen} />
      <LearnCard onPlay={() => setLearnOpen(true)} />

      {/* where things stand */}
      <div
        className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]"
        aria-label={s.summary.label}
        data-testid="seating-summary"
      >
        <span className="font-semibold">
          {fmt(s.summary.seated, {
            seated: number(stats.seatedConfirmed),
            confirmed: number(stats.confirmed),
          })}
        </span>
        <span className="text-muted">
          {plural(s.summary.tables, plan.tables.length, { seats: number(stats.seats) })}
        </span>
        <span
          className={stats.unseatedUnits ? 'text-warning' : stats.confirmed ? 'text-success' : 'text-muted'}
        >
          {stats.unseatedUnits
            ? plural(s.summary.unseated, stats.unseatedUnits)
            : stats.confirmed
              ? s.summary.allSeated
              : s.summary.none}
        </span>
        <span
          role="status"
          className={cn(
            'ms-auto flex items-center gap-1.5 text-[12.5px]',
            save.status === 'failed' || save.status === 'over' ? 'text-danger' : 'text-muted',
          )}
        >
          {save.status === 'saving' || save.status === 'pending' ? (
            <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
          ) : null}
          {saveLine[save.status]}
          {save.status === 'failed' ? (
            <Button size="sm" variant="ghost" onClick={save.retry}>
              {s.save.retry}
            </Button>
          ) : null}
        </span>
      </div>

      {/* one guest list for the invitation and the seating: where it is, and seating before the replies */}
      {!units.length ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-line bg-subtle px-3.5 py-3 text-[13.5px]"
          data-testid="seating-guests-notice"
        >
          <p className="min-w-0 flex-1 basis-64">{s.notice.empty}</p>
          <Button asChild size="sm" variant="secondary">
            <Link href={`/app/invitations/${id}/guests`}>{s.notice.toList}</Link>
          </Button>
        </div>
      ) : !stats.confirmed && pendingPeople > 0 && !showPending ? (
        <div
          className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 rounded-card border border-line bg-subtle px-3.5 py-3 text-[13.5px]"
          data-testid="seating-guests-notice"
        >
          <p className="min-w-0 flex-1 basis-64">{plural(s.notice.pending, pendingPeople)}</p>
          <Button
            size="sm"
            onClick={() => {
              setShowPending(true);
              setTab('guests');
            }}
            data-testid="seating-seat-by-list"
          >
            {s.notice.seatByList}
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={`/app/invitations/${id}/guests`}>{s.notice.toList}</Link>
          </Button>
        </div>
      ) : null}

      {/* what needs attention */}
      <div className="mt-2 flex flex-col gap-2">
        {stats.over.slice(0, 3).map((x) => (
          <p
            key={x.id}
            className="flex items-start gap-2 rounded-card border border-danger-line bg-danger-bg px-3 py-2 text-[13px] text-danger"
          >
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {fmt(s.warnings.over, { number: x.number, seated: taken.get(x.id) ?? 0, capacity: x.capacity })}
          </p>
        ))}
        {stats.declinedSeated.length ? (
          <p className="flex flex-wrap items-center gap-2 rounded-card border border-warning-line bg-warning-bg px-3 py-2 text-[13px] text-warning">
            <CircleAlert aria-hidden className="size-4 shrink-0" />
            {plural(s.warnings.declined, stats.declinedSeated.length)}
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                edit(
                  (p) => unassign(p, stats.declinedSeated),
                  null,
                  () => toast({ title: plural(s.toasts.declinedFreed, stats.declinedSeated.length) }),
                )
              }
            >
              {s.warnings.declinedFix}
            </Button>
          </p>
        ) : null}
        {notCalibrated && !converting ? (
          <p className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-info-bg px-3 py-2 text-[13px] text-ink/80">
            {s.warnings.notCalibrated}
            <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'plan' })}>
              {s.warnings.calibrateNow}
            </Button>
          </p>
        ) : null}
        {converting ? (
          <p
            role="status"
            className={cn(
              'rounded-card border px-3 py-2 text-[13px]',
              converting === 'failed'
                ? 'border-danger-line bg-danger-bg text-danger'
                : 'border-line bg-info-bg',
            )}
          >
            {converting === 'failed' ? s.warnings.convertFailed : s.warnings.converting}
          </p>
        ) : null}
      </div>

      {/* phones: the map or the list — and the whole screen for them */}
      <div className="mt-3 flex items-center gap-2 lg:hidden">
        <div className="min-w-0 flex-1">
          <Segmented
            label={s.mobileTabs.label}
            value={tab}
            onValueChange={setTab}
            options={[
              { value: 'map', label: s.mobileTabs.map },
              { value: 'guests', label: `${s.mobileTabs.guests} (${number(stats.unseatedUnits)})` },
            ]}
            fullWidth
          />
        </div>
        <Hint text={s.actions.fullScreenHint}>
          <Button
            variant="secondary"
            size="sm"
            icon={<Maximize />}
            onClick={() => setFull(true)}
            className="sm:hidden"
            data-testid="full-screen-phone"
          >
            {s.actions.fullScreen}
          </Button>
        </Hint>
      </div>

      <div
        ref={editor}
        className={cn(
          'flex flex-col overflow-hidden border-line bg-surface',
          full ? 'fixed inset-0 z-50 h-dvh' : 'mt-3 scroll-mt-16 rounded-card border shadow-sm',
        )}
        data-testid="seating-editor"
        // the site's floating buttons step aside: the assistant's is hidden, and the accessibility one
        // moves into the bar on top (AccessibilityMenu), which keeps room for it at its end
        data-fullscreen={full ? 'seating' : undefined}
      >
        {full ? (
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line ps-3 pe-[56px]">
            <p className="min-w-0 flex-1 truncate text-[15px] font-bold">{s.title}</p>
            <div className="lg:hidden">
              <Segmented
                label={s.mobileTabs.label}
                value={tab}
                onValueChange={setTab}
                options={[
                  { value: 'map', label: s.mobileTabs.map },
                  { value: 'guests', label: s.mobileTabs.guests },
                ]}
              />
            </div>
            {autoButton ? <div className="max-sm:hidden">{autoButton}</div> : null}
            {arrangeButton ? <div className="max-sm:hidden">{arrangeButton}</div> : null}
            <Button size="sm" variant="secondary" onClick={() => setFull(false)}>
              {s.actions.exitFullScreen}
            </Button>
          </div>
        ) : null}
        <div className={cn('grid min-h-0 lg:grid-cols-[340px_minmax(0,1fr)]', editorHeight)}>
          <aside
            className={cn('min-h-0 border-line lg:border-e', tab === 'guests' ? 'block' : 'max-lg:hidden')}
          >
            <GuestsPanel
              id={id}
              plan={plan}
              units={units}
              tablesById={tablesById}
              showPending={showPending}
              onShowPending={setShowPending}
              onSeat={(unitId) => setDialog({ kind: 'seat', unitId })}
              onUnseat={(unitId) => edit((p) => unassign(p, [unitId]))}
              onSettings={(unitId) => setDialog({ kind: 'unit', unitId })}
              onRules={() => setDialog({ kind: 'rules' })}
              onShowTable={(tableId) => {
                select([tableId]);
                setTab('map');
                const x = tablesById.get(tableId);
                if (x) controls.current?.reveal({ x: x.x, y: x.y });
                // (picked already: its panel may be over the middle, where it is now)
                setMeasured((n) => n + 1);
              }}
              onDragStart={(unitId, x, y) => setDrag({ unitId, x, y, over: null })}
              onDragMove={(x, y) => setDrag((d) => (d ? { ...d, x, y, over: overTable(x, y, d.unitId) } : d))}
              onDragEnd={(x, y, cancelled) => {
                const d = drag;
                setDrag(null);
                if (!d || cancelled) return;
                const target = overTable(x, y, d.unitId);
                if (target) seat(d.unitId, target.tableId);
              }}
            />
          </aside>
          <div className={cn('flex min-h-0 min-w-0 flex-col', tab === 'map' ? 'flex' : 'max-lg:hidden')}>
            <CanvasToolbar
              canUndo={history.past.length > 0}
              canRedo={history.future.length > 0}
              snap={snap}
              full={full}
              onAddTable={addTableAt}
              onAddLandmark={addLandmarkAt}
              onUndo={() => step(undo)}
              onRedo={() => step(redo)}
              onZoom={(f) => controls.current?.zoom(f)}
              onFit={() => controls.current?.fit()}
              onSnap={setSnap}
              onPlan={() => {
                setPlanError(null);
                setDialog({ kind: 'plan' });
              }}
              onFull={setFull}
            />
            <div ref={mapArea} className="relative min-h-0 flex-1">
              <SeatingCanvas
                plan={plan}
                occupancy={taken}
                planUrl={planUrl}
                selection={selection}
                snap={snap}
                dropTarget={drag?.over ?? null}
                calibrating={calibrating}
                controls={controls}
                onSelect={select}
                onMove={(moves) => update((p) => moveItems(p, moves))}
                onNudge={nudge}
                onRotate={rotate}
                onDelete={removeSelected}
                onOpenTable={(tableId) => setDialog({ kind: 'add', tableId })}
                onCalibrated={(a, b) => setDialog({ kind: 'line', a, b })}
                onPress={setPressing}
                onResized={() => setMeasured((n) => n + 1)}
              />
              {notice ? (
                <div
                  role="status"
                  className="absolute inset-x-2 top-2 z-10 flex items-center gap-2 rounded-card border border-warning-line bg-warning-bg px-3 py-1.5 text-[13px] text-warning shadow-sm sm:inset-x-auto sm:start-3 sm:max-w-[calc(100%-24px)]"
                  data-testid="tables-outside"
                >
                  <CircleAlert aria-hidden className="size-4 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {plural(s.warnings.outside, outside.length, { numbers: numbersOf(outside) })}
                  </span>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="shrink-0"
                    onClick={bringBack}
                    data-testid="bring-inside"
                  >
                    {s.warnings.outsideFix}
                  </Button>
                </div>
              ) : null}
              {/* nothing on the map yet and no picture of the hall: a ready-made hall, or the venue's plan */}
              {plan.tables.length === 0 && !plan.layout.background && !calibrating && !blank ? (
                <div className="absolute inset-0 z-10 flex items-start justify-center overflow-y-auto p-3 sm:items-center sm:p-6">
                  <TemplatePicker
                    guests={planFor}
                    onPick={pickTemplate}
                    onUpload={() => {
                      setPlanError(null);
                      setDialog({ kind: 'plan' });
                    }}
                    onLearn={() => setLearnOpen(true)}
                    onBlank={() => setBlank(true)}
                  />
                </div>
              ) : null}
              {calibrating ? (
                <div className="absolute inset-x-2 top-2 z-10 flex flex-wrap items-center gap-2 rounded-card border border-info-line bg-info-bg px-3 py-2 text-[13px] shadow-sm sm:inset-x-auto sm:start-3">
                  {s.canvas.calibrating}
                  {/* (it takes the focus: back on the toolbar's button, its explanation opened, and the
                      first Esc closed that instead of this) */}
                  <Button size="sm" variant="secondary" autoFocus onClick={() => setCalibrating(false)}>
                    {s.canvas.calibrateCancel}
                  </Button>
                </div>
              ) : null}
              {shownRun && !calibrating ? (
                <AutoResult
                  result={shownRun.result}
                  run={runs}
                  names={names}
                  numbers={numbers}
                  rules={
                    plan.rules.filter(
                      (r) => r.a in shownRun.result.assignment && r.b in shownRun.result.assignment,
                    ).length
                  }
                  onRerun={() => run(shownRun)}
                  onUndo={() => undoAuto(shownRun)}
                  onClose={() => setAutoRun(null)}
                  // there is room for one panel: a picked table's comes first, the result waits
                  className={picked && panelAtEnd ? 'hidden' : undefined}
                />
              ) : null}
              {selectedTable ? (
                <TableInspector
                  key={selectedTable.id}
                  dock={dock}
                  table={selectedTable}
                  seated={taken.get(selectedTable.id) ?? 0}
                  people={unitsAt(plan, selectedTable.id).flatMap((uid) =>
                    byId.get(uid) ? [byId.get(uid)!] : [],
                  )}
                  error={tableError}
                  onPatch={(patch, leaving) => patchTable(selectedTable.id, patch, leaving)}
                  onDuplicate={() => {
                    const r = duplicateTable(plan, selectedTable.id);
                    if (!r) return void tablesFull();
                    update(() => r.plan);
                    select([r.id]);
                  }}
                  onRemove={() => removeSelected([selectedTable.id])}
                  onAddGuests={() => setDialog({ kind: 'add', tableId: selectedTable.id })}
                  onUnseat={(unitId) => edit((p) => unassign(p, [unitId]))}
                  onClose={() => select([])}
                />
              ) : selectedLandmark ? (
                <LandmarkInspector
                  key={selectedLandmark.id}
                  dock={dock}
                  landmark={selectedLandmark}
                  onPatch={(patch) =>
                    update(
                      (p) => updateLandmark(p, selectedLandmark.id, patch),
                      `landmark:${selectedLandmark.id}`,
                    )
                  }
                  onRemove={() => removeSelected([selectedLandmark.id])}
                  onClose={() => select([])}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>

      {drag ? (
        <div
          aria-hidden
          className={cn(
            'pointer-events-none fixed z-[90] rounded-full px-3 py-1.5 text-[13px] font-semibold shadow-lg',
            drag.over
              ? drag.over.ok
                ? 'bg-wa-strong text-white'
                : 'bg-danger-strong text-white'
              : 'bg-inverse text-white',
          )}
          // follows the pointer: physical screen coordinates
          style={{ left: 0, top: 0, transform: `translate(${drag.x + 14}px, ${drag.y + 14}px)` }}
        >
          {byId.get(drag.unitId)?.name} · {number(byId.get(drag.unitId)?.seats ?? 0)}
        </div>
      ) : null}

      {dialog?.kind === 'seat' && byId.get(dialog.unitId) ? (
        <SeatPicker
          unit={byId.get(dialog.unitId)!}
          tables={plan.tables}
          occupancy={taken}
          current={plan.assignments[dialog.unitId]?.tableId ?? null}
          onPick={(tableId) => seat(dialog.unitId, tableId) && setDialog(null)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'add' && tablesById.get(dialog.tableId) ? (
        <AddGuestsPicker
          table={tablesById.get(dialog.tableId)!}
          seated={taken.get(dialog.tableId) ?? 0}
          candidates={unseatedCandidates(dialog.tableId)}
          plan={plan}
          onAdd={(unitId) => seat(unitId, dialog.tableId)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'unit' && byId.get(dialog.unitId) ? (
        <UnitDialog
          unit={byId.get(dialog.unitId)!}
          plan={plan}
          units={listedUnits(plan, units, true)}
          onSettings={(patch) =>
            update((p) => setUnitSettings(p, dialog.unitId, patch), `unit:${dialog.unitId}`)
          }
          onAddRule={(rule) => update((p) => addRule(p, rule))}
          onRemoveRule={(ruleId) => update((p) => removeRule(p, ruleId))}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'rules' ? (
        <RulesDialog
          rules={plan.rules}
          units={units}
          onRemove={(ruleId) => update((p) => removeRule(p, ruleId))}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'plan' ? (
        <PlanDialog
          layout={plan.layout}
          planUrl={planUrl}
          venue={venue}
          usingVenue={usingVenue}
          busy={planBusy}
          error={planError}
          onFile={(file) => void onPlanFile(file)}
          onUseVenue={useVenuePlan}
          onRemove={() => {
            commitBackground(null, 'none', null);
            setDialog(null);
          }}
          onDrawLine={() => {
            setDialog(null);
            setSelection([]);
            setTab('map');
            setCalibrating(true);
          }}
          onWidth={(meters) => {
            rescaleTo(bg?.width ? meters / bg.width : null);
            setDialog(null);
          }}
          guests={planFor}
          onTemplate={(key) => {
            pickTemplate(key);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'line' ? (
        <LineLengthDialog
          onApply={(meters) => {
            const current = planScale(plan.layout);
            rescaleTo(current ? calibrate(dialog.a, dialog.b, meters, current) : null);
            setCalibrating(false);
            setDialog(null);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'auto' ? (
        <AutoDialog
          settings={plan.layout.settings}
          lockedTables={lockedCount}
          seated={movableSeated(plan, units).length}
          keep={keepSeated}
          running={running}
          progress={progress}
          error={autoError}
          onSettings={setSettings}
          onKeep={(keep) => {
            setKeepSeated(keep);
            setAutoError(null);
          }}
          onRun={() => run()}
          onCancel={() => {
            cancelRun.current?.();
            cancelRun.current = null;
            setRunning(false);
          }}
          onClose={() => setDialog(null)}
          words={
            wordsAi ? (
              <WordsPanel
                id={id}
                names={names}
                onApply={(answer) => {
                  const made = wordsChange(plan, answer, newId);
                  update(() => made.plan);
                  return made;
                }}
              />
            ) : undefined
          }
        />
      ) : null}
      {dialog?.kind === 'arrange' ? (
        <ArrangeDialog
          id={id}
          plan={plan}
          units={units}
          names={names}
          text={arrangeText}
          onText={setArrangeText}
          whenSaved={whenSaved}
          onApply={applyArranged}
          onAuto={openAuto}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'upgrade' ? (
        <AutoUpgrade
          planName={autoPlan}
          {...(dialog.tool === 'arrange' ? { title: s.actions.arrange, body: s.arrange.upgradeBody } : {})}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dayTools.dialogs}
    </div>
  );
}
