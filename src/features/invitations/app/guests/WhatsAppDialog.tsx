'use client';

import { CheckCircle2, Clock, Coins, MessageCircle } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { Button, Checkbox, cn, Dialog, Segmented, useToast } from '@/components/app';
import { useUi } from '@/lib/i18n/client';
import { guestLocale, templateChain } from '@/features/whatsapp/languages';
import { fillTemplate, LEGACY_TEXT, TEMPLATE_TEXT } from '@/features/whatsapp/template-text';
import { WhatsAppChat } from '@/features/whatsapp/ui/WhatsAppChat';
import type { Locale } from '../../contracts/types';
import { hostApi, loginUrl } from '../api';
import { formatIls, whatsappReach } from '../../lib/guest-list';
import { nativeName } from '../../lib/locales';
import { wasSent } from '../../lib/guest-status';
import type { GuestRecord, GuestsPageData } from '../../server/guests';

type Audience = 'unsent' | 'selected' | 'all';

/** Rounds of "send the next batch" before the page stops asking (the scheduled job finishes the rest). */
const MAX_ROUNDS = 400;
const SENT: ReadonlySet<string> = new Set(['sent', 'delivered', 'read']);

/** Who of `base` gets a message now, and why the others don't (never charged for them). */
interface Plan {
  send: GuestRecord[];
  /** already have the invitation: sent only when the host asks to send again */
  received: number;
  noPhone: number;
  landline: number;
  optedOut: number;
  queued: number;
}

function planFor(base: readonly GuestRecord[], resend: boolean): Plan {
  const plan: Plan = { send: [], received: 0, noPhone: 0, landline: 0, optedOut: 0, queued: 0 };
  for (const x of base) {
    const reach = whatsappReach(x);
    if (reach !== 'ok') plan[reach]++;
    else if (x.sendStatus === 'queued') plan.queued++;
    else if (!wasSent(x)) plan.send.push(x);
    else {
      plan.received++;
      if (resend) plan.send.push(x);
    }
  }
  return plan;
}

/**
 * "{language}: 3 messages" with the language's own name kept whole in its direction (<bdi>): a
 * right-to-left name never pulls the colon and the number into its run in a left-to-right line.
 */
function languageLine(text: string, l: Locale) {
  const [before = '', after = ''] = text.split('{language}');
  return (
    <>
      {before}
      <bdi lang={l}>{nativeName(l)}</bdi>
      {after}
    </>
  );
}

/**
 * The recipients by the language their message is written in (the sender's choice: the guest's own
 * language when the template is approved in it, else the invitation's — features/whatsapp/languages),
 * in the order the template's languages are configured; and the languages guests wanted but get
 * another one instead.
 */
function byLanguage(recipients: readonly GuestRecord[], data: GuestsPageData) {
  const doc = { locales: data.locales, defaultLocale: data.locale };
  const groups = new Map<Locale, GuestRecord[]>();
  const fallbacks = new Map<string, { wanted: Locale; got: Locale }>();
  for (const x of recipients) {
    const got = templateChain(x.language, doc, data.whatsapp.langs)[0]?.locale ?? data.locale;
    groups.set(got, [...(groups.get(got) ?? []), x]);
    const wanted = guestLocale(x.language, doc);
    if (wanted !== got) fallbacks.set(`${wanted}>${got}`, { wanted, got });
  }
  return { groups: [...groups], fallbacks: [...fallbacks.values()] };
}

/**
 * Send the invitation from the system's WhatsApp number: who gets it (guests who already have it are
 * left out unless the host asks to send again; landlines and guests who asked to stop never get it),
 * how many messages go out in each language and each message as they'll see it, what it costs
 * (Meta's marketing rate per message, for what is really sent), the host's confirmation that their
 * guests expect it — then the queue is sent batch by batch with a progress line. Messages WhatsApp
 * asked us to hold back are retried by the scheduled job.
 */
export function WhatsAppDialog({
  data,
  guests,
  selected,
  onClose,
  onDone,
}: {
  data: GuestsPageData;
  guests: readonly GuestRecord[];
  selected: ReadonlySet<string>;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t, fmt, plural, number, locale } = useUi();
  const w = t.guests.whatsapp;
  const { toast } = useToast();
  const [audience, setAudience] = useState<Audience>(selected.size ? 'selected' : 'unsent');
  const [resend, setResend] = useState(false);
  const [consent, setConsent] = useState(false);
  const [phase, setPhase] = useState<'review' | 'sending' | 'done'>('review');
  const [progress, setProgress] = useState({ done: 0, total: 0, failed: 0, waiting: 0 });
  const [error, setError] = useState<string | null>(null);
  // the server's count of missing credits, for the recipients it was asked about
  const [missing, setMissing] = useState<{ n: number; short: number } | null>(null);

  const bases = useMemo<Record<Audience, GuestRecord[]>>(
    () => ({
      unsent: guests.filter((g) => !wasSent(g)),
      selected: guests.filter((g) => selected.has(g.id)),
      all: [...guests],
    }),
    [guests, selected],
  );
  const plan = planFor(bases[audience], resend);
  const recipients = plan.send;
  const n = recipients.length;
  const ils = (v: number) => formatIls(v, locale);
  const total = Math.round(n * data.whatsapp.priceIls * 100) / 100;
  const short = data.unlimited ? 0 : Math.max(0, n - data.credits, missing?.n === n ? missing.short : 0);
  const { groups, fallbacks } = byLanguage(recipients, data);
  const [previewLang, setPreviewLang] = useState<Locale | null>(null);
  // the preview's language: the one chosen, else the first the messages go out in
  const fallbackLang =
    templateChain(null, { locales: data.locales, defaultLocale: data.locale }, data.whatsapp.langs)[0]
      ?.locale ?? data.locale;
  const lang =
    previewLang && groups.some(([l]) => l === previewLang) ? previewLang : (groups[0]?.[0] ?? fallbackLang);
  // the template in use: with the answer buttons (the link in the text), or the first one (a link button)
  const buttons = data.whatsapp.buttons;
  const template = buttons ? TEMPLATE_TEXT[lang] : (LEGACY_TEXT.invitation[lang] ?? TEMPLATE_TEXT[lang]);
  const values = data.whatsapp.values[lang];
  const sample =
    groups.find(([l]) => l === lang)?.[1][0]?.name ?? recipients[0]?.name ?? guests[0]?.name ?? '';
  // the bubble's time: now, as the guest will see it when it arrives
  const [previewTime] = useState(() =>
    new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
      new Date(),
    ),
  );
  const message = fillTemplate(template.body, [
    sample,
    values?.hosts ?? '',
    values?.event ?? '',
    values?.date ?? '',
    data.slug,
  ]);

  // why "send" can't be pressed, said next to it
  const blocked = !data.whatsapp.configured
    ? w.blocked.notConfigured
    : !data.published
      ? data.archived
        ? w.blocked.archived
        : w.blocked.notPublished
      : !n
        ? w.blocked.nobody
        : short > 0
          ? plural(w.blocked.credits, short, { n: number(short) })
          : !consent
            ? w.blocked.consent
            : null;

  const send = async () => {
    setError(null);
    setPhase('sending');
    setProgress({ done: 0, total: n, failed: 0, waiting: 0 });
    const res = await hostApi<{
      queued: number;
      sent: number;
      failed: number;
      pending: number;
      waiting: number;
      code?: string;
      needed?: number;
      balance?: number;
    }>(`/api/invitations/${data.id}/whatsapp`, {
      method: 'POST',
      body: { guestIds: recipients.map((g) => g.id), consent: true, resend },
    });
    if (res.status === 401) return window.location.assign(loginUrl());
    if (res.status === 402) {
      setMissing({ n, short: Math.max(0, (res.body?.needed ?? n) - (res.body?.balance ?? 0)) });
      return setPhase('review');
    }
    if (!res.ok || !res.body) {
      setPhase('review');
      return setError(
        res.body?.code === 'not_configured'
          ? w.notConfigured
          : res.body?.code === 'not_published'
            ? data.archived
              ? w.archived
              : w.notPublished
            : res.body?.code === 'nobody'
              ? w.nobody
              : t.guests.toast.error,
      );
    }
    const queued = res.body.queued;
    let done = res.body.sent + res.body.failed;
    let failed = res.body.failed;
    let pending = res.body.pending;
    let waiting = res.body.waiting;
    setProgress({ done, total: queued, failed, waiting });
    // what can be sent now; messages waiting for a later try are the scheduled job's
    for (let round = 0; pending > 0 && round < MAX_ROUNDS; round++) {
      const next = await hostApi<{ sent: number; failed: number; pending: number; waiting: number }>(
        `/api/invitations/${data.id}/whatsapp/process`,
        { method: 'POST' },
      );
      if (!next.ok || !next.body) break;
      done += next.body.sent + next.body.failed;
      failed += next.body.failed;
      pending = next.body.pending;
      waiting = next.body.waiting;
      setProgress({ done, total: queued, failed, waiting });
      if (next.body.sent + next.body.failed === 0) await new Promise((r) => setTimeout(r, 1500));
    }
    // the outcome as the list has it — another tab or the scheduled job may have sent some of them
    const final = await hostApi<{ guests: GuestRecord[] }>(`/api/invitations/${data.id}/guests`);
    if (final.ok && final.body) {
      const ids = new Set(recipients.map((g) => g.id));
      const mine = final.body.guests.filter((g) => ids.has(g.id));
      const sentNow = mine.filter((g) => SENT.has(g.sendStatus)).length;
      failed = mine.filter((g) => g.sendStatus === 'failed').length;
      waiting = mine.filter((g) => g.sendStatus === 'queued').length;
      done = sentNow + failed;
      setProgress({ done, total: queued, failed, waiting });
    }
    setPhase('done');
    // nothing went out: said plainly (never "sent")
    toast(
      done - failed > 0
        ? { title: plural(w.done, done - failed, { n: number(done - failed) }), variant: 'success' }
        : waiting > 0
          ? { title: plural(w.waiting, waiting, { n: number(waiting) }) }
          : { title: t.waMessages.manual.notSent, variant: 'danger' },
    );
    onDone();
  };

  const audienceOptions = (['unsent', 'selected', 'all'] as const)
    .filter((a) => a !== 'selected' || selected.size > 0)
    .map((a) => ({
      value: a,
      label: fmt(a === 'unsent' ? w.toUnsent : a === 'selected' ? w.toSelected : w.toAll, {
        n: number(planFor(bases[a], resend).send.length),
      }),
    }));
  const skippedLines = (
    [
      ['received', resend ? 0 : plan.received],
      ['landline', plan.landline],
      ['optedOut', plan.optedOut],
      ['noPhone', plan.noPhone],
      ['queued', plan.queued],
    ] as const
  ).filter(([, count]) => count > 0);

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && phase !== 'sending' && onClose()}
      title={w.title}
      description={w.intro}
      closeLabel={t.common.close}
      className="max-w-[600px]"
      footer={
        phase === 'done' ? (
          <>
            <Button variant="secondary" onClick={onClose}>
              {t.common.close}
            </Button>
            {/* the next thing to watch after sending: who answered */}
            <Button asChild>
              <Link href={`/app/invitations/${data.id}/responses`} data-testid="whatsapp-to-responses">
                {w.toResponses}
              </Link>
            </Button>
          </>
        ) : (
          <>
            {phase === 'review' && blocked ? (
              <p className="me-auto text-[12.5px] font-medium text-muted" data-testid="whatsapp-blocked">
                {blocked}
              </p>
            ) : null}
            <Button variant="ghost" onClick={onClose} disabled={phase === 'sending'}>
              {t.common.cancel}
            </Button>
            <Button
              variant="whatsapp"
              icon={<MessageCircle />}
              onClick={() => void send()}
              disabled={!!blocked || phase === 'sending'}
            >
              {phase === 'sending'
                ? fmt(w.sending, { done: number(progress.done), n: number(progress.total) })
                : plural(w.send, n, { n: number(n) })}
            </Button>
          </>
        )
      }
    >
      {phase === 'done' ? (
        <div className="flex flex-col items-center gap-3 py-4 text-center" data-testid="whatsapp-done">
          <CheckCircle2 aria-hidden className="size-12 text-success" />
          <p className="text-[15px] font-semibold">
            {plural(w.done, progress.done - progress.failed, { n: number(progress.done - progress.failed) })}
          </p>
          {progress.failed ? (
            <p className="text-[13px] text-danger">
              {plural(w.failed, progress.failed, { n: number(progress.failed) })}
            </p>
          ) : null}
          {progress.waiting ? (
            <p className="flex items-center gap-1.5 text-[13px] text-muted">
              <Clock aria-hidden className="size-4" />
              {plural(w.waiting, progress.waiting, { n: number(progress.waiting) })}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {!data.whatsapp.configured ? (
            <p
              role="alert"
              className="rounded-card border border-warning-line bg-warning-bg px-3 py-2.5 text-[13px] text-warning"
            >
              {w.notConfigured}
            </p>
          ) : !data.published ? (
            <p
              role="alert"
              className="rounded-card border border-warning-line bg-warning-bg px-3 py-2.5 text-[13px] text-warning"
            >
              {data.archived ? w.archived : w.notPublished}
            </p>
          ) : null}

          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold">{w.recipients}</legend>
            <div className="flex flex-col gap-1.5">
              {audienceOptions.map((o) => (
                <label
                  key={o.value}
                  className={cn(
                    'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-card border px-3 py-2 text-[13.5px] transition-colors',
                    audience === o.value
                      ? 'border-brand bg-brand-soft/50 font-semibold'
                      : 'border-line hover:bg-subtle',
                  )}
                >
                  <input
                    type="radio"
                    name="whatsapp-audience"
                    value={o.value}
                    checked={audience === o.value}
                    onChange={() => setAudience(o.value)}
                    className="size-4 shrink-0 accent-[var(--color-brand)]"
                  />
                  {o.label}
                </label>
              ))}
            </div>
          </fieldset>

          <div
            className="rounded-card border border-line px-3.5 py-3 text-[13px]"
            data-testid="whatsapp-plan"
          >
            <p className="font-semibold">{plural(w.willSend, n, { n: number(n) })}</p>
            {skippedLines.length ? (
              <ul className="mt-1 flex flex-col gap-0.5 text-muted">
                {skippedLines.map(([key, count]) => (
                  <li key={key}>· {plural(w.skipped[key], count, { n: number(count) })}</li>
                ))}
              </ul>
            ) : null}
            {plan.received ? (
              <Checkbox
                className="mt-1.5"
                checked={resend}
                onCheckedChange={setResend}
                label={fmt(w.resend, { n: number(plan.received) })}
              />
            ) : null}
            {groups.length > 1 || fallbacks.length ? (
              <ul
                className="mt-2 flex flex-col gap-0.5 border-t border-line pt-2"
                data-testid="whatsapp-languages"
              >
                {groups.map(([l, list]) => (
                  <li key={l}>
                    · {languageLine(plural(w.byLanguage, list.length, { n: number(list.length) }), l)}
                  </li>
                ))}
                {fallbacks.map(({ wanted, got }) => (
                  <li key={`${wanted}-${got}`} className="text-muted">
                    ·{' '}
                    {fmt(w.fallback, {
                      language: t.editor.languageIn[wanted],
                      fallback: t.editor.languageIn[got],
                    })}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[13px] font-semibold">
                {groups.length > 1 ? fmt(w.previewIn, { language: t.editor.languageIn[lang] }) : w.preview}
              </p>
              {groups.length > 1 ? (
                <Segmented<Locale>
                  label={w.preview}
                  value={lang}
                  onValueChange={setPreviewLang}
                  options={groups.map(([l]) => ({
                    value: l,
                    label: t.editor.languageShort[l],
                    ariaLabel: nativeName(l),
                  }))}
                />
              ) : null}
            </div>
            {/* the message on the guest's phone, as WhatsApp shows it */}
            <WhatsAppChat
              message={
                buttons
                  ? {
                      body: message,
                      footer: template.footer,
                      button: null,
                      ...(template.replies ? { replies: template.replies } : {}),
                      image: `${data.publicBaseUrl}/i/${data.slug}/opengraph-image`,
                      link: null,
                    }
                  : { body: message, footer: template.footer, button: template.button, link: 'invitation' }
              }
              locale={lang}
              business={t.waMessages.preview.business}
              businessHint={t.waMessages.preview.businessHint}
              day={t.waMessages.preview.today}
              time={previewTime}
              placeholder={t.waMessages.preview.placeholder}
              label={fmt(t.waMessages.preview.label, { name: sample })}
              frame={false}
            />
          </div>

          <div className="rounded-card border border-line bg-canvas px-3.5 py-3 text-[13px]">
            <p className="flex items-center gap-2 font-semibold">
              <Coins aria-hidden className="size-4 text-brand" />
              {w.cost}
            </p>
            <p className="mt-1 text-muted">{fmt(w.perMessage, { price: ils(data.whatsapp.priceIls) })}</p>
            <p className="mt-0.5">
              {plural(w.total, n, { n: number(n), price: ils(data.whatsapp.priceIls), total: ils(total) })}
            </p>
            {!data.unlimited ? (
              <p className="mt-0.5 text-muted">{fmt(w.balance, { n: number(data.credits) })}</p>
            ) : null}
            {short > 0 ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-2 font-semibold text-danger">
                {plural(w.missing, short, { n: number(short) })}
                <Link href="/app/billing#credits" className="text-brand-deep underline">
                  {w.buy}
                </Link>
              </p>
            ) : null}
          </div>

          <Checkbox
            checked={consent}
            onCheckedChange={setConsent}
            label={
              <span>
                {w.consent} <span className="text-muted">{w.optOut}</span>
              </span>
            }
          />

          {error ? (
            <p role="alert" className="rounded-card bg-danger-bg px-3 py-2 text-[13px] text-danger">
              {error}
            </p>
          ) : null}
        </div>
      )}
    </Dialog>
  );
}
