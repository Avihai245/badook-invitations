'use client';

import { AlertTriangle, CalendarClock, Search, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, Card, Checkbox, cn, Input, Segmented } from '@/components/app';
import { PlanUpsell } from '@/features/billing/PlanUpsell.client';
import { packageFor, planForPackage } from '@/features/flags/features';
import { addDaysISO, zonedTimeToUtc } from '@/features/invitations/lib/dates';
import { onShabbat, QUIET_END, QUIET_START, SHABBAT_ZONES, zonedParts } from '@/features/whatsapp/schedule';
import type { ScheduledSend } from '@/features/whatsapp/scheduled-db';
import { zoneCity } from '@/features/scheduler/time';
import { useUi } from '@/lib/i18n/client';
import type { MessageKind } from '@/features/whatsapp/catalog';
import type { HubData } from '@/features/whatsapp/hub';
import { whatsappReach } from '../../lib/guest-list';
import { matchesGuestSearch, wasSent } from '../../lib/guest-status';
import type { GuestRecord, GuestsPageData } from '../../server/guests';
import { WhatsAppDialog } from '../guests/WhatsAppDialog';
import { ScheduledSendsList, ScheduleSendDialog } from './ScheduledSends';
import { SendDialog } from './SendDialog';
import { TimeSelect } from './TimeSelect';
import { availability, MessagePreview, PreviewButton, previewLanguages, TemplatePicker } from './shared';

/**
 * "Later"'s first suggestion, in the event's zone: the next round half hour at least 30 minutes away,
 * kept out of the night (09:00 when earlier; tomorrow 09:00 from 21:00).
 */
function suggestedLater(timeZone: string): { date: string; time: string } {
  const soon = zonedParts(Math.ceil((Date.now() + 30 * 60_000) / 1_800_000) * 1_800_000, timeZone);
  if (soon.time < '09:00') return { date: soon.date, time: '09:00' };
  if (soon.time >= '21:00') return { date: addDaysISO(soon.date, 1), time: '09:00' };
  return { date: soon.date, time: soon.time };
}

/** The RSVP filters of the recipients' list. */
const FILTERS = ['all', 'not_received', 'unanswered', 'attending', 'declined'] as const;
type Filter = (typeof FILTERS)[number];

function matches(g: GuestRecord, f: Filter): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'not_received':
      return !wasSent(g) && !g.response;
    case 'unanswered':
      return wasSent(g) && !g.response;
    case 'attending':
      return g.response?.attending === true;
    case 'declined':
      return g.response?.attending === false;
  }
}

/** The filter each message suits: who it is meant for. */
const FILTER_OF: Record<MessageKind, Filter> = {
  invitation: 'not_received',
  reminder: 'unanswered',
  event_reminder: 'attending',
  // everyone who has the invitation: who's coming and who hasn't answered yet
  event_update: 'all',
  thanks: 'attending',
  album: 'attending',
};

/**
 * "Send now": choose one of the approved messages (any can be previewed as the guest will see it),
 * choose guests — filtered by their RSVP, searched, one by one or all shown — and send. The
 * invitation goes through its own dialog (the guests page's, unchanged: who already has it, resend,
 * languages); the other messages through SendDialog.
 */
export function ManualSend({
  data,
  hub,
  onSent,
}: {
  data: GuestsPageData;
  hub: HubData;
  onSent: () => void;
}) {
  const { t, fmt, plural, number, date: dateFmt, locale } = useUi();
  const w = t.waMessages;
  const guests = data.guests;
  const [kind, setKind] = useState<MessageKind>('invitation');
  const [filter, setFilter] = useState<Filter>('not_received');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [sending, setSending] = useState(false);
  // now, or a date and time in the event's zone (default: today, the next round half hour at least
  // 30 minutes away — the day follows when that is past midnight)
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [day, setDay] = useState(() => suggestedLater(hub.timeZone).date);
  const [hour, setHour] = useState(() => suggestedLater(hub.timeZone).time);
  // choosing "later" again after a while: a fresh suggestion, not one that went by
  const chooseWhen = (v: 'now' | 'later') => {
    if (v === 'later') {
      const s = suggestedLater(hub.timeZone);
      if (zonedTimeToUtc(day, hour, hub.timeZone).getTime() < Date.now() + 2 * 60_000) {
        setDay(s.date);
        setHour(s.time);
      }
    }
    setWhen(v);
  };
  const today = zonedParts(Date.now(), hub.timeZone).date;
  const [sends, setSends] = useState<ScheduledSend[]>(hub.scheduledSends);
  const later = when === 'later';
  const atMs = later ? zonedTimeToUtc(day, hour, hub.timeZone).getTime() : 0;
  const atPast = later && atMs < Date.now() + 2 * 60_000;
  const atNight = later && (hour < QUIET_END || hour >= QUIET_START);
  const atShabbat = later && SHABBAT_ZONES.includes(hub.timeZone) && onShabbat(day, hour);

  const counts = useMemo(
    () =>
      Object.fromEntries(FILTERS.map((f) => [f, guests.filter((g) => matches(g, f)).length])) as Record<
        Filter,
        number
      >,
    [guests],
  );
  const shown = useMemo(
    () => guests.filter((g) => matches(g, filter) && matchesGuestSearch(g, query)),
    [guests, filter, query],
  );
  const chosen = guests.filter((g) => selected.has(g.id));
  const pick = (k: MessageKind) => {
    setKind(k);
    // the message's natural audience, and a fresh choice of guests from it
    setFilter(FILTER_OF[k]);
    setSelected(new Set());
  };
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const reachableShown = shown.filter((g) => whatsappReach(g) === 'ok');
  const allShown = reachableShown.length > 0 && reachableShown.every((g) => selected.has(g.id));
  const a = availability(kind, hub);
  // the album's thank-you on a plan without the album: which plan has it, and the way there
  const albumPlan = planForPackage(packageFor('album'));
  // the invitation and its reminder ask for an answer, on a plan without the replies
  const rsvpPlan = planForPackage(packageFor('rsvp'));
  const blocked = !data.whatsapp.configured
    ? w.notConfigured
    : !data.published
      ? w.notPublished
      : a === 'albumPlan'
        ? fmt(w.template.albumPlanBlocked, { plan: t.billing.upgrade.planNames[albumPlan] })
        : a === 'rsvpPlan'
          ? fmt(w.template.rsvpPlanBlocked, { plan: t.billing.upgrade.planNames[rsvpPlan] })
          : a === 'albumOff'
            ? w.template.albumOffBlocked
            : a !== 'approved'
              ? w.template.unavailable
              : !selected.size
                ? w.manual.pick
                : atPast
                  ? w.manual.warnPast
                  : null;
  const upsell = data.whatsapp.configured && data.published && (a === 'albumPlan' || a === 'rsvpPlan');
  const languages = previewLanguages(data);
  const sample = chosen[0]?.name ?? null;

  const statusOf = (g: GuestRecord) =>
    g.response
      ? g.response.attending
        ? w.manual.status.attending
        : w.manual.status.declined
      : wasSent(g)
        ? w.manual.status.unanswered
        : w.manual.status.notSent;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-5">
        <Card padding="md">
          <h2 className="mb-3 text-[15px] font-bold">1. {w.manual.step1}</h2>
          <TemplatePicker value={kind} onChange={pick} hub={hub} />
        </Card>

        <Card padding="none" className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-line p-4">
            <h2 className="text-[15px] font-bold">2. {w.manual.step2}</h2>
            <div
              role="radiogroup"
              aria-label={w.manual.filters.label}
              className="flex flex-wrap gap-1.5"
              data-testid="manual-filters"
            >
              {FILTERS.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="radio"
                  aria-checked={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] font-semibold transition-colors',
                    filter === f
                      ? 'border-ink bg-ink text-white dark:text-[#1c1917]'
                      : 'border-line bg-surface text-ink/80 hover:border-line-strong',
                  )}
                >
                  {w.manual.filters[f]}
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-[11.5px] tabular-nums',
                      filter === f ? 'bg-white/20' : 'bg-subtle text-muted',
                    )}
                  >
                    {number(counts[f])}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 basis-[200px]">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={w.manual.search}
                  aria-label={w.manual.search}
                  className="ps-9"
                />
              </div>
              <Checkbox
                checked={allShown}
                disabled={!reachableShown.length}
                onCheckedChange={(on) =>
                  setSelected((s) => {
                    const next = new Set(s);
                    for (const g of reachableShown)
                      if (on) next.add(g.id);
                      else next.delete(g.id);
                    return next;
                  })
                }
                label={fmt(w.manual.selectAll, { n: number(reachableShown.length) })}
              />
            </div>
          </div>
          {!guests.length ? (
            <p className="p-6 text-center text-[13.5px] text-muted">{w.manual.noGuests}</p>
          ) : !shown.length ? (
            <p className="p-6 text-center text-[13.5px] text-muted">{w.manual.empty}</p>
          ) : (
            <ul className="max-h-[420px] divide-y divide-line overflow-y-auto" data-testid="manual-guests">
              {shown.map((g) => {
                const reach = whatsappReach(g);
                return (
                  <li
                    key={g.id}
                    className={cn('flex items-center gap-3 px-4 py-2.5', reach !== 'ok' && 'opacity-60')}
                  >
                    <Checkbox
                      checked={selected.has(g.id)}
                      disabled={reach !== 'ok'}
                      onCheckedChange={(on) => toggle(g.id, on)}
                      label={<span className="font-semibold">{g.name}</span>}
                    />
                    <span className="ms-auto shrink-0 text-end text-[12.5px] text-muted">
                      {reach === 'ok' ? statusOf(g) : w.manual.reach[reach]}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-col gap-2 border-t border-line px-4 py-3" data-testid="manual-when">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[13.5px] font-bold">{w.manual.step3}</span>
              <Segmented<'now' | 'later'>
                label={w.manual.step3}
                value={when}
                onValueChange={chooseWhen}
                options={[
                  { value: 'now', label: w.manual.when.now },
                  { value: 'later', label: w.manual.when.later },
                ]}
              />
            </div>
            {later ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="date"
                    value={day}
                    aria-label={w.manual.date}
                    onChange={(ev) => ev.target.value && setDay(ev.target.value)}
                    className="w-auto"
                  />
                  <TimeSelect
                    value={hour}
                    onChange={setHour}
                    hoursLabel={w.manual.hours}
                    minutesLabel={w.manual.minutes}
                    testId="manual-time"
                  />
                  <span className="text-[12px] text-muted">
                    {fmt(w.manual.zone, { zone: zoneCity(hub.timeZone, locale) })}
                  </span>
                </div>
                {!atPast ? (
                  <p className="text-[13px] font-semibold" data-testid="manual-when-summary">
                    {fmt(w.manual.whenSummary, {
                      day:
                        day === today
                          ? w.manual.today
                          : day === addDaysISO(today, 1)
                            ? w.manual.tomorrow
                            : dateFmt(new Date(atMs), {
                                weekday: 'long',
                                day: 'numeric',
                                month: 'long',
                                timeZone: hub.timeZone,
                              }),
                      time: hour,
                    })}
                  </p>
                ) : null}
                {atNight || atShabbat ? (
                  <p className="flex items-start gap-1.5 text-[12.5px] text-warning">
                    <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                    {atShabbat ? w.manual.warnShabbat : w.manual.warnNight}
                  </p>
                ) : null}
              </>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line bg-canvas px-4 py-3">
            {upsell ? (
              <PlanUpsell
                text={blocked}
                plan={a === 'rsvpPlan' ? rsvpPlan : albumPlan}
                testId="manual-blocked"
              />
            ) : (
              <p className="text-[13px] font-medium text-muted" data-testid="manual-blocked">
                {blocked ?? plural(w.manual.selected, selected.size, { n: number(selected.size) })}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <PreviewButton
                title={w.preview.title}
                kind={kind}
                values={hub.values}
                languages={languages}
                sampleName={sample}
                buttons={hub.rsvpButtons}
                picture={hub.picture}
              />
              <Button
                variant={later ? 'primary' : 'whatsapp'}
                icon={later ? <CalendarClock /> : <Send />}
                disabled={!!blocked}
                onClick={() => setSending(true)}
                data-testid="manual-send"
              >
                {later
                  ? plural(w.manual.schedule, selected.size, { n: number(selected.size) })
                  : selected.size
                    ? plural(w.manual.send, selected.size, { n: number(selected.size) })
                    : w.manual.sendNone}
              </Button>
            </div>
          </div>
        </Card>

        <ScheduledSendsList data={data} hub={hub} sends={sends} onChange={setSends} />
      </div>

      <aside className="hidden lg:block">
        <div className="sticky top-4">
          <p className="mb-2 text-[13px] font-semibold">{w.preview.title}</p>
          <MessagePreview
            kind={kind}
            values={hub.values}
            languages={languages}
            sampleName={sample}
            buttons={hub.rsvpButtons}
            picture={hub.picture}
          />
        </div>
      </aside>

      {sending && later ? (
        <ScheduleSendDialog
          data={data}
          kind={kind}
          chosen={chosen}
          at={new Date(atMs).toISOString()}
          timeZone={hub.timeZone}
          onClose={() => setSending(false)}
          onDone={(next) => {
            setSends(next);
            setSending(false);
            setSelected(new Set());
            onSent();
          }}
        />
      ) : sending && kind === 'invitation' ? (
        <WhatsAppDialog
          data={data}
          guests={guests}
          selected={selected}
          onClose={() => setSending(false)}
          onDone={() => {
            setSelected(new Set());
            onSent();
          }}
        />
      ) : sending && kind !== 'invitation' ? (
        <SendDialog
          data={data}
          kind={kind}
          chosen={chosen}
          onClose={() => setSending(false)}
          onDone={() => {
            setSelected(new Set());
            onSent();
          }}
        />
      ) : null}
    </div>
  );
}
