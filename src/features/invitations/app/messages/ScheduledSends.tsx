'use client';

import { CalendarClock, X } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Card, Checkbox, Dialog, useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import type { MessageKind } from '@/features/whatsapp/catalog';
import type { HubData } from '@/features/whatsapp/hub';
import type { ScheduledSend } from '@/features/whatsapp/scheduled-db';
import { hostApi, loginUrl } from '../api';
import { whatsappReach } from '../../lib/guest-list';
import { wasSent } from '../../lib/guest-status';
import type { GuestRecord, GuestsPageData } from '../../server/guests';

/**
 * "Send later" on the send tab: the confirmation (what, to how many, when — credits are taken when it
 * goes), and the list of what's set for later, each cancellable until it goes.
 */

export function ScheduleSendDialog({
  data,
  kind,
  chosen,
  at,
  timeZone,
  onClose,
  onDone,
}: {
  data: GuestsPageData;
  kind: MessageKind;
  chosen: GuestRecord[];
  /** the moment, as an ISO instant */
  at: string;
  timeZone: string;
  onClose: () => void;
  onDone: (sends: ScheduledSend[]) => void;
}) {
  const { t, fmt, plural, number, date } = useUi();
  const w = t.waMessages;
  const m = w.manual;
  const { toast } = useToast();
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resend, setResend] = useState(false);
  const reachable = chosen.filter((g) => whatsappReach(g) === 'ok');
  // who it won't go to, said now (not discovered when it runs): guests who already have the
  // invitation (unless sent again), and — for the RSVP reminder — guests who already answered
  const received = kind === 'invitation' ? reachable.filter((g) => wasSent(g) || !!g.response) : [];
  const answered = kind === 'reminder' ? reachable.filter((g) => !!g.response) : [];
  const recipients = reachable.filter((g) => !answered.includes(g) && (resend || !received.includes(g)));
  const n = recipients.length;
  const when = date(new Date(at), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });

  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await hostApi<{ guests: number; scheduledSends: ScheduledSend[]; code?: string }>(
      `/api/invitations/${data.id}/whatsapp/messages`,
      {
        method: 'POST',
        body: {
          kind,
          guestIds: recipients.map((g) => g.id),
          consent: true,
          at,
          ...(kind === 'invitation' ? { resend } : {}),
        },
      },
    );
    setBusy(false);
    if (res.status === 401) return window.location.assign(loginUrl());
    if (!res.ok || !res.body) {
      const code = res.body?.code ?? '';
      return setError(
        code in m.errors
          ? m.errors[code as keyof typeof m.errors]
          : code === 'template'
            ? w.errors.template
            : code === 'not_published'
              ? w.notPublished
              : w.errors.generic,
      );
    }
    toast({
      title: plural(m.scheduled, res.body.guests, { n: number(res.body.guests) }),
      variant: 'success',
    });
    onDone(res.body.scheduledSends);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !busy && onClose()}
      title={fmt(m.scheduleTitle, { kind: w.kinds[kind] })}
      description={m.sendIntro}
      closeLabel={t.common.close}
      className="max-w-[520px]"
      footer={
        <>
          {error ? (
            <p className="me-auto text-[12.5px] font-medium text-danger" role="alert">
              {error}
            </p>
          ) : null}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t.common.cancel}
          </Button>
          <Button
            icon={<CalendarClock />}
            onClick={() => void submit()}
            disabled={!consent || !n || busy}
            data-testid="schedule-confirm"
          >
            {plural(m.schedule, n, { n: number(n) })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[13.5px]">
        <p className="flex items-center gap-2 rounded-card border border-line px-3.5 py-3 font-semibold">
          <CalendarClock aria-hidden className="size-4 shrink-0 text-brand" />
          {fmt(m.scheduleWhen, { when })}
        </p>
        <p className="text-muted">{m.scheduleCredits}</p>
        {kind === 'reminder' ? <p className="text-muted">{m.scheduleCheck}</p> : null}
        {received.length ? (
          <div
            className="flex flex-col gap-2 rounded-card bg-warning-bg px-3.5 py-3"
            data-testid="schedule-received"
          >
            <p className="font-semibold text-warning">
              {plural(m.received, received.length, { n: number(received.length) })}
            </p>
            <Checkbox
              checked={resend}
              onCheckedChange={setResend}
              label={plural(m.resend, received.length, { n: number(received.length) })}
            />
          </div>
        ) : null}
        {answered.length ? (
          <p className="rounded-card bg-warning-bg px-3.5 py-3 font-semibold text-warning">
            {plural(t.waMessages.manual.remindAnswered, answered.length, { n: number(answered.length) })}
          </p>
        ) : null}
        {!n ? (
          <p className="font-semibold text-danger" data-testid="schedule-nobody">
            {m.nobodyLeft}
          </p>
        ) : null}
        <Checkbox checked={consent} onCheckedChange={setConsent} label={m.scheduleConfirm} />
      </div>
    </Dialog>
  );
}

/** Why a send didn't go out, as precisely as its outcome says. */
function failReason(s: ScheduledSend, l: { why: Record<string, string> }): string {
  const code = s.outcome?.code ?? 'other';
  const skipped = s.outcome?.skipped;
  if (code === 'nobody' && skipped?.received) return l.why.received!;
  if (code === 'nobody' && skipped?.optedOut) return l.why.optedOut!;
  return l.why[code] ?? l.why.other!;
}

const STATUS_BADGE = {
  scheduled: 'info',
  running: 'info',
  done: 'live',
  failed: 'danger',
  cancelled: 'neutral',
} as const;

export function ScheduledSendsList({
  data,
  hub,
  sends,
  onChange,
}: {
  data: GuestsPageData;
  hub: HubData;
  sends: ScheduledSend[];
  onChange: (sends: ScheduledSend[]) => void;
}) {
  const { t, plural, number, date } = useUi();
  const l = t.waMessages.manual.list;
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  if (!sends.length) return null;

  const cancel = async (s: ScheduledSend) => {
    if (!window.confirm(l.cancelConfirm)) return;
    setBusy(s.id);
    const res = await hostApi<{ scheduledSends: ScheduledSend[] }>(
      `/api/invitations/${data.id}/whatsapp/messages`,
      { method: 'DELETE', body: { sendId: s.id } },
    );
    setBusy(null);
    if (res.status === 401) return window.location.assign(loginUrl());
    if (res.ok && res.body) {
      toast({ title: l.cancelled, variant: 'success' });
      onChange(res.body.scheduledSends);
    }
  };

  return (
    <Card padding="none" className="overflow-hidden" data-testid="scheduled-sends">
      <h2 className="border-b border-line px-4 py-3 text-[15px] font-bold">{l.title}</h2>
      <ul className="divide-y divide-line">
        {sends.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-[13.5px]">
            <CalendarClock aria-hidden className="size-4 shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">
                {t.waMessages.kinds[s.kind]} · {plural(l.guests, s.guests, { n: number(s.guests) })}
              </p>
              <p className="text-[12.5px] text-muted">
                {date(new Date(s.sendAt), {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                  hourCycle: 'h23',
                  timeZone: hub.timeZone,
                })}
                {s.status === 'failed' ? ` · ${failReason(s, l)}` : ''}
              </p>
            </div>
            <Badge variant={STATUS_BADGE[s.status]}>{l.status[s.status]}</Badge>
            {s.status === 'scheduled' ? (
              <Button
                size="sm"
                variant="ghost"
                icon={<X />}
                disabled={busy === s.id}
                onClick={() => void cancel(s)}
              >
                {l.cancel}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
