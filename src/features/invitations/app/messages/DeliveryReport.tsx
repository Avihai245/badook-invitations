'use client';

import { HelpCircle, MessageCircle, Send } from 'lucide-react';
import { useMemo } from 'react';
import { Badge, Card } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { Locale } from '@/features/invitations/contracts/types';
import { asksReply, renderMessage, type EventValues, type MessageKind } from '@/features/whatsapp/catalog';
import type { HistoryRow, ReplyRow } from '@/features/whatsapp/hub';

export type MissReason = 'retry' | 'notOnWhatsApp' | 'held' | 'optedOut' | 'late' | 'unknown' | 'other';

/** Why a message didn't reach its guest, from WhatsApp's error (or that it goes again later). */
export function missReason(r: Pick<HistoryRow, 'status' | 'error' | 'retryAt'>): MissReason | null {
  if (r.status === 'queued' && r.retryAt) return 'retry';
  if (r.status !== 'failed') return null;
  const e = r.error ?? '';
  // not a miss: the guest already had it or answered (a retry not needed)
  if (e === 'not_needed') return null;
  if (e.startsWith('131026')) return 'notOnWhatsApp';
  if (e.startsWith('131049')) return 'held';
  if (e.startsWith('131050') || e === 'opted_out') return 'optedOut';
  if (e === 'event_started') return 'late';
  if (e === 'timeout') return 'unknown';
  return 'other';
}

/** The latest message of each kind to each guest that didn't reach them (or waits to go again). */
export function missed(rows: readonly HistoryRow[]): (HistoryRow & { reason: MissReason })[] {
  const latest = new Map<string, HistoryRow>();
  for (const r of rows) {
    if (!r.guestId) continue;
    const key = `${r.guestId}:${r.kind}`;
    const seen = latest.get(key);
    if (!seen || seen.at < r.at) latest.set(key, r);
  }
  return [...latest.values()]
    .map((r) => ({ ...r, reason: missReason(r) }))
    .filter((r): r is HistoryRow & { reason: MissReason } => r.reason !== null)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
}

/** The messages the host can send from their own WhatsApp, and where their link leads. */
const OWN_LINK: Partial<Record<MessageKind, 'i' | 'way' | null>> = {
  invitation: 'i',
  reminder: 'i',
  event_update: 'i',
  event_reminder: 'way',
  thanks: null,
};

/**
 * The message as the host sends it from their own WhatsApp: the template's words without its last
 * line (it points at a button their message won't have), then the guest's personal link.
 */
export function ownMessage(
  r: Pick<HistoryRow, 'kind' | 'name' | 'token'>,
  locale: Locale,
  values: EventValues,
  origin: string,
  slug: string,
): string | null {
  if (!(r.kind in OWN_LINK)) return null;
  const link = OWN_LINK[r.kind];
  // the host's own message, not a template: the current words (as before), whichever template is set
  const body = renderMessage(r.kind, locale, (r.name ?? '').split(/\s+/)[0] ?? '', values, true).body;
  if (link === null) return body;
  if (!r.token) return null;
  const url =
    link === 'i'
      ? `${origin}/i/${slug}?g=${encodeURIComponent(r.token)}`
      : `${origin}/e/${slug}/way?g=${encodeURIComponent(r.token)}`;
  const lines = body.split('\n');
  return [...lines.slice(0, Math.max(1, lines.length - 1)), url].join('\n');
}

/** wa.me with the message written in (the phone without its plus). */
export const waLink = (phone: string, text: string) =>
  `https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;

/**
 * What the host needs to act on: who a message didn't reach and why (with the message ready to send
 * from their own WhatsApp — the only way to reach a guest WhatsApp held back twice), what guests wrote
 * to the system's number, and who tapped "not sure yet".
 */
export function DeliveryReport({
  history,
  replies,
  maybe,
  names,
  values,
  slug,
  locale,
  noRsvp = false,
}: {
  history: readonly HistoryRow[];
  replies: readonly ReplyRow[];
  maybe: readonly string[];
  /** guest id → name (who isn't sure yet) */
  names: Record<string, string>;
  values: Partial<Record<Locale, EventValues>>;
  slug: string;
  locale: Locale;
  /** the plan has no replies: no message that asks for one */
  noRsvp?: boolean;
}) {
  const { t, fmt, number, date, plural } = useUi();
  const w = t.waMessages.report;
  const rows = useMemo(() => missed(history), [history]);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const v = values[locale] ?? Object.values(values)[0];
  if (!rows.length && !replies.length && !maybe.length) return null;
  return (
    <Card
      id="delivery-report"
      padding="none"
      className="scroll-mt-20 overflow-hidden"
      data-testid="delivery-report"
    >
      {rows.length ? (
        <section className="flex flex-col">
          <div className="flex flex-col gap-1 border-b border-line p-4">
            <h2 className="text-[15px] font-bold">{w.title}</h2>
            <p className="text-[13px] text-muted">
              {plural(w.summary, rows.length, { n: number(rows.length) })} {w.intro}
            </p>
          </div>
          <ul className="divide-y divide-line">
            {rows.map((r) => {
              const text =
                v && r.phone && r.reason !== 'optedOut' && !(noRsvp && asksReply(r.kind))
                  ? ownMessage(r, locale, v, origin, slug)
                  : null;
              return (
                <li
                  key={`${r.kind}-${r.id}`}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-[13px]"
                >
                  <span className="min-w-0 flex-1 basis-[140px] truncate font-semibold">{r.name ?? '—'}</span>
                  <span className="text-muted">{t.waMessages.kinds[r.kind]}</span>
                  <Badge variant={r.reason === 'retry' ? 'warning' : 'danger'}>
                    {r.reason === 'retry' && r.retryAt
                      ? fmt(w.reasons.retry, {
                          at: date(r.retryAt, { weekday: 'short', hour: '2-digit', minute: '2-digit' }),
                        })
                      : w.reasons[r.reason]}
                  </Badge>
                  {text && r.phone && r.reason !== 'retry' ? (
                    <a
                      href={waLink(r.phone, text)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[12.5px] font-semibold hover:bg-ink/5"
                    >
                      <Send aria-hidden className="size-3.5" />
                      {w.sendOwn}
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {maybe.length ? (
        <section className="flex flex-col gap-1 border-t border-line p-4 first:border-t-0">
          <h2 className="flex items-center gap-1.5 text-[15px] font-bold">
            <HelpCircle aria-hidden className="size-4" />
            {plural(w.maybe, maybe.length, { n: number(maybe.length) })}
          </h2>
          <p className="text-[13px] text-muted">
            {maybe.map((id) => names[id] ?? '—').join(', ')} · {w.maybeHint}
          </p>
        </section>
      ) : null}
      {replies.length ? (
        <section className="flex flex-col border-t border-line first:border-t-0">
          <div className="flex flex-col gap-1 p-4">
            <h2 className="flex items-center gap-1.5 text-[15px] font-bold">
              <MessageCircle aria-hidden className="size-4" />
              {w.replies}
            </h2>
            <p className="text-[13px] text-muted">{w.repliesHint}</p>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {replies.slice(0, 50).map((r) => (
              <li key={r.id} className="flex flex-col gap-0.5 px-4 py-2.5 text-[13px]">
                <span className="flex flex-wrap items-center gap-x-2">
                  <span className="font-semibold">{r.name ?? r.phone}</span>
                  <span className="text-muted tabular-nums">
                    {date(r.at, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  </span>
                  {r.kind === 'button' ? <Badge variant="info">{w.tapped}</Badge> : null}
                </span>
                <span className="break-words whitespace-pre-wrap">
                  {r.kind === 'other' ? w.attachment : (r.body ?? '')}
                </span>
                {r.kind === 'text' ? (
                  <a
                    href={waLink(r.phone, '')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[12.5px] font-semibold text-[#027eb5]"
                  >
                    {w.answerOwn}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Card>
  );
}
