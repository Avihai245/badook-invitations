'use client';

import { Check, Heart, Images } from 'lucide-react';
import type { RefObject } from 'react';
import { Badge, Button, Card, Dialog } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { MemoriesEvent } from './memories';
import type { MemoriesView } from './server/memories';

/** The events whose galleries would stay: their names, dates and how much is in them. */
function Events({ events }: { events: MemoriesEvent[] }) {
  const { t, fmt, number, date } = useUi();
  const m = t.billing.memories;
  const shown = events.slice(0, 3);
  return (
    <ul className="flex flex-col gap-2" data-testid="memories-events">
      {shown.map((e) => (
        <li key={e.id} className="flex items-center gap-3 rounded-btn bg-brand-soft px-3.5 py-2.5">
          <Images aria-hidden className="size-5 shrink-0 text-brand" />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{e.title || m.untitled}</p>
            <p className="text-[13px] text-muted">
              {date(`${e.date}T12:00:00Z`, { day: 'numeric', month: 'long', year: 'numeric' })}
              {' · '}
              {e.items === 1 ? m.item : fmt(m.items, { n: number(e.items) })}
            </p>
          </div>
        </li>
      ))}
      {events.length > shown.length ? (
        <li className="text-[13px] text-muted">{fmt(m.more, { n: number(events.length - shown.length) })}</li>
      ) : null}
    </ul>
  );
}

function Points() {
  const { t } = useUi();
  return (
    <ul className="grid gap-1.5 text-[14px]">
      {t.billing.memories.points.map((p) => (
        <li key={p} className="flex items-start gap-2">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
          <span className="min-w-0">{p}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Canceling a plan after the event: the cancellation as always, one press away, and beside it the offer to
 * keep the memories. Both choices are in plain sight and neither is chosen in advance.
 */
export function CancelWithMemories({
  memories,
  price,
  ends,
  busy,
  returnFocus,
  onKeep,
  onCancel,
  onClose,
}: {
  memories: MemoriesView;
  /** as shown, with its currency */
  price: string;
  /** when the plan ends */
  ends: string;
  busy: boolean;
  returnFocus?: RefObject<HTMLElement | null>;
  onKeep: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const { t, fmt } = useUi();
  const m = t.billing.memories;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      returnFocus={returnFocus}
      title={m.title}
      description={fmt(m.body, { date: ends })}
      closeLabel={t.common.close}
      className="max-w-[540px]"
      footer={
        <>
          <Button variant="secondary" loading={busy} onClick={onCancel}>
            {m.decline}
          </Button>
          <Button icon={<Heart />} disabled={busy} onClick={onKeep}>
            {fmt(m.keep, { price })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-testid="memories-offer">
        <Events events={memories.offer?.events ?? []} />
        <Points />
        <p className="text-[13px] text-muted">{fmt(m.either, { date: ends })}</p>
      </div>
    </Dialog>
  );
}

/** On the billing screen: the memories being kept, or (a plan already canceled) the offer to keep them. */
export function MemoriesCard({
  memories,
  price,
  paying,
  busy,
  disabled,
  ends,
  onKeep,
  onStop,
}: {
  memories: MemoriesView;
  price: string;
  /** what the running one costs, as shown */
  paying: string;
  busy: boolean;
  disabled: boolean;
  /** the canceled plan's last day, while it is still in force */
  ends: string | null;
  onKeep: () => void;
  onStop: () => void;
}) {
  const { t, fmt, date } = useUi();
  const m = t.billing.memories;
  const s = memories.subscription;
  const { offer } = memories;
  if (!s && !offer) return null;
  const until = s ? date(s.renewsAt, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const running = s && s.status !== 'canceled';
  return (
    <Card padding="md" className="mt-4" data-testid="memories-card">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-[18px] font-bold">
            <Heart aria-hidden className="size-5 text-brand" />
            {s ? m.name : m.cardTitle}
            {s?.status === 'past_due' ? (
              <Badge variant="danger">{t.billing.history.statuses.failed}</Badge>
            ) : s?.status === 'canceled' ? (
              <Badge variant="warning">{t.billing.history.statuses.canceled}</Badge>
            ) : null}
          </p>
          <p className="mt-1 max-w-[68ch] text-[14px] text-muted">
            {running
              ? s.status === 'past_due'
                ? m.pastDue
                : fmt(m.active, { price: paying, date: until })
              : s
                ? fmt(m.canceled, { date: until })
                : ends
                  ? fmt(m.body, { date: ends })
                  : m.closed}
          </p>
        </div>
        {running ? (
          <Button variant="ghost" data-opener="memories-stop" disabled={disabled} onClick={onStop}>
            {m.stop}
          </Button>
        ) : offer ? (
          <Button icon={<Heart />} data-opener="memories" loading={busy} disabled={disabled} onClick={onKeep}>
            {fmt(m.keep, { price })}
          </Button>
        ) : null}
      </div>
      {!s && offer ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <Events events={offer.events} />
          <Points />
        </div>
      ) : null}
    </Card>
  );
}
