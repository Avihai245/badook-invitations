'use client';

import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CircleCheck,
  Globe,
  MapPin,
  Minus,
  PencilLine,
  Plus,
  Search,
  Undo2,
  WifiOff,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Dialog } from '@/components/app';
import { BrandLogo } from '@/components/app/BrandLogo';
import { BADOOK_EVENTS_URL } from '@/features/site/links';
import { useLiveRefresh } from '@/lib/live/client';
import type { RealtimeInfo } from '@/lib/live/types';
import { codeFromScan } from '../../codes';
import { EVENT_DAY } from '../../config';
import { knownZone } from '../../live';
import type { Party, RecentCheckin, Totals } from '../../model';
import type { StationPageData } from '../../server/pages';
import { withName } from '../named';
import { DayTextProvider, fill, useDayText, type StaffLocale } from '../guest-text';
import { stationApi, type ArriveAnswer, type PartyAnswer, type StationState } from './api';
import { startScanner, type Scanner, type ScanError } from './scanner';

/**
 * The entrance station (/e/<slug>/station?t=<the station link>): a phone or tablet at the door, no
 * account. Scan the QR on a guest's table guide (or printed card), or search by name or phone; the
 * family's card shows its table and who already arrived; check in all of them or part; undo. The
 * hall's numbers and the latest arrivals — from every station — update live.
 */
export function Station({
  data,
  token,
  lang,
  brand,
}: {
  data: StationPageData;
  token: string;
  lang: StaffLocale | null;
  brand: string;
}) {
  // the event staff's page: Hebrew or English — the one asked for, else the invitation's when it is
  // one of them, else Hebrew; the other one to switch to when the invitation has more languages
  const initial: StaffLocale = lang ?? (data.event.defaultLocale === 'en' ? 'en' : 'he');
  const [locale, setLocale] = useState<StaffLocale>(initial);
  const other: StaffLocale | null = data.event.locales.some((l) => l !== locale)
    ? locale === 'he'
      ? 'en'
      : 'he'
    : null;
  return (
    <DayTextProvider locale={locale}>
      <StationBody data={data} token={token} other={other} onLocale={setLocale} brand={brand} />
    </DayTextProvider>
  );
}

type Done = { checkinId: string; party: Party };

function StationBody({
  data,
  token,
  other,
  onLocale,
  brand,
}: {
  data: StationPageData;
  token: string;
  other: StaffLocale | null;
  onLocale(l: StaffLocale): void;
  brand: string;
}) {
  const { t, locale, plural, number, date } = useDayText();
  const s = t.station;
  // the hosts' names in the station's language when the invitation has it, else in its own
  const titled = data.event.titles[locale];
  const title = titled || data.event.title;
  const [totals, setTotals] = useState<Totals>(data.totals);
  const [recent, setRecent] = useState<RecentCheckin[]>(data.recent);
  const [realtime, setRealtime] = useState<RealtimeInfo | null>(data.realtime);
  const [gone, setGone] = useState(false);
  const [online, setOnline] = useState(true);
  const [notice, setNotice] = useState<{ text: string; tone: 'danger' | 'muted' } | null>(null);
  const [party, setParty] = useState<Party | null>(null);
  const [count, setCount] = useState(1);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [scanning, setScanning] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Party[] | null>(null);
  const [station, setStation] = useState(s.nameDefault);
  const [renaming, setRenaming] = useState(false);
  const nameKey = `badook-station:${data.slug}`;

  // this device's station name
  useEffect(() => {
    try {
      const saved = localStorage.getItem(nameKey);
      if (saved) setStation(saved);
    } catch {
      // private mode: the default name
    }
  }, [nameKey]);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine);
    on();
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
    };
  }, []);

  /** `what` says what didn't happen ("not checked in") before the reason. */
  const fail = useCallback(
    (status: number, what?: string) => {
      if (status === 404) return setGone(true);
      const why = status === 429 ? s.rate : status === 0 ? s.offline : s.failed;
      setNotice({ text: what ? `${what} ${why}` : why, tone: 'danger' });
    },
    [s],
  );

  // the open card's family, for the live refresh; `changed` counts this station's own check-ins and
  // undos, so a refresh that started before one of them never puts the older family back
  const openRef = useRef<Party | null>(null);
  openRef.current = party;
  const changed = useRef(0);
  // the staff member set how many arrive now: a newer read of the family no longer changes it
  const countSet = useRef(false);

  /**
   * A family as the server just said: its row in the search results and, when its card is open, the
   * card — whose number arriving now follows it until the staff member sets one.
   */
  const showFamily = useCallback((fresh: Party) => {
    setResults((list) => withFamily(list, fresh));
    if (openRef.current?.unitId !== fresh.unitId) return;
    setParty((now) => (now?.unitId === fresh.unitId ? fresh : now));
    if (!countSet.current) setCount(arrivingDefault(fresh));
  }, []);

  /**
   * A family read again: another station may have checked them in (the card then warns before they
   * are counted twice) or undone it, or the host gave them another table. Dropped when this station
   * changed something since it was asked.
   */
  const reread = useCallback(
    async (family: Party) => {
      const q = openQuery(family);
      if (!q) return;
      const at = changed.current;
      const found = await stationApi<{ parties: Party[] }>('search', { t: token, q });
      const fresh = found.body?.ok ? found.body.parties.find((p) => p.unitId === family.unitId) : undefined;
      if (!fresh || at !== changed.current) return;
      showFamily(fresh);
    },
    [token, showFamily],
  );

  // ── the hall's numbers and the latest arrivals (live) ──
  const refresh = useCallback(async () => {
    const res = await stationApi<StationState>('station', { t: token });
    if (res.status === 404) return setGone(true);
    if (!res.body?.ok) return;
    setTotals(res.body.totals);
    setRecent(res.body.recent);
    setRealtime(res.body.realtime);
    // the family whose card is open, again
    const open = openRef.current;
    if (open) await reread(open);
  }, [token, reread]);
  const live = useLiveRefresh(gone ? null : realtime, () => void refresh(), EVENT_DAY.pollStationMs);

  // ── a family's card ──
  const openParty = (p: Party) => {
    changed.current++;
    countSet.current = false;
    setParty(p);
    setDone(null);
    setCount(arrivingDefault(p));
    setNotice(null);
  };
  const setArriving = (next: (n: number) => number) => {
    countSet.current = true;
    setCount(next);
  };
  const lastCode = useRef<{ code: string; at: number } | null>(null);
  const onScan = useCallback(
    async (text: string) => {
      const code = codeFromScan(text);
      const now = Date.now();
      if (!code) {
        setNotice({ text: s.notACode, tone: 'danger' });
        return;
      }
      // the same guest still in front of the camera
      if (lastCode.current?.code === code && now - lastCode.current.at < EVENT_DAY.rescanMs) return;
      lastCode.current = { code, at: now };
      navigator.vibrate?.(40);
      const res = await stationApi<PartyAnswer>('find', { t: token, code });
      if (res.body?.ok) {
        setScanning(false);
        openParty(res.body.party);
      } else if (res.body?.code === 'unknown_code') setNotice({ text: s.unknownCode, tone: 'danger' });
      else fail(res.status);
    },
    [token, s, fail],
  );

  // ── search ──
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults(null);
      return;
    }
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await stationApi<{ parties: Party[] }>('search', { t: token, q }, ctl.signal);
        if (res.body?.ok) setResults(res.body.parties);
        else fail(res.status);
      } catch {
        // a newer query took its place
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [query, token, fail]);

  const checkIn = async () => {
    if (!party || busy) return;
    setBusy(true);
    // an earlier failure's message goes; a new one is said again
    setNotice(null);
    changed.current++;
    const id = crypto.randomUUID();
    const res = await stationApi<ArriveAnswer>('arrive', {
      t: token,
      id,
      unitId: party.unitId,
      count,
      station,
    });
    setBusy(false);
    if (!res.body?.ok) return fail(res.status, s.notCheckedIn);
    navigator.vibrate?.([30, 40, 30]);
    setDone({ checkinId: res.body.checkinId, party: res.body.party });
    setParty(res.body.party);
    setTotals(res.body.totals);
    const after = res.body.party;
    setResults((list) => withFamily(list, after));
    void refresh();
  };
  const undo = async (checkinId: string) => {
    setNotice(null);
    changed.current++;
    const res = await stationApi<{ party: Party; totals: Totals }>('undo', { t: token, id: checkinId });
    if (!res.body?.ok) return fail(res.status, s.notUndone);
    setTotals(res.body.totals);
    // the family's row in the results too, and its card when open (from the welcome, the card's own
    // list or the latest arrivals)
    showFamily(res.body.party);
    setDone(null);
    setNotice({ text: s.undone, tone: 'muted' });
    void refresh();
  };
  const closeCard = () => {
    setParty(null);
    setDone(null);
  };

  const saveName = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get('station') ?? '')
      .trim()
      .slice(0, EVENT_DAY.stationNameLength);
    const name = value || s.nameDefault;
    setStation(name);
    setRenaming(false);
    try {
      localStorage.setItem(nameKey, name);
    } catch {
      // private mode: for this visit only
    }
  };

  if (gone)
    return (
      <main className="grid min-h-dvh place-items-center bg-canvas px-6" data-testid="station-gone">
        <div className="max-w-[420px] text-center">
          <h1 className="text-[20px] font-bold">{s.gone.title}</h1>
          <p className="mt-2 text-[14px] text-muted">{s.gone.body}</p>
        </div>
      </main>
    );

  const pct = totals.expected ? Math.min(100, Math.round((totals.arrived / totals.expected) * 100)) : 0;
  const noticeLine = notice ? (
    <p
      role={notice.tone === 'danger' ? 'alert' : 'status'}
      className={`mt-3 rounded-[12px] px-3 py-2 text-[13.5px] ${notice.tone === 'danger' ? 'bg-danger-bg text-danger' : 'bg-subtle text-ink'}`}
      data-testid="station-notice"
    >
      {notice.text}
    </p>
  ) : null;
  const zone = knownZone(data.timezone);
  const timeOf = (at: string) => date(at, { hour: '2-digit', minute: '2-digit', timeZone: zone });
  const stationLabel = (name: string) => (name === 'host' ? s.host : name);

  return (
    <main className="min-h-dvh bg-canvas pb-[max(24px,env(safe-area-inset-bottom))]" data-testid="station">
      <div className="mx-auto w-full max-w-[640px] px-4 pt-[max(14px,env(safe-area-inset-top))]">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">{s.eyebrow}</p>
            <h1 className="truncate text-[18px] font-bold" lang={titled ? locale : data.event.defaultLocale}>
              <bdi>{title}</bdi>
            </h1>
            <p
              className={`mt-0.5 inline-flex items-center gap-1.5 text-[12px] font-medium ${live === 'live' ? 'text-success' : 'text-muted'}`}
              data-testid="station-live"
              data-state={live}
            >
              <span
                aria-hidden
                className={`size-2 rounded-full ${live === 'live' ? 'bg-success' : 'bg-faint'}`}
              />
              {live === 'live' ? s.live : s.polling}
            </p>
          </div>
          {other ? (
            <button
              type="button"
              onClick={() => onLocale(other)}
              lang={other}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[13px] font-semibold"
            >
              <Globe aria-hidden className="size-4" />
              {t.otherLanguage}
            </button>
          ) : null}
        </header>

        {!online ? (
          <p
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-[12px] bg-warning-bg px-3 py-2 text-[13px] text-warning"
          >
            <WifiOff aria-hidden className="size-4 shrink-0" />
            {s.offline}
          </p>
        ) : null}

        <section className="mt-4 rounded-[18px] border border-line bg-surface p-4" aria-live="polite">
          <p className="text-[22px] font-bold" data-testid="station-arrived">
            {fill(s.arrived, { arrived: number(totals.arrived), expected: number(totals.expected) })}
          </p>
          <div
            className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#dcfce7]"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={totals.expected}
            aria-valuenow={totals.arrived}
            aria-label={fill(s.arrived, {
              arrived: number(totals.arrived),
              expected: number(totals.expected),
            })}
          >
            <div
              className="h-full rounded-full bg-[#15803d] transition-[width] duration-500 motion-reduce:transition-none"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="mt-1.5 text-[13px] text-muted">
            {plural(s.parties, totals.arrivedParties, { total: number(totals.parties) })}
          </p>
        </section>

        {scanning ? (
          <ScanPanel onText={(text) => void onScan(text)} onClose={() => setScanning(false)} />
        ) : (
          <div className="mt-4">
            <Button
              size="lg"
              className="h-14 w-full text-[16px]"
              icon={<Camera />}
              onClick={() => {
                setNotice(null);
                setScanning(true);
              }}
              data-testid="station-scan"
            >
              {s.scan}
            </Button>
            <p className="mt-1.5 text-center text-[12.5px] text-muted">{s.scanHint}</p>
          </div>
        )}
        {/* with a family's card open, the card says it (this part of the page is behind it) */}
        {party ? null : noticeLine}

        <section className="mt-5" aria-labelledby="station-search">
          <label id="station-search" htmlFor="station-q" className="text-[14px] font-bold">
            {s.search}
          </label>
          <div className="relative mt-1.5">
            <Search
              aria-hidden
              className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
            />
            <input
              id="station-q"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={s.searchPlaceholder}
              autoComplete="off"
              enterKeyHint="search"
              className="h-12 w-full rounded-[12px] border border-line bg-surface ps-9 pe-3 text-[16px] focus:border-ink focus:shadow-ring focus:outline-hidden"
              data-testid="station-search"
            />
          </div>
          {results ? (
            results.length ? (
              <ul
                className="mt-2 divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-surface"
                data-testid="station-results"
              >
                {results.map((p) => (
                  <li key={p.unitId}>
                    <button
                      type="button"
                      onClick={() => {
                        openParty(p);
                        // the row may be older than what another station did since: read it again
                        void reread(p);
                      }}
                      className="flex w-full items-center gap-3 px-3.5 py-3 text-start hover:bg-subtle"
                      data-party={p.name}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold">
                          <bdi>{p.name}</bdi>
                          {p.phoneTail ? (
                            <span className="ms-1.5 text-[12px] font-normal text-muted" dir="ltr">
                              ··{p.phoneTail}
                            </span>
                          ) : null}
                        </span>
                        <span className="block text-[12.5px] text-muted">
                          {p.table ? fill(s.table, { number: p.table.number }) : s.noTable} ·{' '}
                          {plural(s.expected, p.seats)}
                          {p.arrived ? ` · ${plural(s.arrivedSoFar, p.arrived)}` : ''}
                        </span>
                      </span>
                      {p.arrived >= p.seats && p.seats > 0 ? (
                        <CircleCheck aria-hidden className="size-5 shrink-0 text-success" />
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[13px] text-muted">{s.noResults}</p>
            )
          ) : null}
        </section>

        <section className="mt-6" aria-labelledby="station-recent">
          <h2 id="station-recent" className="text-[14px] font-bold">
            {s.recent}
          </h2>
          {recent.length ? (
            <ul
              className="mt-2 divide-y divide-line overflow-hidden rounded-[14px] border border-line bg-surface"
              data-testid="station-recent"
            >
              {recent.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-3.5 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">
                      <bdi>{r.name}</bdi> <span className="font-normal text-muted">· {number(r.count)}</span>
                    </span>
                    <span className="block text-[12px] text-muted">
                      {withName(
                        (station) => fill(s.at, { time: timeOf(r.at), station }),
                        stationLabel(r.station),
                      )}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void undo(r.id)}
                    aria-label={fill(s.undoOne, { name: r.name })}
                    className="inline-flex h-9 items-center gap-1 rounded-full px-3 text-[13px] font-semibold text-muted hover:bg-subtle hover:text-ink"
                  >
                    <Undo2 aria-hidden className="icon-dir size-4" />
                    {s.undo}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-[13px] text-muted">{s.recentEmpty}</p>
          )}
        </section>

        <section className="mt-6 rounded-[14px] border border-line bg-surface p-3.5">
          {renaming ? (
            <form onSubmit={saveName} className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-[13px] font-semibold">
                {s.name}
                <input
                  name="station"
                  defaultValue={station}
                  maxLength={EVENT_DAY.stationNameLength}
                  className="mt-1 h-11 w-full rounded-[10px] border border-line px-3 text-[15px] font-normal"
                  autoFocus
                />
              </label>
              <Button type="submit">{s.save}</Button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-[13px]">
                <span className="text-muted">{s.name}: </span>
                <bdi className="font-semibold" data-testid="station-name">
                  {station}
                </bdi>
              </p>
              <button
                type="button"
                onClick={() => setRenaming(true)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-muted hover:bg-subtle hover:text-ink"
              >
                <PencilLine aria-hidden className="size-4" />
                {s.rename}
              </button>
            </div>
          )}
          <p className="mt-1 text-[12px] text-muted">{s.nameHelp}</p>
        </section>
      </div>

      {/* whose system this is: Badook, with the way to its site and to Badook Events */}
      <footer className="mx-auto mt-8 w-full max-w-[640px] px-4 text-center" data-testid="station-brand-card">
        <div className="rounded-[22px] border border-line bg-surface px-5 pt-5 pb-4">
          <a
            href="/"
            target="_blank"
            rel="noopener"
            data-testid="station-brand"
            className="inline-flex flex-col items-center gap-1.5 rounded-[14px] px-3 py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            <BrandLogo label={brand} className="text-[20px]" />
            <span className="text-[13.5px] font-bold">{fill(t.footer.made, { brand })}</span>
          </a>
          <p className="mt-0.5 text-[12.5px] text-muted">{t.footer.site}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <a
              href="/"
              target="_blank"
              rel="noopener"
              data-testid="station-brand-site"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink px-5 text-[14px] font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              {fill(t.footer.visit, { brand })}
              {locale === 'he' ? (
                <ArrowLeft aria-hidden className="size-4" />
              ) : (
                <ArrowRight aria-hidden className="size-4" />
              )}
            </a>
            <a
              href={BADOOK_EVENTS_URL}
              target="_blank"
              rel="noopener"
              data-testid="station-brand-events"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-line bg-canvas px-5 text-[14px] font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            >
              <MapPin aria-hidden className="size-4 text-[#e0532b]" />
              {t.footer.events}
            </a>
          </div>
          <p className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px] text-muted">
            <a href="/privacy" target="_blank" rel="noopener" className="underline">
              {t.footer.privacy}
            </a>
            <a href="/accessibility" target="_blank" rel="noopener" className="underline">
              {t.footer.accessibility}
            </a>
          </p>
        </div>
      </footer>

      {party ? (
        <Dialog
          open
          onOpenChange={(open) => !open && closeCard()}
          title={<bdi>{party.name}</bdi>}
          description={party.people.length ? party.people.join(' · ') : undefined}
          closeLabel={s.close}
          className="max-w-[440px]"
        >
          <div data-testid="party-card">
            {done ? (
              <div className="day-pop text-center" data-testid="party-done">
                <CircleCheck aria-hidden className="mx-auto size-12 text-success" />
                <p className="mt-2 text-[20px] font-bold">{s.welcome}</p>
                <p className="mt-1 text-[34px] font-extrabold" data-testid="party-done-table">
                  {done.party.table ? fill(s.welcomeTable, { number: done.party.table.number }) : ''}
                </p>
                {!done.party.table ? <p className="text-[14px] text-warning">{s.welcomeNoTable}</p> : null}
                {noticeLine}
                <div className="mt-5 flex gap-2">
                  <Button
                    variant="secondary"
                    icon={<Undo2 className="icon-dir" />}
                    onClick={() => void undo(done.checkinId)}
                    className="flex-1"
                  >
                    {s.undo}
                  </Button>
                  <Button
                    className="flex-1"
                    onClick={() => {
                      closeCard();
                      setQuery('');
                      setScanning(true);
                    }}
                    data-testid="party-next"
                  >
                    {s.next}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-3 rounded-[14px] bg-subtle px-4 py-3">
                  <p className="text-[26px] font-extrabold" data-testid="party-table">
                    {party.table ? fill(s.table, { number: party.table.number }) : s.noTable}
                  </p>
                  {party.table?.label ? (
                    <p className="truncate text-[13px] text-muted">
                      <bdi>{party.table.label}</bdi>
                    </p>
                  ) : null}
                </div>
                <p className="mt-2 text-[13px] text-muted">
                  {plural(s.expected, party.seats)}
                  {/* only the digits read left to right: the separator stays between them and the seats */}
                  {party.phoneTail ? (
                    <>
                      {' · '}
                      <span dir="ltr">··{party.phoneTail}</span>
                    </>
                  ) : null}
                </p>
                {party.status !== 'confirmed' ? (
                  <p className="mt-1 text-[13px] font-semibold text-warning">
                    {party.status === 'declined' ? s.declined : s.notReplied}
                  </p>
                ) : null}
                {party.checkins.length ? (
                  <ul className="mt-2 text-[13px]" data-testid="party-arrivals">
                    {party.checkins.map((c) => (
                      <li key={c.id} className="flex items-center justify-between gap-2 py-0.5">
                        <span>
                          <span className="font-semibold text-success">
                            {plural(s.arrivedSoFar, c.count)}
                          </span>{' '}
                          <span className="text-muted">
                            ({fill(s.at, { time: timeOf(c.at), station: stationLabel(c.station) })})
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void undo(c.id)}
                          className="text-[12.5px] font-semibold text-muted underline"
                        >
                          {s.undo}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {party.seats > 0 && party.arrived >= party.seats ? (
                  <p className="mt-2 text-[13px] font-semibold text-success" data-testid="party-all-here">
                    {s.allHere}
                  </p>
                ) : null}
                <div className="mt-4 flex items-center justify-between gap-3">
                  <span className="text-[14px] font-semibold">{s.arrivingNow}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={s.less}
                      onClick={() => setArriving((n) => Math.max(1, n - 1))}
                      disabled={count <= 1}
                      className="grid size-11 place-items-center rounded-full border border-line bg-surface disabled:opacity-40"
                    >
                      <Minus aria-hidden className="size-5" />
                    </button>
                    <output
                      className="w-10 text-center text-[22px] font-bold tabular-nums"
                      data-testid="party-count"
                      aria-live="polite"
                    >
                      {count}
                    </output>
                    <button
                      type="button"
                      aria-label={s.more}
                      onClick={() => setArriving((n) => Math.min(EVENT_DAY.maxCount, n + 1))}
                      className="grid size-11 place-items-center rounded-full border border-line bg-surface"
                    >
                      <Plus aria-hidden className="size-5" />
                    </button>
                  </div>
                </div>
                {party.seats > 0 && party.arrived + count > party.seats ? (
                  <p
                    className="mt-3 rounded-[12px] bg-warning-bg px-3 py-2 text-[13px] font-semibold text-warning"
                    role="status"
                    data-testid="party-over"
                  >
                    {plural(s.over, party.seats)}
                  </p>
                ) : null}
                {noticeLine}
                <Button
                  size="lg"
                  className="mt-4 h-13 w-full text-[16px]"
                  onClick={() => void checkIn()}
                  disabled={busy}
                  data-testid="party-checkin"
                >
                  {plural(s.checkIn, count)}
                </Button>
              </>
            )}
          </div>
        </Dialog>
      ) : null}
    </main>
  );
}

/**
 * What the station searches for to read an open card's family again: its name as the search reads
 * names (spaces folded, at most 60 characters); null when too short to search.
 */
export function openQuery(party: Pick<Party, 'name'>): string | null {
  const q = party.name.trim().replace(/\s+/g, ' ').slice(0, 60);
  return q.length >= 2 ? q : null;
}

/** How many a family's card offers to check in: those of them still to come, at least one. */
export function arrivingDefault(party: Pick<Party, 'seats' | 'arrived'>): number {
  return Math.max(1, party.seats - party.arrived);
}

/** The search results with one family as just read (the others as they were). */
export function withFamily(list: Party[] | null, family: Party): Party[] | null {
  return list?.map((p) => (p.unitId === family.unitId ? family : p)) ?? null;
}

/** The camera, reading codes until closed. */
function ScanPanel({ onText, onClose }: { onText(text: string): void; onClose(): void }) {
  const { t } = useDayText();
  const s = t.station;
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<ScanError | null>(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  useEffect(() => {
    let scanner: Scanner | null = null;
    let live = true;
    void startScanner(
      video.current!,
      (text) => onTextRef.current(text),
      (e) => live && setError(e),
    ).then((sc) => {
      if (live) scanner = sc;
      else sc.stop();
    });
    return () => {
      live = false;
      scanner?.stop();
    };
  }, []);
  return (
    <section
      className="mt-4 overflow-hidden rounded-[18px] bg-inverse text-white"
      data-testid="station-camera"
    >
      <div className="relative aspect-[4/3] w-full">
        <video
          ref={video}
          className="absolute inset-0 size-full object-cover"
          playsInline
          muted
          aria-hidden
        />
        <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="size-[58%] rounded-[18px] border-[3px] border-white/85 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <p className="text-[13px]" role="status">
          {error === 'denied'
            ? s.cameraDenied
            : error === 'unavailable'
              ? s.cameraUnavailable
              : error === 'failed'
                ? s.scanLoadFailed
                : s.scanning}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-[13.5px] font-semibold"
          data-testid="station-camera-close"
        >
          <X aria-hidden className="size-4" />
          {s.stopScan}
        </button>
      </div>
    </section>
  );
}
