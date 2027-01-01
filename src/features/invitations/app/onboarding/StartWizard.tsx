'use client';

import { ArrowRight, CircleHelp, Loader2, X } from 'lucide-react';
import { marketing } from '@/features/marketing/events';
import { AGENT_START_HREF } from '@/features/agent-exec/client/events';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Button, Field, IconButton, Input, cn, rovingKeyDown } from '@/components/app';
import { AiUpsellDialog } from '@/features/billing/AiUpsell.client';
import { UpgradeDialog, upgradeReason, type UpgradeReason } from '@/features/billing/UpgradeDialog.client';
import { templateKeyFor } from '@/features/planning/templates';
import { useUi } from '@/lib/i18n/client';
import type { EventType, Locale } from '../../contracts/types';
import { todayIn } from '../../contracts/validate';
import { browserTimezone, DEFAULT_TIMEZONE } from '../../lib/timezones';
import { TEMPLATES } from '../../templates/registry';
import type { ToolKey } from '../../lib/tools';
import { AgentMark } from '@/features/agent/ui/AgentMark';
import { track } from '@/features/analytics/track';
import { ToolsPicker, saveEventTools } from '../tools/ToolsPicker';
import { COUPLE_EVENTS } from '../../templates/seed-copy';
import { EVENT_ICONS } from '../event-icons';
import { nameFields, type NameKey } from '../gallery/CreateWizard';
import { stepFrom, stepHref, type Step } from './address';
import { useFollowAddress } from './follow-address';
import {
  clearDraft,
  parseWhole,
  planInit,
  readAnswers,
  readDraft,
  saveAnswers,
  saveDraft,
  type StartAnswers,
} from './answers';
import { DemoVideo } from '@/features/site/DemoVideo.client';
import { openHelp } from '@/features/support/open';

/** The hour an event starts with until the host changes it (on the screen, with the date). */
export const USUAL_TIME = '19:00';

const NONE_LOCKED: readonly ToolKey[] = [];

/** The kinds of events a host starts from here (a save-the-date starts from the gallery). */
export const START_TYPES: EventType[] = [
  'wedding',
  'engagement',
  'henna',
  'bar_mitzvah',
  'bat_mitzvah',
  'brit',
  'birthday',
  'baby_shower',
  'corporate',
  'other',
];

/** The design an event starts with when the host doesn't need an invitation: the first listed design made for its type. */
export function defaultTemplate(type: EventType, locale: Locale): { id: string; locales: Locale[] } | null {
  for (const { manifest } of TEMPLATES.values()) {
    if (!manifest.listed || !manifest.categories.includes(type)) continue;
    const locales = manifest.supportsLocales.includes(locale) ? [locale] : [manifest.supportsLocales[0]!];
    return { id: manifest.id, locales };
  }
  return null;
}

/**
 * "New event" (UX report §4.2): three full screens, under a minute — what kind of event; what the host
 * needs for it (lib/tools: a digital invitation, planning, seating, the event day — any mix, nothing more
 * than asked for); then who it's for and when — and with planning, roughly how many guests and the budget.
 * With the invitation the host goes on to the gallery, filtered by the type, carrying the answers;
 * without it the event is created at once with a design for its type (kept for later) and lands on the
 * event's home (its tour opens). "Skip" goes straight to the gallery from any screen.
 *
 * A plan with the invitation alone (`inviteOnly`: the free one) has nothing to choose on the second
 * screen — every other card on it is an upgrade — so it isn't asked: two screens, the kind and the details.
 *
 * Each screen is a step of the browser's history (`?step=`, ./address): Back and Forward move between
 * them, and a screen opened afresh on a later step's address gets this tab's answers back (./answers).
 */
export function StartWizard({
  agent = false,
  locked = NONE_LOCKED,
  inviteOnly = false,
}: {
  /** the smart agent is offered (feature agent) */ agent?: boolean;
  /** the tools the host's plan doesn't include: they open the upgrade pitch instead of being ticked */
  locked?: readonly ToolKey[];
  /** the host's plan has none of the other tools: "what do you need" isn't asked, the event is an invitation */
  inviteOnly?: boolean;
}) {
  const { t, locale, number, fmt } = useUi();
  const S = t.start;
  const router = useRouter();
  const asked = stepFrom(useSearchParams().get('step'));
  // Forward onto the designs' address with this screen still shown: the designs, in full
  useFollowAddress('wizard');
  const [type, setType] = useState<EventType | null>(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState(USUAL_TIME);
  const [guests, setGuests] = useState('');
  const [budget, setBudget] = useState('');
  const [names, setNames] = useState<Record<NameKey, string>>({ primary: '', secondary: '', parents: '' });
  const [tools, setTools] = useState<ToolKey[]>(['invite']);
  const [pitch, setPitch] = useState<ToolKey | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the package has no room for one more event (a 402 from the API): its limit and the way to the plans
  const [upgrade, setUpgrade] = useState<UpgradeReason | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const formId = useId();
  // the screen the address asks for, once its answers are there (a type; for the last, a tool)
  const step: Step = !type
    ? 1
    : inviteOnly
      ? asked === 1
        ? 1
        : 3
      : asked === 3 && !tools.length
        ? 2
        : asked;
  // the screens this host goes through, and where this one is among them
  const screens: readonly Step[] = inviteOnly ? [1, 3] : [1, 2, 3];
  const place = screens.indexOf(step) + 1;
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) heading.current?.focus();
    moved.current = true;
  }, [step]);

  // The address asks for a screen the answers don't reach (Forward into a fresh page, a reload, Back
  // from the gallery): this tab's answers come back; without them the address follows the screen shown.
  useEffect(() => {
    if (step === asked) return;
    const kept = type ? null : readDraft();
    if (kept) {
      setType(kept.eventType);
      setTools(inviteOnly ? ['invite'] : kept.tools.filter((k) => !locked.includes(k)));
      setNames(kept.names);
      setDate(kept.date);
      setTime(kept.time || USUAL_TIME);
      setGuests(kept.guests);
      setBudget(kept.budget);
      return;
    }
    window.history.replaceState(null, '', stepHref(window.location.href, step));
  }, [asked, step, type, locked, inviteOnly]);
  useEffect(() => {
    if (type) saveDraft({ eventType: type, tools, names, date, time, guests, budget });
  }, [type, tools, names, date, time, guests, budget]);

  /** On to the next screen: a step of the browser's history (marked as the wizard's own). */
  const forward = (to: Step) =>
    window.history.pushState({ startStep: to }, '', stepHref(window.location.href, to));
  /** "Back": the browser's own step back when this screen was one ahead of the one before; else in place. */
  const back = () => {
    if (window.history.state?.startStep === step) window.history.back();
    else window.history.replaceState(null, '', stepHref(window.location.href, screens[place - 2] ?? 1));
  };

  const fields = type ? nameFields(type, t.wizard.fields) : [];
  const guestsN = parseWhole(guests, 100_000);
  const budgetN = parseWhole(budget, 1_000_000_000);
  // the event's own zone (Hebrew: Israel's; else the browser's), as it is sent; today there is the earliest
  const timezone = locale === 'he' ? DEFAULT_TIMEZONE : browserTimezone();
  const today = todayIn(timezone, Date.now());
  const datePast = !!date && date < today;
  const missingNames = fields.filter((f) => f.required && !names[f.key].trim()).map((f) => f.key);
  const planning = tools.includes('plan');
  const detailsValid =
    !!date &&
    !datePast &&
    !!time &&
    (!planning || (guestsN !== undefined && budgetN !== undefined)) &&
    !missingNames.length;

  const answers = (): StartAnswers => ({
    eventType: type!,
    date: date || null,
    time,
    guests: planning ? (guestsN ?? null) : null,
    budget: planning ? (budgetN ?? null) : null,
    tools,
    names,
  });

  /** On to the designs: the button shows it's on its way, and a navigation that never lands (seen on a
   *  busy server) is made a full page load, so the host is never left on a button that did nothing. Once
   *  the address has left this screen the navigation landed: a Back to it later (within the 8 seconds
   *  too) is the host's own, and the screen stays. */
  const fallback = useRef<number | null>(null);
  const stopFallback = () => {
    if (fallback.current !== null) window.clearInterval(fallback.current);
    fallback.current = null;
  };
  useEffect(() => stopFallback, []);
  function toGallery(eventType: string) {
    const href = `/app/invitations/new?gallery=1&type=${eventType}`;
    const from = window.location.href;
    const since = Date.now();
    setBusy(true);
    router.push(href);
    stopFallback();
    fallback.current = window.setInterval(() => {
      if (window.location.href !== from) return stopFallback();
      if (Date.now() - since < 8000) return;
      stopFallback();
      window.location.assign(href);
    }, 150);
  }
  // Back from the gallery and corrected: the gallery (Forward, or the button again) carries the
  // corrections, not the answers it was first given
  useEffect(() => {
    if (!type || !tools.includes('invite') || !detailsValid || !readAnswers()) return;
    saveAnswers(answers());
    // answers() reads exactly these
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, tools, names, date, time, guests, budget, detailsValid]);

  async function finish() {
    const a = answers();
    track('tools_set', { props: { tools: a.tools.join(','), source: 'start' } });
    if (a.tools.includes('invite')) {
      saveAnswers(a);
      toGallery(a.eventType);
      return;
    }
    // no invitation needed (only planning, seating…): the event with a design for its type, in one go
    const tpl = defaultTemplate(a.eventType, locale);
    if (!tpl) {
      saveAnswers(a);
      toGallery(a.eventType);
      return;
    }
    setBusy(true);
    setError(null);
    const l10n = (v: string) => (v.trim() ? Object.fromEntries(tpl.locales.map((l) => [l, v.trim()])) : null);
    const couple = COUPLE_EVENTS.includes(a.eventType);
    try {
      const res = await fetch('/api/invitations', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          templateId: tpl.id,
          eventType: a.eventType,
          locales: tpl.locales,
          defaultLocale: tpl.locales[0],
          hosts: {
            primary: l10n(a.names.primary) ?? {},
            secondary: couple ? l10n(a.names.secondary) : null,
            parents: fields.some((f) => f.key === 'parents') ? l10n(a.names.parents) : null,
          },
          date: a.date,
          startTime: a.time,
          timezone,
        }),
      });
      if (res.status === 401) return router.push(`/login?next=${encodeURIComponent('/app/invitations/new')}`);
      const body = (await res.json().catch(() => null)) as { ok?: boolean; id?: string } | null;
      // the package's events are all in use: say so, with the way to archive or upgrade (as the gallery does)
      const limit = upgradeReason(res.status, body);
      if (limit) {
        setBusy(false);
        setUpgrade(limit);
        return;
      }
      if (!res.ok || !body?.id) throw new Error(String(res.status));
      marketing('inv_create_invitation');
      // the tools and the plan: a convenience — the event exists either way
      await saveEventTools(body.id, a.tools);
      if (a.tools.includes('plan'))
        await fetch(`/api/invitations/${body.id}/planning`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(planInit(a, templateKeyFor(a.eventType) ?? 'blank')),
        }).catch(() => null);
      // made: Back from its home doesn't bring the answers back to make it twice
      clearDraft();
      router.push(`/app/invitations/${body.id}?tour=1`);
    } catch {
      setBusy(false);
      setError(S.needs.error);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (step === 1 && type) return forward(screens[1]!);
    if (step === 2) {
      if (tools.length) forward(3);
      return;
    }
    if (step === 3) {
      setTried(true);
      if (detailsValid) void finish();
      // the first field to fix gets the focus (its error is read with it)
      else
        window.setTimeout(
          () => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
          0,
        );
    }
  };

  return (
    // full screen (data-fullscreen: the app's bars and its floating help button step aside; start-bg: its
    // glow, site-app.css)
    <div className="start-bg min-h-dvh" data-testid="start-wizard" data-fullscreen="">
      <div className="mx-auto flex min-h-dvh max-w-[920px] flex-col px-4 pt-5 pb-6 sm:px-8 sm:pt-8 sm:pb-10">
        <header className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-semibold text-muted">
              {fmt(S.progress, { n: number(place), total: number(screens.length) })}
            </p>
            <div
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={screens.length}
              aria-valuenow={place}
              aria-label={fmt(S.progress, { n: number(place), total: number(screens.length) })}
              className="mt-1.5 flex gap-1.5"
            >
              {screens.map((screen, i) => (
                <span
                  key={screen}
                  className={cn(
                    'h-1.5 flex-1 rounded-full transition-colors duration-300 motion-reduce:transition-none',
                    i < place ? 'bg-brand' : 'bg-line',
                  )}
                />
              ))}
            </div>
          </div>
          <Link
            href="/app/invitations/new?gallery=1"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-btn px-2 py-1.5 text-[13px] font-semibold text-muted hover:text-ink"
            data-testid="start-skip"
          >
            {S.skip}
            <X aria-hidden className="size-4" />
          </Link>
        </header>

        <form
          ref={form}
          id={formId}
          onSubmit={onSubmit}
          className="mt-8 flex flex-1 flex-col sm:mt-12"
          noValidate
        >
          {step === 1 ? (
            <Screen headingRef={heading} title={S.type.title} body={S.type.body}>
              {/* one Tab stop; the arrows move the choice, a click (Enter, Space) takes it on to the next screen */}
              <div
                role="radiogroup"
                aria-label={S.type.title}
                onKeyDown={(e) => rovingKeyDown(e, (item) => setType(item.dataset.type as EventType))}
                className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              >
                {START_TYPES.map((k, i) => {
                  const Icon = EVENT_ICONS[k];
                  const on = type === k;
                  return (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      tabIndex={on || (!type && i === 0) ? 0 : -1}
                      data-type={k}
                      data-roving-item=""
                      onClick={() => {
                        setType(k);
                        forward(screens[1]!);
                      }}
                      className={cn(
                        'group flex flex-col items-center gap-3 rounded-[22px] border-2 bg-surface px-3 py-6 text-center shadow-sm transition-[transform,box-shadow,border-color] hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0',
                        on ? 'border-brand' : 'border-transparent ring-1 ring-line',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'grid size-14 place-items-center rounded-[18px] transition-colors',
                          on
                            ? 'bg-brand text-white'
                            : 'bg-brand-soft text-brand-deep group-hover:bg-brand group-hover:text-white',
                        )}
                      >
                        <Icon className="size-7" strokeWidth={1.6} />
                      </span>
                      <span className="text-[15px] font-bold">{t.eventTypes[k]}</span>
                    </button>
                  );
                })}
              </div>
              {agent ? (
                <Link
                  href={AGENT_START_HREF}
                  data-testid="start-with-agent"
                  className="mt-6 flex w-full max-w-[640px] items-center text-start gap-3.5 rounded-[20px] border border-brand-line bg-linear-to-br from-brand-soft/80 to-surface p-4 shadow-sm transition-shadow hover:shadow-md motion-reduce:transition-none"
                >
                  <AgentMark size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[15.5px] font-bold">
                      {t.agent.entry.startTitle}
                      <span className="rounded-full bg-brand-strong px-1.5 py-0.5 text-[10.5px] leading-none font-bold text-white">
                        {t.agent.entry.badge}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[13.5px] text-pretty text-muted">
                      {t.agent.entry.startBody}
                    </span>
                  </span>
                  <ArrowRight aria-hidden className="icon-dir size-5 shrink-0 text-brand-deep" />
                </Link>
              ) : null}
              <details className="group mt-8 max-w-[640px]">
                <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-full border border-brand-line bg-surface px-4 py-2 text-[14px] font-semibold text-brand-deep hover:bg-brand-soft [&::-webkit-details-marker]:hidden">
                  {S.video.cta}
                </summary>
                <p className="mt-3 text-[13px] text-muted">{S.video.title}</p>
                <DemoVideo className="mt-2" />
              </details>
            </Screen>
          ) : step === 2 ? (
            <Screen headingRef={heading} title={S.needs.title} body={S.needs.body}>
              <ToolsPicker
                value={tools}
                onChange={setTools}
                popular="invite"
                locked={locked}
                onLocked={setPitch}
              />
              {pitch === 'plan' || pitch === 'seating' ? (
                <AiUpsellDialog
                  tool={pitch === 'plan' ? 'planning' : 'seating'}
                  onClose={() => setPitch(null)}
                />
              ) : null}
              {tools.length ? null : (
                <p role="alert" className="mt-4 text-[13.5px] font-semibold text-danger">
                  {t.eventHome.tools.pickOne}
                </p>
              )}
            </Screen>
          ) : type ? (
            <Screen headingRef={heading} title={S.details.title} body={S.details.body}>
              <div className="grid gap-4 rounded-[24px] bg-surface p-5 shadow-sm ring-1 ring-line sm:grid-cols-2 sm:p-7">
                {fields.map((f) => (
                  <Field
                    key={f.key}
                    label={f.label}
                    help={f.hint}
                    required={f.required}
                    error={tried && missingNames.includes(f.key) ? t.wizard.errors.required : undefined}
                  >
                    <Input
                      value={names[f.key]}
                      maxLength={f.max}
                      onChange={(e) => setNames((n) => ({ ...n, [f.key]: e.target.value }))}
                    />
                  </Field>
                ))}
                <Field
                  label={S.details.date}
                  required
                  error={
                    !tried
                      ? undefined
                      : !date
                        ? S.details.dateRequired
                        : datePast
                          ? S.details.datePast
                          : undefined
                  }
                >
                  <Input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} />
                </Field>
                <Field
                  label={t.wizard.fields.startTime}
                  required
                  error={tried && !time ? t.wizard.errors.time : undefined}
                >
                  <Input
                    type="time"
                    step={300}
                    value={time}
                    onChange={(e) => setTime(e.target.value)}
                    dir="ltr"
                  />
                </Field>
                {planning ? (
                  <>
                    <Field
                      label={S.details.guests}
                      help={S.details.guestsHint}
                      error={guestsN === undefined ? S.details.invalidNumber : undefined}
                    >
                      <Input
                        inputMode="numeric"
                        dir="ltr"
                        value={guests}
                        onChange={(e) => setGuests(e.target.value)}
                        placeholder="150"
                      />
                    </Field>
                    <Field
                      label={S.details.budget}
                      help={S.details.budgetHint}
                      error={budgetN === undefined ? S.details.invalidNumber : undefined}
                    >
                      <Input
                        inputMode="numeric"
                        dir="ltr"
                        value={budget}
                        onChange={(e) => setBudget(e.target.value)}
                        placeholder="120,000"
                      />
                    </Field>
                  </>
                ) : null}
              </div>
              {error ? (
                <p role="alert" className="mt-4 rounded-btn bg-danger-bg px-3 py-2 text-[13.5px] text-danger">
                  {error}
                </p>
              ) : null}
            </Screen>
          ) : null}

          <footer className="mt-auto flex items-center justify-between gap-3 pt-8">
            <div className="flex items-center gap-1">
              {step > 1 ? (
                <Button type="button" variant="ghost" onClick={back} disabled={busy}>
                  {S.back}
                </Button>
              ) : null}
              {/* help, here: the app's floating help button steps aside on this full screen (data-fullscreen)
                  — in its corner it sat on the main button next to it at many heights (council m17-d0) */}
              <IconButton
                label={t.support.launcher}
                tooltip
                tooltipSide="top"
                onClick={() => openHelp()}
                className="pointer-coarse:size-11"
                data-testid="start-help"
              >
                <CircleHelp />
              </IconButton>
            </div>
            {step > 1 ? (
              <Button
                type="submit"
                size="lg"
                disabled={busy || (step === 2 && !tools.length)}
                icon={busy ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : undefined}
              >
                {busy ? S.needs.creating : step === 3 ? S.needs.cta : S.next}
                {busy ? null : <ArrowRight aria-hidden className="icon-dir size-4" />}
              </Button>
            ) : null}
          </footer>
        </form>
      </div>
      {upgrade ? <UpgradeDialog reason={upgrade} onClose={() => setUpgrade(null)} /> : null}
    </div>
  );
}

function Screen({
  headingRef,
  title,
  body,
  children,
}: {
  headingRef: React.RefObject<HTMLHeadingElement | null>;
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <section className="motion-safe:animate-app-fade-in">
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-[30px] leading-tight font-extrabold tracking-tight outline-none sm:text-[40px]"
      >
        {title}
      </h1>
      <p className="mt-2 text-[15px] text-muted sm:text-[16px]">{body}</p>
      <div className="mt-7">{children}</div>
    </section>
  );
}
