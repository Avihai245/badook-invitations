'use client';

import {
  ArrowUpRight,
  CalendarPlus,
  Check,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Crown,
  Eye,
  ExternalLink,
  LayoutGrid,
  ListChecks,
  LoaderCircle,
  PencilLine,
  Rocket,
  Sparkles,
  Trash2,
  Undo2,
  UserPen,
  UserPlus,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, cn } from '@/components/app';
import { hostApi } from '@/features/invitations/app/api';
import { readAnswers } from '@/features/invitations/app/onboarding/answers';
import { TemplatePoster } from '@/features/invitations/app/TemplatePoster';
import { saveEventTools } from '@/features/invitations/app/tools/ToolsPicker';
import type { EditAnswer } from '@/features/invitations/assist/edits';
import type { Locale } from '@/features/invitations/contracts/types';
import { validateDocument, type Issue } from '@/features/invitations/contracts/validate';
import { useEditPreview } from '@/features/invitations/editor/assist-rows';
import { issueText, sectionName } from '@/features/invitations/editor/fields/fields';
import { normalizeGuestPhone, phoneFills } from '@/features/invitations/lib/guest-import';
import { wasSent } from '@/features/invitations/lib/guest-status';
import { browserTimezone, DEFAULT_TIMEZONE } from '@/features/invitations/lib/timezones';
import type { GuestRecord } from '@/features/invitations/server/guests';
import { COUPLE_EVENTS } from '@/features/invitations/templates/seed-copy';
import { getTemplate } from '@/features/invitations/templates/registry';
import { applyArrange, type ArrangeAnswer } from '@/features/seating/arrange';
import { seatableUnits } from '@/features/seating/auto';
import { LIMITS, newId } from '@/features/seating/model';
import { takesAway, useArrangeSay } from '@/features/seating/ui/arrange-lines';
import type { SolverResult } from '@/features/seating/solver';
import { useUi } from '@/lib/i18n/client';
import {
  addGuests,
  changeSeating,
  comingCount,
  fetchDraft,
  fetchGuests,
  createEvent,
  publishNow,
  removeGuests,
  saveEdit,
  setAnswers,
  undoEdit,
  undoSeating,
  updateGuests,
  withArrange,
  withAutoSeat,
  withTables,
  type Each,
  type EditSaved,
  type Failed,
  type SeatingSaved,
} from '../client/actions';
import { useAgent, type EventData, type RunOutcome } from '../client/AgentProvider';
import { writes, type CardEntry } from '../client/store';
import { showPhones, showPhonesDeep } from '../model/paste';
import { screenHref, type AgentCard } from '../model/protocol';
import { groupMatcher, nameKey } from '../model/who';

/**
 * The agent's cards: each is an offer drawn in the screen's own words — what would change, exactly —
 * with one "approve". Nothing is written before it; after it, the card says what was made and (where
 * that is safe) takes it back. A card that only shows a list or leads to a screen has no buttons of
 * approval.
 */

type Kind<K extends AgentCard['kind']> = Extract<AgentCard, { kind: K }>;

const ROWS = 6;

// ─── the shell ────────────────────────────────────────────────────────────────────────────────────

function Shell({
  entry,
  icon,
  title,
  tone = 'default',
  approve,
  approveLabel,
  canApprove = true,
  workingLabel,
  doneLine,
  onUndo,
  extra,
  children,
}: {
  entry: CardEntry;
  icon: ReactNode;
  title: string;
  tone?: 'default' | 'danger';
  approve?: () => Promise<RunOutcome>;
  approveLabel?: string;
  canApprove?: boolean;
  workingLabel?: string;
  /** what the card says once made */
  doneLine?: ReactNode;
  onUndo?: () => Promise<RunOutcome>;
  /** beside the buttons (a link to look closer) */
  extra?: ReactNode;
  children?: ReactNode;
}) {
  const agent = useAgent();
  const { t } = useUi();
  const C = t.agent.card;
  const { phase } = entry;
  const closed = phase === 'declined' || phase === 'expired' || phase === 'undone';
  const locked = agent.busy || agent.working;
  return (
    <section
      data-testid={`agent-card-${entry.card.kind}`}
      data-phase={phase}
      aria-label={title}
      className={cn(
        'agent-card overflow-hidden rounded-card border bg-surface shadow-sm transition-colors',
        phase === 'done' ? 'border-success-line' : 'border-line',
      )}
    >
      <header className="flex items-center gap-2.5 border-b border-line/70 px-4 py-3">
        <span
          aria-hidden
          className={cn(
            'grid size-8 shrink-0 place-items-center rounded-full [&_svg]:size-4',
            phase === 'done'
              ? 'bg-success-bg text-success'
              : tone === 'danger'
                ? 'bg-danger-bg text-danger'
                : 'bg-brand-soft text-brand-strong',
          )}
        >
          {phase === 'done' ? <Check /> : icon}
        </span>
        <h3 className="min-w-0 flex-1 text-[14.5px] leading-snug font-bold">{title}</h3>
        {phase === 'ready' && approve ? (
          <span className="shrink-0 rounded-full bg-brand-soft px-2 py-0.5 text-[11.5px] font-semibold text-brand-strong">
            {C.proposal}
          </span>
        ) : phase === 'done' ? (
          <span className="shrink-0 rounded-full bg-success-bg px-2 py-0.5 text-[11.5px] font-semibold text-success">
            {C.done}
          </span>
        ) : null}
      </header>
      {!closed && phase !== 'failed' && children ? <div className="px-4 py-3">{children}</div> : null}
      <footer className="flex flex-col gap-2 px-4 pt-1 pb-3.5 empty:hidden">
        {entry.error && (phase === 'ready' || phase === 'done' || phase === 'failed') ? (
          <p role="alert" className="flex items-start gap-2 text-[13px] leading-snug text-danger">
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            <span>{entry.error}</span>
          </p>
        ) : null}
        {phase === 'ready' && approve ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={tone === 'danger' ? 'danger' : 'primary'}
              icon={tone === 'danger' ? <Trash2 /> : <CircleCheck />}
              className="pointer-coarse:min-h-11"
              disabled={!canApprove || locked}
              onClick={() => void agent.run(entry.id, approve)}
              data-testid="agent-approve"
            >
              {entry.error ? C.retry : (approveLabel ?? C.approve)}
            </Button>
            <Button
              variant="ghost"
              className="pointer-coarse:min-h-11"
              disabled={locked}
              onClick={() => agent.decline(entry.id)}
              data-testid="agent-decline"
            >
              {C.decline}
            </Button>
            {extra}
          </div>
        ) : phase === 'ready' && extra ? (
          <div className="flex flex-wrap items-center gap-2">{extra}</div>
        ) : null}
        {phase === 'working' ? (
          <p role="status" className="flex items-center gap-2 text-[13.5px] text-muted">
            <LoaderCircle aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
            {workingLabel ?? C.working}
          </p>
        ) : null}
        {phase === 'done' ? (
          <div className="flex flex-col gap-2">
            {doneLine ? <div className="text-[13.5px] leading-snug">{doneLine}</div> : null}
            <div className="flex flex-wrap items-center gap-2 empty:hidden">
              {onUndo ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="pointer-coarse:min-h-11"
                  icon={<Undo2 className="icon-dir" />}
                  disabled={locked}
                  onClick={() => void agent.undo(entry.id, onUndo)}
                  data-testid="agent-undo"
                >
                  {C.undo}
                </Button>
              ) : null}
              {extra}
            </div>
          </div>
        ) : null}
        {phase === 'declined' ? <p className="text-[13px] text-muted">{C.declined}</p> : null}
        {phase === 'expired' ? <p className="text-[13px] text-muted">{C.expired}</p> : null}
        {phase === 'undone' ? <p className="text-[13px] text-muted">{C.undone}</p> : null}
        {phase === 'failed' && extra ? (
          <div className="flex flex-wrap items-center gap-2">{extra}</div>
        ) : null}
      </footer>
    </section>
  );
}

/** The words for a failure every card can meet; null: the card has its own. */
function useCommonFailure() {
  const { t } = useUi();
  const C = t.agent.card;
  return (f: Failed): RunOutcome | null => {
    if (f.code === 'unauthorized') {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
      return { ok: false, error: C.failed };
    }
    if (f.code === 'network') return { ok: false, error: C.network, code: 'network' };
    if (f.code === 'changed_since') return { ok: false, error: C.changedSince, code: 'changed_since' };
    return null;
  };
}

/** A list that shows its first rows, and the rest on request. */
function Rows<T>({
  items,
  render,
  limit = ROWS,
}: {
  items: readonly T[];
  render(item: T, i: number): ReactNode;
  limit?: number;
}) {
  const { t, plural } = useUi();
  const C = t.agent.card;
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, limit);
  return (
    <>
      <ul className="flex flex-col divide-y divide-line/60">
        {shown.map((item, i) => (
          <li key={i} className="py-1.5 text-[13.5px] leading-snug">
            {render(item, i)}
          </li>
        ))}
      </ul>
      {items.length > limit ? (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          className="mt-1.5 min-h-9 rounded-btn px-1 text-[13px] font-semibold text-brand-strong hover:underline pointer-coarse:min-h-11"
        >
          {all ? C.showLess : `${plural(C.more, items.length - limit)} · ${C.showAll}`}
        </button>
      ) : null}
    </>
  );
}

const Note = ({ children, warn = false }: { children: ReactNode; warn?: boolean }) => (
  <p
    className={cn(
      'mt-2 rounded-btn px-2.5 py-1.5 text-[12.5px] leading-snug',
      warn ? 'bg-warning-bg text-warning' : 'bg-subtle text-muted',
    )}
  >
    {children}
  </p>
);

const LinkButton = ({
  href,
  children,
  external = false,
}: {
  href: string;
  children: ReactNode;
  external?: boolean;
}) => (
  <Button
    variant="secondary"
    size="sm"
    className="pointer-coarse:min-h-11"
    icon={external ? <ExternalLink className="icon-dir" /> : <ArrowUpRight className="icon-dir" />}
    asChild
  >
    {external ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <Link href={href}>{children}</Link>
    )}
  </Button>
);

// ─── a new event ──────────────────────────────────────────────────────────────────────────────────

function CreateCard({ entry, card }: { entry: CardEntry; card: Kind<'create'> }) {
  const agent = useAgent();
  const { t, fmt, date, locale: ui } = useUi();
  const A = t.agent;
  const common = useCommonFailure();
  const d = card.details;
  const [picked, setPicked] = useState(card.templates[0]?.id ?? '');
  const names = [d.primary, d.secondary].filter(Boolean).join(' · ');
  // the invitation is written in the language of the names
  const locale: Locale = /[֐-׿]/.test(names) || ui === 'he' ? 'he' : 'en';
  const choice = card.templates.find((c) => c.id === picked) ?? card.templates[0];

  const approve = async (): Promise<RunOutcome> => {
    const entryOf = choice ? getTemplate(choice.id) : undefined;
    if (!choice || !entryOf || !d.eventType || !d.primary || !d.date || !d.startTime)
      return { ok: false, error: A.create.invalid, final: true };
    const lang = entryOf.manifest.supportsLocales.includes(locale)
      ? locale
      : (entryOf.manifest.supportsLocales[0] ?? locale);
    const one = (v: string | null) => (v?.trim() ? { [lang]: v.trim() } : null);
    const res = await createEvent({
      templateId: choice.id,
      eventType: d.eventType,
      locales: [lang],
      defaultLocale: lang,
      hosts: {
        primary: one(d.primary) ?? {},
        secondary: COUPLE_EVENTS.includes(d.eventType) ? one(d.secondary) : null,
        parents: one(d.parents),
      },
      age: d.eventType === 'birthday' ? d.age : null,
      date: d.date,
      startTime: d.startTime,
      timezone: ui === 'he' ? DEFAULT_TIMEZONE : browserTimezone(),
      venue:
        d.venueName || d.venueAddress
          ? { name: one(d.venueName) ?? {}, address: one(d.venueAddress) ?? {} }
          : null,
    });
    if (!res.ok) {
      const known = common(res);
      if (known) return known;
      if (res.code === 'plan_limit' || res.code === 'languages')
        return { ok: false, error: A.create.limit, code: res.code, final: true };
      if (res.code === 'invalid') return { ok: false, error: A.create.invalid, code: 'invalid' };
      return { ok: false, error: A.card.failed, code: res.code };
    }
    // what the host said they need when they signed up, if they did
    const tools = readAnswers()?.tools;
    if (tools) await saveEventTools(res.result.id, tools);
    agent.created(res.result.id);
    return { ok: true, label: choice.name };
  };

  const rows: [string, string | null][] = [
    [A.create.labels.type, d.eventType ? t.eventTypes[d.eventType] : null],
    [A.create.labels.names, names || null],
    [A.create.labels.parents, d.parents],
    [A.create.labels.age, d.age ? String(d.age) : null],
    [
      A.create.labels.date,
      d.date ? date(d.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : null,
    ],
    [A.create.labels.time, d.startTime],
    [A.create.labels.venue, [d.venueName, d.venueAddress].filter(Boolean).join(', ') || null],
  ];
  const shortDate = d.date ? `${d.date.slice(8, 10)}.${d.date.slice(5, 7)}.${d.date.slice(0, 4)}` : null;

  return (
    <Shell
      entry={entry}
      icon={<CalendarPlus />}
      title={A.create.title}
      approve={approve}
      approveLabel={A.create.approve}
      canApprove={!!choice}
      workingLabel={A.create.working}
      doneLine={A.create.done}
      extra={
        entry.phase === 'ready' ? (
          <LinkButton href="/app/invitations/new">{A.create.allDesigns}</LinkButton>
        ) : entry.phase === 'failed' && (entry.code === 'plan_limit' || entry.code === 'languages') ? (
          // the plan ran out between the card and the click: show the way on, as the upgrade card does
          <LinkButton href="/app/billing">{A.publish.plans}</LinkButton>
        ) : null
      }
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13.5px]">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="min-w-0 font-semibold">
                <bdi>{value}</bdi>
              </dd>
            </div>
          ) : null,
        )}
      </dl>
      {card.templates.length ? (
        <fieldset className="mt-3" disabled={entry.phase !== 'ready'}>
          <legend className="mb-2 text-[13px] font-bold">{A.create.pick}</legend>
          <div className="grid grid-cols-3 gap-2.5">
            {card.templates.map((c) => {
              const tpl = getTemplate(c.id);
              const on = c.id === (choice?.id ?? '');
              return (
                <label
                  key={c.id}
                  data-testid="agent-design"
                  className={cn(
                    'relative flex cursor-pointer flex-col gap-1.5 rounded-[14px] border-2 p-1 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus',
                    on ? 'border-brand bg-brand-soft/60' : 'border-transparent hover:bg-subtle',
                  )}
                >
                  <input
                    type="radio"
                    name={`design-${entry.id}`}
                    className="sr-only"
                    checked={on}
                    onChange={() => setPicked(c.id)}
                  />
                  {tpl ? (
                    <TemplatePoster
                      template={tpl.manifest}
                      locale={locale}
                      text={{
                        eyebrow: (d.eventType && tpl.defaults.defaults[d.eventType]?.eyebrow[locale]) || null,
                        primary: d.primary ?? '',
                        secondary: d.secondary,
                        date: shortDate,
                      }}
                      className="w-full rounded-[10px]"
                    />
                  ) : (
                    <span className="aspect-[9/16] w-full rounded-[10px] bg-subtle" />
                  )}
                  <span className="flex min-w-0 items-center gap-1 px-0.5 text-[12px] leading-tight font-semibold">
                    <bdi className="min-w-0 truncate">{c.name}</bdi>
                    {c.premium ? (
                      <Crown aria-label={A.create.premium} className="size-3 shrink-0 text-brand" />
                    ) : null}
                  </span>
                  {on ? (
                    <span className="absolute end-2 top-2 grid size-5 place-items-center rounded-full bg-brand text-white shadow-sm">
                      <Check aria-hidden className="size-3" />
                      <span className="sr-only">{A.create.picked}</span>
                    </span>
                  ) : null}
                </label>
              );
            })}
          </div>
          {choice?.premium ? <Note>{A.create.premiumNote}</Note> : null}
        </fieldset>
      ) : null}
      <p className="mt-2 text-[12.5px] text-muted">{fmt(A.create.note)}</p>
    </Shell>
  );
}

// ─── the invitation ───────────────────────────────────────────────────────────────────────────────

type Asked<T> = { status: 'asking' } | { status: 'ready'; answer: T } | { status: 'error'; message: string };

function EditCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'edit'>; ev: EventData }) {
  const agent = useAgent();
  const { t, plural, locale: ui } = useUi();
  const A = t.agent;
  const E = t.editor.assist;
  const common = useCommonFailure();
  const [asked, setAsked] = useState<Asked<{ answer: EditAnswer; locale: Locale }>>({ status: 'asking' });
  const [again, setAgain] = useState(0);
  const saved = useRef<EditSaved | null>(null);
  const live = entry.phase === 'ready';
  const locale = ev.doc.defaultLocale;

  // what the words mean, asked once when the card arrives (the editor's own "write what to change")
  const started = useRef(-1);
  useEffect(() => {
    if (!live || started.current === again) return;
    started.current = again;
    const control = new AbortController();
    setAsked({ status: 'asking' });
    void hostApi<{ answer?: EditAnswer; locale?: Locale; code?: string }>(
      `/api/invitations/${ev.id}/assist`,
      {
        method: 'POST',
        body: { text: card.instruction, locale, ui },
        signal: control.signal,
      },
    )
      .then((res) => {
        if (res.ok && res.body?.answer) {
          setAsked({
            status: 'ready',
            // (a phone the host wrote went as a placeholder; here, on the device, it is put back)
            answer: {
              answer: showPhonesDeep(res.body.answer, agent.phones),
              locale: res.body.locale ?? locale,
            },
          });
          return;
        }
        const code = res.body?.code;
        setAsked({
          status: 'error',
          message:
            res.status === 0
              ? A.card.network
              : code === 'not_understood' || code === 'refused'
                ? E.errors.not_understood
                : code === 'rate_limited'
                  ? E.errors.rate_limited
                  : code === 'ai_unavailable'
                    ? E.errors.unavailable
                    : code === 'ai_slow' || res.status === 504
                      ? E.errors.slow
                      : code === 'too_large'
                        ? A.edit.too_large
                        : E.errors.failed,
        });
      })
      .catch(() => {
        // the card went before the answer came
      });
    // (not aborted on re-render: one request per card; the card going away drops its answer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again, live]);

  const answer = asked.status === 'ready' ? asked.answer : null;
  const { preview, will, wont, unclear, places, row, unclearRow } = useEditPreview(
    live ? ev.doc : null,
    ev.edit,
    answer,
    { waiting: true },
  );
  const proposed = live && preview?.done ? preview.doc : null;
  useEffect(() => {
    agent.propose(entry.id, proposed, preview?.focus ?? null);
    return () => agent.propose(entry.id, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposed, entry.id]);

  const approve = async (): Promise<RunOutcome> => {
    if (!answer || !preview?.done || !ev.edit) return { ok: false, error: A.card.failed };
    const where = places().join(', ');
    const res = await saveEdit(ev.id, ev.edit, answer.answer, answer.locale, preview.done);
    if (!res.ok) {
      const known = common(res);
      if (known) return known;
      if (res.code === 'changed') return { ok: false, error: A.edit.changed, code: 'changed', final: true };
      if (res.code === 'conflict') return { ok: false, error: A.edit.conflict, code: 'conflict' };
      if (res.code === 'feature_off' || res.code === 'languages')
        return { ok: false, error: A.edit.feature_off, code: res.code, final: true };
      return { ok: false, error: A.card.failed, code: res.code };
    }
    saved.current = res.result;
    ev.setDraft(res.result.draft, res.result.updatedAt);
    return { ok: true, result: { n: res.result.done, where }, count: res.result.done };
  };
  const undo = async (): Promise<RunOutcome> => {
    if (!saved.current) return { ok: false, error: A.card.changedSince };
    const res = await undoEdit(ev.id, saved.current);
    if (!res.ok) return common(res) ?? { ok: false, error: A.card.failed };
    ev.setDraft(res.result.draft, res.result.updatedAt);
    return { ok: true };
  };

  const n = Number(entry.result?.n ?? 0);
  return (
    <Shell
      entry={entry}
      icon={<PencilLine />}
      title={A.edit.title}
      approve={asked.status === 'ready' && will.length ? approve : undefined}
      approveLabel={plural(E.apply, will.length)}
      doneLine={
        <>
          {plural(A.edit.done, n)}
          {entry.result?.where ? <span className="text-muted"> {entry.result.where}.</span> : null}
          {ev.status === 'published' ? <span className="block text-muted">{A.edit.liveNote}</span> : null}
        </>
      }
      onUndo={saved.current ? undo : undefined}
      extra={
        live && asked.status === 'ready' && will.length ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<Eye />}
            className="pointer-coarse:min-h-11 lg:hidden"
            onClick={() => agent.showCanvas('invitation')}
          >
            {A.edit.preview}
          </Button>
        ) : live && asked.status !== 'asking' ? (
          <>
            {asked.status === 'error' ? (
              <Button
                variant="secondary"
                size="sm"
                className="pointer-coarse:min-h-11"
                onClick={() => setAgain((v) => v + 1)}
              >
                {A.card.retry}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={() => agent.decline(entry.id)}
            >
              {t.common.close}
            </Button>
          </>
        ) : null
      }
    >
      <p className="rounded-btn bg-subtle px-3 py-2 text-[13px] text-muted">
        <span className="sr-only">{A.edit.asked} </span>
        <bdi>{showPhones(card.instruction, agent.phones)}</bdi>
      </p>
      {!live ? null : asked.status === 'asking' ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[13.5px] text-muted">
          <LoaderCircle aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
          {A.card.preparing}
        </p>
      ) : asked.status === 'error' ? (
        <p role="alert" className="mt-3 text-[13.5px] text-danger">
          {asked.message}
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3" data-testid="agent-edit-preview">
          {answer?.answer.reply ? <p className="text-[13.5px]">{answer.answer.reply}</p> : null}
          {will.length ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] font-bold">{E.willTitle}</p>
              <ul className="flex flex-col gap-1">{will.map((r, i) => row(r, i))}</ul>
            </div>
          ) : (
            <p className="text-[13.5px] font-semibold">{E.nothing}</p>
          )}
          {wont.length || unclear.length ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] font-bold">{E.wontTitle}</p>
              <ul className="flex flex-col gap-1">
                {wont.map((r, i) => row(r, i))}
                {unclear.map((words, i) => unclearRow(words, `u${i}`))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Shell>
  );
}

function PublishCard({ entry, ev }: { entry: CardEntry; ev: EventData }) {
  const { t, date, locale: ui } = useUi();
  const A = t.agent;
  const P = A.publish;
  const e = t.editor;
  const common = useCommonFailure();
  const live = entry.phase === 'ready';
  // a card that is done says what it did then: the event's state since (a later edit, another publish)
  // is not this card's to show
  const done = entry.phase === 'done';
  const update = done ? entry.result?.update === 1 : ev.status === 'published';
  const upToDate = !done && update && !ev.unpublished;
  const { errors, warnings } = useMemo(
    () =>
      live && ev.edit
        ? validateDocument(ev.doc, ev.edit.template, { mode: 'publish' })
        : { errors: [] as Issue[], warnings: [] as Issue[] },
    [live, ev.doc, ev.edit],
  );
  const say = (issue: Issue) => {
    const s = issue.sectionId ? ev.doc.sections.find((x) => x.id === issue.sectionId) : undefined;
    return issueText(
      issue,
      e,
      issue.code === 'empty_section' && s ? sectionName(s, e, ui) : undefined,
      (iso) => date(iso),
      ev.doc.eventType,
    );
  };
  const approve = async (): Promise<RunOutcome> => {
    // what is published is the draft as it is stored: when it is not the one this card checked (it was
    // changed in the editor meanwhile), the card reads it again first
    const now = await fetchDraft(ev.id);
    // unread: nothing says the draft is still the one this card checked, so nothing is published
    if (!now.ok) return common(now) ?? { ok: false, error: A.card.failed, code: now.code };
    if (Date.parse(now.result.updatedAt) !== Date.parse(ev.updatedAt)) {
      ev.setDraft(now.result.draft, now.result.updatedAt);
      return { ok: false, error: P.changed, code: 'changed' };
    }
    const res = await publishNow(ev.id);
    if (!res.ok) {
      const known = common(res);
      if (known) return known;
      const text = (P.errors as Record<string, string | undefined>)[res.code];
      return {
        ok: false,
        error: text ?? A.card.failed,
        code: res.code,
        final: !!text && res.code !== 'invalid',
      };
    }
    ev.published(res.result.slug);
    return { ok: true, result: { slug: res.result.slug, update: update ? 1 : 0 } };
  };
  const slug = String(entry.result?.slug ?? ev.slug);
  const paid = ['premium_template', 'premium_scene', 'branding', 'languages'].includes(entry.code ?? '');
  return (
    <Shell
      entry={entry}
      icon={<Rocket />}
      title={update ? P.titleUpdate : P.title}
      approve={!upToDate && !errors.length ? approve : undefined}
      approveLabel={P.approve}
      workingLabel={P.working}
      doneLine={P.done}
      extra={
        entry.phase === 'done' ? (
          <>
            <LinkButton href={`${ev.publicBaseUrl}/i/${slug}`} external>
              {P.open}
            </LinkButton>
            <LinkButton href={`/app/invitations/${ev.id}/share`}>{P.share}</LinkButton>
          </>
        ) : live && errors.length ? (
          <LinkButton href={`/app/invitations/${ev.id}/edit?publish=1`}>{P.fix}</LinkButton>
        ) : paid ? (
          <LinkButton href="/app/billing">{P.plans}</LinkButton>
        ) : null
      }
    >
      {done ? null : upToDate ? (
        <p className="text-[13.5px]">{P.upToDate}</p>
      ) : errors.length ? (
        <>
          <p className="text-[13px] font-bold">{P.blockers}</p>
          <ul className="mt-1.5 flex flex-col gap-1" data-testid="agent-publish-blockers">
            {errors.slice(0, 8).map((issue, i) => (
              <li
                key={i}
                className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
              >
                <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                <span>{say(issue)}</span>
              </li>
            ))}
          </ul>
          {live ? <p className="mt-2 text-[12.5px] text-pretty text-muted">{P.fixHere}</p> : null}
        </>
      ) : (
        <>
          <p className="text-[13.5px]">{update ? P.bodyUpdate : P.body}</p>
          {warnings.length ? (
            <>
              <p className="mt-2 text-[13px] font-bold">{P.warnings}</p>
              <ul className="mt-1 flex flex-col gap-1">
                {warnings.slice(0, 4).map((issue, i) => (
                  <li key={i} className="text-[13px] text-muted">
                    {say(issue)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      )}
    </Shell>
  );
}

// ─── the guests ───────────────────────────────────────────────────────────────────────────────────

const Phone = ({ value }: { value: string }) =>
  value ? (
    <bdi dir="ltr" className="text-muted tabular-nums">
      {value}
    </bdi>
  ) : null;

/** A row of an "add guests" card, read against the list as it is: what approving it would do. */
type AddMark = 'bad_phone' | 'taken' | 'exists' | 'twice' | null;

/** The card's rows against a guest list: who would be added, updated, or left out — and why. */
function readAddRows(
  cardRows: Kind<'add_guests'>['rows'],
  list: readonly GuestRecord[],
  phones: Parameters<typeof showPhones>[1],
) {
  const byPhone = new Map(list.filter((g) => g.phone).map((g) => [g.phone!, g]));
  const byName = new Map(list.map((g) => [nameKey(g.name), g]));
  const seen = new Set<string>();
  const seenPhone = new Set<string>();
  const typedOf = cardRows.map((r) => {
    const typed = showPhones(r.phone, phones);
    return { typed, e164: typed ? normalizeGuestPhone(typed) : null };
  });
  // a guest on the list by name only, whose row brings a phone: the import gives them the phone
  const fills = phoneFills(
    cardRows.map((r, i) => ({ name: r.name, phone: typedOf[i]!.e164 })),
    list,
  );
  return cardRows.map((r, i) => {
    const { typed, e164 } = typedOf[i]!;
    const owner = e164 ? byPhone.get(e164) : undefined;
    const key = nameKey(r.name);
    // the import updates whoever has this phone — under another name that would rename a guest; and a
    // number written for two rows of one message would make the second row overwrite the first
    const mark: AddMark =
      owner && nameKey(owner.name) !== key
        ? 'taken'
        : e164 && seenPhone.has(e164)
          ? 'twice'
          : owner || fills.has(i) || (!e164 && (byName.has(key) || seen.has(key)))
            ? 'exists'
            : typed && !e164
              ? 'bad_phone'
              : null;
    seen.add(key);
    if (e164) seenPhone.add(e164);
    return { ...r, phone: e164 ? typed : '', typed, mark, owner: owner?.name ?? '' };
  });
}
type AddRow = ReturnType<typeof readAddRows>[number];
/** left out: a phone that is another guest's or another row's, and a name already on the list that brings no phone */
const leftOut = (r: AddRow) => r.mark === 'taken' || r.mark === 'twice' || (r.mark === 'exists' && !r.phone);
const sentOf = (rows: readonly AddRow[]) => rows.filter((r) => !leftOut(r));
const sameRows = (a: readonly AddRow[], b: readonly AddRow[]) =>
  a.length === b.length && a.every((r, i) => r.mark === b[i]!.mark && r.owner === b[i]!.owner);

function AddGuestsCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'add_guests'>; ev: EventData }) {
  const agent = useAgent();
  const { t, fmt, plural, number } = useUi();
  const G = t.agent.guests;
  const common = useCommonFailure();
  const live = entry.phase === 'ready';
  // the rows are read against the list: until it is here nothing can be told apart, so nothing is approved
  const loaded = Array.isArray(ev.guests);
  const rows = useMemo(
    () => readAddRows(card.rows, Array.isArray(ev.guests) ? ev.guests : [], agent.phones),
    [card.rows, agent.phones, ev.guests],
  );
  const sending = useMemo(() => sentOf(rows), [rows]);
  const approve = async (): Promise<RunOutcome> => {
    // the list as it is this moment (another tab, a guest who just answered): what the host saw on the
    // card is what gets sent, or the card shows the new picture and waits for another approval
    const fresh = await fetchGuests(ev.id);
    if (!fresh.ok) return common(fresh) ?? { ok: false, error: G.add.unloaded, code: fresh.code };
    if (!sameRows(readAddRows(card.rows, fresh.result, agent.phones), rows)) {
      await ev.reloadGuests();
      return { ok: false, error: G.add.changed, code: 'changed' };
    }
    if (!sending.length) return { ok: false, error: G.add.nothing, code: 'empty', final: true };
    const res = await addGuests(ev.id, sending);
    if (!res.ok) {
      const known = common(res);
      if (known) return known;
      if (res.code === 'guest_limit') {
        // how many the plan still takes: the list is not always full, the pasted list can be too long
        const max = Number(res.extra?.max ?? 0);
        const room = max - fresh.result.length;
        return {
          ok: false,
          error:
            room > 0
              ? plural(G.add.room, room, { n: number(room), max: number(max) })
              : fmt(G.add.limit, { max: number(max) }),
          code: res.code,
          final: true,
        };
      }
      if (res.code === 'bad_phone')
        return {
          ok: false,
          error: fmt(G.add.bad_phone, { name: sending[Number(res.extra?.index ?? 0)]?.name ?? '' }),
          code: res.code,
          final: true,
        };
      return { ok: false, error: t.agent.card.failed, code: res.code };
    }
    void ev.reloadGuests();
    void ev.reloadSeating();
    return { ok: true, result: res.result, count: res.result.added + res.result.updated };
  };
  const left = rows.length - sending.length;
  // the title is what approving does (or did): rows already on the list that bring a phone are updated,
  // not added — and where every row is left out, nothing is
  const reading = live || entry.phase === 'working';
  const done = entry.phase === 'done';
  const updates = reading
    ? sending.filter((r) => r.mark === 'exists').length
    : done
      ? Number(entry.result?.updated ?? 0)
      : 0;
  const adds = reading ? sending.length - updates : done ? Number(entry.result?.added ?? 0) : rows.length;
  const title =
    reading && loaded && !sending.length
      ? G.add.none
      : !adds && updates
        ? plural(G.update.title, updates)
        : updates
          ? `${plural(G.add.title, adds)} ${plural(G.add.also, updates)}`
          : plural(G.add.title, adds || rows.length);
  return (
    <Shell
      entry={entry}
      icon={<UserPlus />}
      title={title}
      approve={approve}
      approveLabel={!adds && updates ? G.update.approve : G.add.approve}
      canApprove={loaded && sending.length > 0}
      doneLine={fmt(G.add.done, {
        added: Number(entry.result?.added ?? 0),
        updated: Number(entry.result?.updated ?? 0),
        total: Number(entry.result?.total ?? 0),
      })}
      extra={
        entry.phase === 'done' ? (
          <Button
            variant="ghost"
            size="sm"
            className="pointer-coarse:min-h-11"
            icon={<Users />}
            onClick={() => agent.showCanvas('guests')}
          >
            {t.agent.canvas.openGuests}
          </Button>
        ) : entry.phase === 'failed' && entry.code === 'guest_limit' ? (
          <LinkButton href="/app/billing">{t.agent.publish.plans}</LinkButton>
        ) : null
      }
    >
      <Rows
        items={rows}
        render={(r) => (
          <span className="flex flex-col gap-0.5">
            <span
              className={cn(
                'flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5',
                live && loaded && leftOut(r) && 'opacity-60',
              )}
            >
              <bdi className="font-semibold">{r.name}</bdi>
              <Phone value={r.typed} />
              {r.partySize ? <span className="text-muted">{plural(G.show.people, r.partySize)}</span> : null}
              {r.group ? (
                <span className="rounded-full bg-subtle px-2 py-px text-[12px] text-muted">
                  <bdi>{r.group}</bdi>
                </span>
              ) : null}
            </span>
            {live && loaded && r.mark ? (
              <span
                data-testid="agent-add-mark"
                data-mark={r.mark}
                className="text-[12.5px] text-warn-strong"
              >
                {r.mark === 'taken'
                  ? fmt(G.add.marks.taken, { name: r.owner })
                  : r.mark === 'twice'
                    ? G.add.marks.twice
                    : r.mark === 'bad_phone'
                      ? G.add.marks.bad_phone
                      : r.phone
                        ? G.add.marks.update
                        : G.add.marks.exists}
              </span>
            ) : null}
          </span>
        )}
      />
      {entry.skipped ? <Note warn>{plural(G.add.skipped, entry.skipped)}</Note> : null}
      {live && loaded && left ? <Note warn>{plural(G.add.left, left)}</Note> : null}
      {live && !loaded ? (
        <Note warn={ev.guests === 'failed'}>{ev.guests === 'failed' ? G.add.unloaded : G.add.loading}</Note>
      ) : live ? (
        <Note>{G.add.note}</Note>
      ) : null}
    </Shell>
  );
}

/** A card of many guests, each made on its own: how many were, and who was not and why. */
function eachOutcome(
  list: Each[],
  reasons: Record<string, string | undefined>,
  fallback: string,
  nothing: string,
): RunOutcome {
  const done = list.filter((x) => !x.code).length;
  const fails = list
    .filter((x) => x.code)
    .map((x) => `${x.name}: ${reasons[x.code!] ?? fallback}`)
    .join(' · ');
  if (!done) return { ok: false, error: fails || nothing, code: list[0]?.code ?? 'failed', final: true };
  return { ok: true, result: { n: done, failed: list.length - done, fails }, count: done };
}

function EachDone({ entry, done, partial }: { entry: CardEntry; done: string; partial: string }) {
  const { fmt } = useUi();
  const failed = Number(entry.result?.failed ?? 0);
  return failed ? (
    <>
      {fmt(partial, { done: Number(entry.result?.n ?? 0), failed })}
      <span className="block text-[12.5px] text-muted">{entry.result?.fails}</span>
    </>
  ) : (
    <>{done}</>
  );
}

function UpdateGuestsCard({
  entry,
  card,
  ev,
}: {
  entry: CardEntry;
  card: Kind<'update_guests'>;
  ev: EventData;
}) {
  const agent = useAgent();
  const { t, fmt, plural } = useUi();
  const G = t.agent.guests;
  const common = useCommonFailure();
  const changes = useMemo(
    () =>
      card.changes.map((c) => ({
        ...c,
        set: { ...c.set, ...(c.set.phone !== undefined && { phone: showPhones(c.set.phone, agent.phones) }) },
      })),
    [card.changes, agent.phones],
  );
  const approve = async (): Promise<RunOutcome> => {
    const res = await updateGuests(ev.id, changes);
    if (!res.ok) return common(res) ?? { ok: false, error: t.agent.card.failed, code: res.code };
    void ev.reloadGuests();
    void ev.reloadSeating();
    return eachOutcome(res.result, G.update.reasons, G.update.reasons.failed, t.agent.card.failed);
  };
  return (
    <Shell
      entry={entry}
      icon={<UserPen />}
      title={plural(G.update.title, changes.length)}
      approve={approve}
      approveLabel={G.update.approve}
      doneLine={
        <EachDone
          entry={entry}
          done={plural(G.update.done, Number(entry.result?.n ?? 0))}
          partial={G.update.partial}
        />
      }
    >
      <Rows
        items={changes}
        render={(c) => (
          <span className="flex flex-col">
            <bdi className="font-semibold">{c.name}</bdi>
            <span className="text-muted">
              {[
                c.set.name !== undefined && fmt(G.update.set.name, { value: c.set.name }),
                c.set.phone !== undefined && fmt(G.update.set.phone, { value: `⁦${c.set.phone}⁩` }),
                c.set.partySize !== undefined && fmt(G.update.set.partySize, { value: c.set.partySize }),
                c.set.group !== undefined && fmt(G.update.set.group, { value: c.set.group || G.noGroup }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </span>
        )}
      />
    </Shell>
  );
}

const guestList = (ev: EventData): GuestRecord[] => (Array.isArray(ev.guests) ? ev.guests : []);

function RemoveGuestsCard({
  entry,
  card,
  ev,
}: {
  entry: CardEntry;
  card: Kind<'remove_guests'>;
  ev: EventData;
}) {
  const { t, plural } = useUi();
  const G = t.agent.guests;
  const common = useCommonFailure();
  const ids = useMemo(() => new Set(card.guests.map((g) => g.id)), [card.guests]);
  const answered = guestList(ev).filter((g) => ids.has(g.id) && g.response).length;
  const approve = async (): Promise<RunOutcome> => {
    const res = await removeGuests(ev.id, [...ids]);
    if (!res.ok) return common(res) ?? { ok: false, error: t.agent.card.failed, code: res.code };
    void ev.reloadGuests();
    void ev.reloadSeating();
    return { ok: true, result: { n: res.result.deleted }, count: res.result.deleted };
  };
  return (
    <Shell
      entry={entry}
      tone="danger"
      icon={<Trash2 />}
      title={plural(G.remove.title, card.guests.length)}
      approve={approve}
      approveLabel={
        card.guests.length > 1 ? plural(G.remove.approveMany, card.guests.length) : G.remove.approve
      }
      doneLine={plural(G.remove.done, Number(entry.result?.n ?? 0))}
    >
      <Rows items={card.guests} render={(g) => <bdi className="font-semibold">{g.name}</bdi>} />
      <Note warn>
        {G.remove.warn}
        {answered && entry.phase === 'ready' ? ` ${plural(G.remove.answered, answered)}` : ''}
      </Note>
    </Shell>
  );
}

function SetAnswersCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'set_answers'>; ev: EventData }) {
  const { t, fmt, plural } = useUi();
  const G = t.agent.guests;
  const common = useCommonFailure();
  const byId = useMemo(() => new Map(guestList(ev).map((g) => [g.id, g])), [ev]);
  const approve = async (): Promise<RunOutcome> => {
    const res = await setAnswers(ev.id, card.answers);
    if (!res.ok) return common(res) ?? { ok: false, error: t.agent.card.failed, code: res.code };
    void ev.reloadGuests();
    void ev.reloadSeating();
    return eachOutcome(res.result, G.answers.reasons, G.answers.reasons.failed, t.agent.card.failed);
  };
  return (
    <Shell
      entry={entry}
      icon={<ListChecks />}
      title={plural(G.answers.title, card.answers.length)}
      approve={approve}
      approveLabel={G.answers.approve}
      doneLine={
        <EachDone
          entry={entry}
          done={plural(G.answers.done, Number(entry.result?.n ?? 0))}
          partial={G.update.partial}
        />
      }
    >
      <Rows
        items={card.answers}
        render={(a) => (
          <span className="flex items-baseline justify-between gap-3">
            <bdi className="min-w-0 font-semibold">{a.name}</bdi>
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-px text-[12.5px] font-semibold',
                // an offer is not an answer yet: the colours of a saved answer come with the saving
                entry.phase !== 'done'
                  ? 'border border-line bg-surface text-ink'
                  : a.attending === true
                    ? 'bg-success-bg text-success'
                    : a.attending === false
                      ? 'bg-danger-bg text-danger'
                      : 'bg-subtle text-muted',
              )}
            >
              {a.attending === true
                ? fmt(G.answers.coming, { n: comingCount(a.count, byId.get(a.id)) })
                : a.attending === false
                  ? G.answers.declined
                  : G.answers.none}
            </span>
          </span>
        )}
      />
    </Shell>
  );
}

function ShowGuestsCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'show_guests'>; ev: EventData }) {
  const agent = useAgent();
  const { t, fmt, plural } = useUi();
  const G = t.agent.guests;
  const S = G.show;
  const loading = ev.guests === null;
  const list = useMemo(() => {
    const ids = card.ids ? new Set(card.ids) : null;
    const all = guestList(ev);
    // the group as a change would read it (a group called exactly that, else the ones holding its words)
    const inGroup = card.group?.trim() ? groupMatcher(all, card.group) : null;
    return all.filter((g) => {
      if (ids && !ids.has(g.id)) return false;
      if (inGroup && !inGroup(g)) return false;
      switch (card.status) {
        case 'coming':
          return g.response?.attending === true;
        case 'declined':
          return g.response?.attending === false;
        case 'no_answer':
          return !g.response;
        case 'not_sent':
          return !wasSent(g);
        default:
          return true;
      }
    });
  }, [card, ev]);
  const people = list.reduce(
    (n, g) => n + (g.response?.attending ? g.response.adults + g.response.children : (g.partySize ?? 1)),
    0,
  );
  const title = card.group
    ? fmt(S.inGroup, { title: S.titles[card.status], group: card.group })
    : S.titles[card.status];
  return (
    <Shell
      entry={entry}
      icon={<Users />}
      title={title}
      extra={
        <Button
          variant="ghost"
          size="sm"
          className="pointer-coarse:min-h-11"
          icon={<Users />}
          onClick={() => agent.showCanvas('guests')}
        >
          {S.open}
        </Button>
      }
    >
      {loading ? (
        <p role="status" className="flex items-center gap-2 text-[13.5px] text-muted">
          <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
          {t.agent.canvas.loading}
        </p>
      ) : list.length ? (
        <>
          <p className="mb-1 text-[13px] text-muted" data-testid="agent-guests-count">
            {plural(S.count, list.length)} · {plural(S.people, people)}
          </p>
          <Rows
            items={list}
            limit={8}
            render={(g) => (
              <span className="flex items-baseline justify-between gap-3">
                <bdi className="min-w-0 font-semibold">{g.name}</bdi>
                <span className="shrink-0 text-[12.5px] text-muted">
                  {g.response
                    ? g.response.attending
                      ? fmt(G.answers.coming, { n: g.response.adults + g.response.children })
                      : G.answers.declined
                    : g.group
                      ? g.group
                      : plural(S.people, g.partySize ?? 1)}
                </span>
              </span>
            )}
          />
        </>
      ) : (
        <p className="text-[13.5px]">{S.empty}</p>
      )}
    </Shell>
  );
}

// ─── the seating ──────────────────────────────────────────────────────────────────────────────────

/** The words for what the seating's endpoints refuse. */
function useSeatingFailure(ev: EventData) {
  const { t, fmt } = useUi();
  const T = t.agent.tables;
  const common = useCommonFailure();
  return (f: Failed): RunOutcome => {
    const known = common(f);
    if (known) return known;
    switch (f.code) {
      case 'frozen': {
        const names = (f.extra?.names as string[] | undefined) ?? [];
        return {
          ok: false,
          error: `${T.frozen.title}. ${T.frozen.body} ${names.slice(0, 8).join(', ')}`,
          code: 'frozen',
          final: true,
        };
      }
      case 'feature_off':
        return { ok: false, error: T.off, code: f.code, final: true };
      case 'over_capacity':
        return {
          ok: false,
          error: fmt(T.over, { table: Number(f.extra?.table ?? 0) }),
          code: f.code,
          final: true,
        };
      case 'table_limit':
        return { ok: false, error: fmt(T.add.limit, { max: LIMITS.tables }), code: f.code, final: true };
      case 'changed':
        return { ok: false, error: t.agent.card.expired, code: f.code, final: true };
      case 'no_tables':
        return { ok: false, error: T.auto.noTables, code: f.code, final: true };
      case 'no_units':
        return { ok: false, error: T.auto.noUnits, code: f.code, final: true };
      case 'conflict':
        return { ok: false, error: T.conflict, code: f.code };
      default:
        void ev;
        return { ok: false, error: t.agent.card.failed, code: f.code };
    }
  };
}

function SeatingExtra({ entry, ev }: { entry: CardEntry; ev: EventData }) {
  const agent = useAgent();
  const { t } = useUi();
  const T = t.agent.tables;
  if (entry.code === 'frozen' && entry.phase === 'failed')
    return <LinkButton href={`/app/invitations/${ev.id}/seating`}>{T.frozen.go}</LinkButton>;
  if (entry.phase === 'done')
    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          className="pointer-coarse:min-h-11"
          icon={<LayoutGrid />}
          onClick={() => agent.showCanvas('tables')}
        >
          {t.agent.canvas.tabs.tables}
        </Button>
        <LinkButton href={`/app/invitations/${ev.id}/seating`}>{T.open}</LinkButton>
      </>
    );
  return null;
}

function useSeatingUndo(ev: EventData) {
  const { t } = useUi();
  const common = useCommonFailure();
  const saved = useRef<SeatingSaved | null>(null);
  const undo = async (): Promise<RunOutcome> => {
    if (!saved.current) return { ok: false, error: t.agent.card.changedSince };
    const res = await undoSeating(ev.id, saved.current);
    if (!res.ok) return common(res) ?? { ok: false, error: t.agent.card.failed };
    void ev.reloadSeating();
    return { ok: true };
  };
  return { saved, undo };
}

function AddTablesCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'add_tables'>; ev: EventData }) {
  const { t, plural } = useUi();
  const T = t.agent.tables;
  const fail = useSeatingFailure(ev);
  const { saved, undo } = useSeatingUndo(ev);
  const approve = async (): Promise<RunOutcome> => {
    const res = await changeSeating(ev.id, (plan) => withTables(plan, card.count, card.seats));
    if (!res.ok) return fail(res);
    saved.current = res.result;
    void ev.reloadSeating();
    return { ok: true, result: { n: card.count, total: res.result.plan.tables.length }, count: card.count };
  };
  return (
    <Shell
      entry={entry}
      icon={<LayoutGrid />}
      title={plural(T.add.title, card.count)}
      approve={approve}
      approveLabel={T.add.approve}
      doneLine={plural(T.add.done, card.count, { total: Number(entry.result?.total ?? 0) })}
      onUndo={saved.current ? undo : undefined}
      extra={<SeatingExtra entry={entry} ev={ev} />}
    >
      <p className="text-[13.5px]">{plural(T.add.body, card.count, { seats: card.seats })}</p>
    </Shell>
  );
}

function ArrangeCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'arrange'>; ev: EventData }) {
  const agent = useAgent();
  const { t, plural, locale } = useUi();
  const A = t.agent;
  const S = t.seating.arrange;
  const fail = useSeatingFailure(ev);
  const { saved, undo } = useSeatingUndo(ev);
  const [asked, setAsked] = useState<Asked<ArrangeAnswer>>({ status: 'asking' });
  const [again, setAgain] = useState(0);
  const live = entry.phase === 'ready';
  const started = useRef(-1);
  useEffect(() => {
    if (!live || started.current === again) return;
    started.current = again;
    setAsked({ status: 'asking' });
    void hostApi<{ answer?: ArrangeAnswer; code?: string }>(`/api/invitations/${ev.id}/seating/arrange`, {
      method: 'POST',
      body: { text: card.instruction, locale },
    }).then((res) => {
      if (res.ok && res.body?.answer)
        return setAsked({ status: 'ready', answer: showPhonesDeep(res.body.answer, agent.phones) });
      const code = res.body?.code;
      setAsked({
        status: 'error',
        message:
          res.status === 0
            ? A.card.network
            : code === 'not_understood' || code === 'refused'
              ? S.errors.not_understood
              : code === 'rate_limited'
                ? S.errors.rate_limited
                : code === 'ai_slow'
                  ? S.errors.slow
                  : code === 'ai_unavailable' || code === 'feature_off'
                    ? S.errors.unavailable
                    : S.errors.failed,
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again, live]);

  const state = typeof ev.seating === 'object' && ev.seating ? ev.seating : null;
  const answer = asked.status === 'ready' ? asked.answer : null;
  const preview = useMemo(
    () => (live && answer && state ? applyArrange(state.plan, state.units, answer, newId) : null),
    [live, answer, state],
  );
  const names = useMemo(() => new Map((state?.units ?? []).map((u) => [u.id, u.name])), [state]);
  const say = useArrangeSay(names);
  const will = preview?.lines.filter((l) => l.ok) ?? [];
  const wont = preview?.lines.filter((l) => !l.ok) ?? [];
  const unclear = answer?.unclear ?? [];

  const approve = async (): Promise<RunOutcome> => {
    if (!answer || !preview?.done) return { ok: false, error: A.card.failed };
    const res = await changeSeating(ev.id, (plan, units) => withArrange(plan, units, answer, preview.done));
    if (!res.ok) return fail(res);
    saved.current = res.result;
    void ev.reloadSeating();
    return { ok: true, result: { n: preview.done }, count: preview.done };
  };

  return (
    <Shell
      entry={entry}
      icon={<LayoutGrid />}
      title={A.tables.arrange.title}
      approve={asked.status === 'ready' && preview?.done ? approve : undefined}
      approveLabel={plural(S.apply, preview?.done ?? 0)}
      doneLine={plural(S.done, Number(entry.result?.n ?? 0))}
      onUndo={saved.current ? undo : undefined}
      extra={
        live && asked.status !== 'asking' && !preview?.done ? (
          <>
            {asked.status === 'error' ? (
              <Button
                variant="secondary"
                size="sm"
                className="pointer-coarse:min-h-11"
                onClick={() => setAgain((v) => v + 1)}
              >
                {A.card.retry}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              className="pointer-coarse:min-h-11"
              onClick={() => agent.decline(entry.id)}
            >
              {t.common.close}
            </Button>
          </>
        ) : (
          <SeatingExtra entry={entry} ev={ev} />
        )
      }
    >
      <p className="rounded-btn bg-subtle px-3 py-2 text-[13px] text-muted">
        <span className="sr-only">{A.tables.arrange.asked} </span>
        <bdi>{showPhones(card.instruction, agent.phones)}</bdi>
      </p>
      {!live ? null : asked.status === 'asking' || (asked.status === 'ready' && !state) ? (
        <p role="status" className="mt-3 flex items-center gap-2 text-[13.5px] text-muted">
          <LoaderCircle aria-hidden className="size-4 shrink-0 motion-safe:animate-spin" />
          {A.card.preparing}
        </p>
      ) : asked.status === 'error' ? (
        <p role="alert" className="mt-3 text-[13.5px] text-danger">
          {asked.message}
        </p>
      ) : (
        <div className="mt-3 flex flex-col gap-3" data-testid="agent-arrange-preview">
          {will.length ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] font-bold">{S.willTitle}</p>
              <ul className="flex flex-col gap-1">
                {will.map((line, i) => (
                  <li
                    key={i}
                    className={cn(
                      'flex items-start gap-2 rounded-btn px-2.5 py-1.5 text-[13.5px]',
                      takesAway(line) ? 'bg-subtle' : 'bg-brand-soft/50',
                    )}
                  >
                    {takesAway(line) ? (
                      <Trash2 aria-hidden className="mt-0.5 size-4 shrink-0 text-muted" />
                    ) : (
                      <CircleDashed aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-strong" />
                    )}
                    <span>{say(line)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-[13.5px] font-semibold">{S.nothing}</p>
          )}
          {wont.length || unclear.length ? (
            <div className="flex flex-col gap-1.5">
              <p className="text-[13px] font-bold">{S.wontTitle}</p>
              <ul className="flex flex-col gap-1">
                {wont.map((line, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                  >
                    <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                    <span>{say(line)}</span>
                  </li>
                ))}
                {unclear.map((words, i) => (
                  <li
                    key={`u${i}`}
                    className="flex items-start gap-2 rounded-btn bg-warning-bg/60 px-2.5 py-1.5 text-[13.5px]"
                  >
                    <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
                    <span>
                      <bdi>“{words}”</bdi>
                      <span className="block text-[12.5px] text-muted">{S.unclearRow}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Shell>
  );
}

function AutoSeatCard({ entry, card, ev }: { entry: CardEntry; card: Kind<'auto_seat'>; ev: EventData }) {
  const { t, fmt, plural } = useUi();
  const T = t.agent.tables.auto;
  const fail = useSeatingFailure(ev);
  const { saved, undo } = useSeatingUndo(ev);
  const state = typeof ev.seating === 'object' && ev.seating ? ev.seating : null;
  const who = useMemo(() => {
    if (!state) return null;
    const asked = {
      ...state.plan,
      layout: {
        ...state.plan.layout,
        settings: { ...state.plan.layout.settings, includePending: card.includePending },
      },
    };
    const list = seatableUnits(asked, state.units);
    return {
      units: list.length,
      seats: list.reduce((n, u) => n + u.seats, 0),
      tables: state.plan.tables.length,
    };
  }, [state, card.includePending]);
  const approve = async (): Promise<RunOutcome> => {
    let solved: SolverResult | null = null;
    const res = await changeSeating(ev.id, (plan, units) =>
      withAutoSeat(plan, units, card.includePending, (r) => (solved = r)),
    );
    if (!res.ok) return fail(res);
    saved.current = res.result;
    void ev.reloadSeating();
    const r = solved as SolverResult | null;
    return {
      ok: true,
      result: { seated: r?.seated ?? 0, unseated: r?.unseated ?? 0 },
      count: r?.seated ?? 0,
    };
  };
  const blocked = who ? (!who.tables ? T.noTables : !who.units ? T.noUnits : null) : null;
  const unseated = Number(entry.result?.unseated ?? 0);
  return (
    <Shell
      entry={entry}
      icon={<Sparkles />}
      title={T.title}
      approve={blocked ? undefined : approve}
      approveLabel={T.approve}
      canApprove={!!who}
      workingLabel={T.working}
      doneLine={
        <>
          {plural(T.done, Number(entry.result?.seated ?? 0))}
          {unseated ? <span className="block text-warning">{plural(T.unseated, unseated)}</span> : null}
        </>
      }
      onUndo={saved.current ? undo : undefined}
      extra={<SeatingExtra entry={entry} ev={ev} />}
    >
      {blocked ? (
        <p className="text-[13.5px]">{blocked}</p>
      ) : who ? (
        <>
          <p className="text-[13.5px]">
            {fmt(T.body, {
              units: plural(T.units, who.units),
              people: plural(T.people, who.seats),
              tables: plural(T.tables, who.tables),
            })}
          </p>
          <p className="mt-1 text-[13px] text-muted">{card.includePending ? T.everyone : T.confirmed}</p>
          <Note warn>{T.warn}</Note>
        </>
      ) : (
        <p role="status" className="flex items-center gap-2 text-[13.5px] text-muted">
          <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
          {t.agent.canvas.loading}
        </p>
      )}
    </Shell>
  );
}

// ─── the way to a screen, and to a plan ───────────────────────────────────────────────────────────

function LinkCard({ card, eventId }: { card: Kind<'link'>; eventId: string | null }) {
  const { t } = useUi();
  const S = t.agent.screens;
  const href = screenHref(card.screen, eventId);
  if (!href) return null;
  const { label, why } = S[card.screen];
  return (
    <Link
      href={href}
      data-testid="agent-card-link"
      className="group flex items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 shadow-sm transition-colors hover:border-brand-line hover:bg-brand-soft/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-bold">{label}</span>
        <span className="block text-[13px] leading-snug text-muted">{why}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-[13px] font-semibold text-brand-strong">
        {S.go}
        <ArrowUpRight
          aria-hidden
          className="icon-dir size-4 transition-transform group-hover:-translate-y-0.5"
        />
      </span>
    </Link>
  );
}

function UpgradeCard({ card, eventId }: { card: Kind<'upgrade'>; eventId: string | null }) {
  const { t } = useUi();
  const U = t.agent.upgrade;
  // (a switch of this event's own: no package changes it)
  const own = card.reason === 'seating_switched_off';
  const href = own ? screenHref('settings', eventId) : '/app/billing';
  return (
    <section
      data-testid="agent-card-upgrade"
      data-reason={card.reason}
      className="flex flex-col gap-2.5 rounded-card border border-brand-line bg-brand-soft/50 px-4 py-3.5"
    >
      <h3 className="flex items-center gap-2 text-[14.5px] font-bold">
        {own ? (
          <CircleAlert aria-hidden className="size-4 text-brand" />
        ) : (
          <Crown aria-hidden className="size-4 text-brand" />
        )}
        {own ? U.offTitle : U.title}
      </h3>
      <p className="text-[13.5px] leading-snug">{U[card.reason]}</p>
      {href ? (
        <div>
          <LinkButton href={href}>{own ? U.goSettings : U.go}</LinkButton>
        </div>
      ) : null}
    </section>
  );
}

/** One card of an answer. */
export function CardView({ entry }: { entry: CardEntry }) {
  const { event } = useAgent();
  const card = entry.card;
  if (card.kind === 'create') return <CreateCard entry={entry} card={card} />;
  if (card.kind === 'link') return <LinkCard card={card} eventId={event?.id ?? null} />;
  if (card.kind === 'upgrade') return <UpgradeCard card={card} eventId={event?.id ?? null} />;
  // every other card is about an event
  if (!event || (!writes(card.kind) && card.kind !== 'show_guests')) return null;
  switch (card.kind) {
    case 'edit':
      return <EditCard entry={entry} card={card} ev={event} />;
    case 'publish':
      return <PublishCard entry={entry} ev={event} />;
    case 'add_guests':
      return <AddGuestsCard entry={entry} card={card} ev={event} />;
    case 'update_guests':
      return <UpdateGuestsCard entry={entry} card={card} ev={event} />;
    case 'remove_guests':
      return <RemoveGuestsCard entry={entry} card={card} ev={event} />;
    case 'set_answers':
      return <SetAnswersCard entry={entry} card={card} ev={event} />;
    case 'show_guests':
      return <ShowGuestsCard entry={entry} card={card} ev={event} />;
    case 'add_tables':
      return <AddTablesCard entry={entry} card={card} ev={event} />;
    case 'arrange':
      return <ArrangeCard entry={entry} card={card} ev={event} />;
    case 'auto_seat':
      return <AutoSeatCard entry={entry} card={card} ev={event} />;
  }
}
