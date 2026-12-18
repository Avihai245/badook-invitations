'use client';

import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { fmt, intlLocale, plural, uiDir, type PluralEntry, type UiLocale } from '@/lib/i18n/app';
import { formatRelative } from '@/lib/i18n/relative-time';
import { useLiveRefresh, type LiveStatus } from '@/lib/live/client';
import type { RealtimeInfo } from '@/lib/live/types';
import { adminDict, type AdminDict } from '../i18n';
import type { Permission, StaffRole } from '../permissions';
import { formatDateTime, formatMoney } from './formats';

/**
 * The admin console's client side: its strings in the UI language, number, money and date formats,
 * the signed-in staff member (what the screens may offer — the server checks every action again), and
 * the live connection that refreshes the page when something changes.
 */

export interface AdminStaffView {
  email: string;
  role: StaffRole;
  permissions: Permission[];
}

interface AdminUiValue {
  locale: UiLocale;
  dir: 'rtl' | 'ltr';
  t: AdminDict;
  fmt: typeof fmt;
  plural(entry: PluralEntry, n: number, vars?: Record<string, string | number>): string;
  number(n: number, options?: Intl.NumberFormatOptions): string;
  /** shekels unless said otherwise, always to the agora: ₪39.20, ₪3,252.40 */
  money(n: number, currency?: string): string;
  date(value: Date | string | number, options?: Intl.DateTimeFormatOptions): string;
  /** "13 Dec, 14:05"; with the year when it isn't this year */
  dateTime(value: Date | string | number): string;
  /** "5 minutes ago" */
  relative(value: Date | string | number, now?: number): string;
  staff: AdminStaffView;
  can(perm: Permission): boolean;
  live: AdminLiveStatus;
  /** this page gave the live channel a new name: it listens on the new one (the others keep the old) */
  followChannel(): void;
}

/**
 * What a console page says about following the system: its connection's state, or `stale` — an owner
 * gave the live channel a new name since the page opened, so it hears nothing until loaded again.
 */
export type AdminLiveStatus = LiveStatus | 'stale';

const AdminUiContext = createContext<AdminUiValue | null>(null);

/** The console refreshes at most this often, however busy the system is (each refresh asks again). */
export const ADMIN_REFRESH_MIN_MS = 4_000;
/** While the live connection is down: a check every minute. */
export const ADMIN_POLL_MS = 60_000;

const channelKey = (info: RealtimeInfo | null) => (info ? `${info.url}|${info.key}|${info.channel}` : '');

export function AdminUiProvider({
  locale,
  staff,
  realtime,
  children,
}: {
  locale: UiLocale;
  staff: AdminStaffView;
  realtime: RealtimeInfo | null;
  children: ReactNode;
}) {
  const router = useRouter();
  const last = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refresh = useCallback(() => {
    if (timer.current) return;
    const wait = Math.max(0, last.current + ADMIN_REFRESH_MIN_MS - Date.now());
    timer.current = setTimeout(() => {
      timer.current = null;
      last.current = Date.now();
      router.refresh();
    }, wait);
  }, [router]);
  // The page listens on the channel it was opened with. Every refresh hands it the channel's current
  // name, but after an owner renamed it (system page: "a new name") the pages opened before must stop
  // hearing until they are loaded again (a laptop lost with the console open) — only the page that
  // renamed it follows. One opened without a channel (Realtime down for a moment) takes the first.
  const [listening, setListening] = useState(realtime);
  const [follow, setFollow] = useState(false);
  if (channelKey(realtime) !== channelKey(listening) && (!listening || follow)) {
    setListening(realtime);
    setFollow(false);
  }
  const followChannel = useCallback(() => setFollow(true), []);
  const socket = useLiveRefresh(listening, refresh, ADMIN_POLL_MS);
  // however well connected, a page still on the old name hears nothing more: it says so (the server
  // named the current channel on a refresh or a move to another console page)
  const live: AdminLiveStatus =
    listening && realtime && channelKey(realtime) !== channelKey(listening) ? 'stale' : socket;

  const value = useMemo<AdminUiValue>(() => {
    const intl = intlLocale(locale);
    const numbers = new Intl.NumberFormat(intl);
    const rtf = new Intl.RelativeTimeFormat(intl, { numeric: 'auto' });
    const toDate = (value: Date | string | number) =>
      typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(`${value}T12:00:00Z`)
        : new Date(value);
    return {
      locale,
      dir: uiDir(locale),
      t: adminDict(locale),
      fmt,
      // {n} as the console writes numbers: 10,000, not 10000
      plural: (entry, n, vars) => plural(locale, entry, n, { n: numbers.format(n), ...vars }),
      number: (n, options) => (options ? new Intl.NumberFormat(intl, options).format(n) : numbers.format(n)),
      money: (n, currency) => formatMoney(intl, n, currency),
      date: (value, options = { day: 'numeric', month: 'short', year: 'numeric' }) =>
        new Intl.DateTimeFormat(intl, { timeZone: 'Asia/Jerusalem', ...options }).format(toDate(value)),
      dateTime: (value) => formatDateTime(intl, toDate(value)),
      relative: (value, now = Date.now()) => {
        const s = Math.round((toDate(value).getTime() - now) / 1000);
        const abs = Math.abs(s);
        if (abs < 60) return formatRelative(rtf, s, 'second');
        if (abs < 3600) return formatRelative(rtf, Math.round(s / 60), 'minute');
        if (abs < 86400) return formatRelative(rtf, Math.round(s / 3600), 'hour');
        if (abs < 86400 * 30) return formatRelative(rtf, Math.round(s / 86400), 'day');
        return new Intl.DateTimeFormat(intl, {
          timeZone: 'Asia/Jerusalem',
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }).format(toDate(value));
      },
      staff,
      can: (perm) => staff.permissions.includes(perm),
      live,
      followChannel,
    };
  }, [locale, staff, live, followChannel]);
  return <AdminUiContext.Provider value={value}>{children}</AdminUiContext.Provider>;
}

export function useAdminUi(): AdminUiValue {
  const value = useContext(AdminUiContext);
  if (!value) throw new Error('useAdminUi() outside <AdminUiProvider>');
  return value;
}
