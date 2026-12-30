'use client';

import {
  CheckCircle2,
  CircleAlert,
  CircleArrowDown,
  Coins,
  CreditCard,
  FileText,
  Gauge,
  History,
  PercentCircle,
  ShieldCheck,
  TicketCheck,
  XCircle,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { marketing } from '@/features/marketing/events';
import { AreaHelp, Badge, Button, Card, Dialog, Hint, PageTitle, useToast } from '@/components/app';
import { PlanCards } from '@/features/site/PlanCards';
import { useUi } from '@/lib/i18n/client';
import { CancelWithMemories, MemoriesCard } from './Memories.client';
import {
  EVENT_PASS,
  GIFT_PROVIDER,
  PLAN_LIMITS,
  RENEWAL_GRACE_DAYS,
  planRank,
  type PlanId,
  type Product,
} from './plans';
import type { BillingPageData } from './server/billing';

const DAY = 86_400_000;

/**
 * The credit movements' reasons as the screen names them. A paid monthly renewal grants the plan's
 * credits, and billing_apply records them as a 'purchase' (it says 'plan_grant' only when the event
 * sets the plan, and a renewal's doesn't), so they would read as a purchase. The renewal and its
 * credits are written together, in one transaction: a 'purchase' with the very time of a paid renewal
 * is that renewal's monthly credits.
 */
export function creditReasons(history: BillingPageData['history']): string[] {
  const renewed = new Set(history.renewals.filter((r) => r.status === 'paid').map((r) => Date.parse(r.at)));
  return history.credits.map((c) =>
    c.reason === 'purchase' && c.delta > 0 && renewed.has(Date.parse(c.at)) ? 'plan_grant' : c.reason,
  );
}

const post = async (url: string, body: unknown) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  const json = (await res?.json().catch(() => null)) as {
    url?: string;
    iframe?: string;
    amount?: number;
    code?: string;
  } | null;
  return { ok: !!res?.ok, status: res?.status ?? 0, body: json };
};

/**
 * Version 2 of the legal documents: what the buyer is shown before a paid plan or a credit pack is paid
 * for, and the box they tick to accept the terms. Visible text, not a tooltip. The prices are the ones
 * the screen already shows (nothing is worked out here); the server refuses a purchase that comes
 * without the acceptance and records it when it comes (legal-acceptance.ts).
 */
function PurchaseReview({
  product,
  price,
  plan,
  vat,
  busy,
  returnFocus,
  firstCharge = null,
  pass = null,
  accept = true,
  onConfirm,
  onClose,
}: {
  product: Product;
  /** shown price, shekels incl. VAT: monthly for a plan, once for a pack */
  price: string;
  plan: boolean;
  /** the price includes VAT (not through Stripe) */
  vat: boolean;
  busy: boolean;
  /** the button the purchase started from: the focus goes back to it when this closes */
  returnFocus?: RefObject<HTMLElement | null>;
  /** nothing is paid now and no payment page opens: when the first charge comes, as a sentence */
  firstCharge?: string | null;
  /** the package for one event: for which, and the end of a canceled plan that still runs */
  pass?: { event: string; planEnds: string | null } | null;
  /** the terms are accepted here (version 2) */
  accept?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t, fmt } = useUi();
  const b = t.billing;
  const r = b.review;
  const [ticked, setTicked] = useState(false);
  const [missing, setMissing] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const link = (href: string, label: string) => (
    <Link
      href={href}
      target="_blank"
      rel="noopener"
      className="font-medium text-ink underline underline-offset-2 hover:text-brand-deep"
    >
      {label}
      <span className="sr-only"> {r.newTab}</span>
    </Link>
  );
  const confirm = () => {
    if (accept && !ticked) {
      setMissing(true);
      box.current?.focus();
      return;
    }
    onConfirm();
  };
  const s = b.pass.review;
  const words = pass
    ? vat
      ? s.price
      : s.priceNoVat
    : vat
      ? plan
        ? r.price
        : r.pack
      : plan
        ? r.priceNoVat
        : r.packNoVat;
  const line = fmt(words, {
    product: b.products[product],
    price,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      returnFocus={returnFocus}
      title={firstCharge ? b.memories.switchTitle : r.title}
      description={line}
      closeLabel={t.common.close}
      className="max-w-[520px]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {r.back}
          </Button>
          <Button loading={busy} onClick={confirm}>
            {firstCharge ? b.memories.confirm : r.continue}
          </Button>
        </>
      }
    >
      <div className="mt-4 flex flex-col gap-3 text-[14px]" data-testid="purchase-review">
        {plan ? (
          <>
            {firstCharge ? <p className="font-semibold">{firstCharge}</p> : null}
            <p>{product === 'memories' ? r.renewsMemories : r.renews}</p>
            <p>
              {fmt(product === 'memories' ? r.cancelMemories : r.cancel, {
                where: b.title,
                button: product === 'memories' ? b.memories.stop : b.cancel.button,
              })}
            </p>
          </>
        ) : null}
        {pass ? (
          <>
            <p className="font-semibold">{fmt(s.forEvent, { event: pass.event })}</p>
            <p>{s.once}</p>
            <p>{fmt(s.until, { days: EVENT_PASS.daysAfter, months: EVENT_PASS.maxMonths })}</p>
            <p>{s.after}</p>
            {pass.planEnds ? <p>{fmt(s.running, { date: pass.planEnds })}</p> : null}
          </>
        ) : null}
        <p className="text-[13px] text-muted">
          {r.read} {link('/terms', r.terms)} · {link('/refunds', r.refunds)} · {link('/privacy', r.privacy)}
        </p>
        <div hidden={!accept}>
          <label className="flex items-start gap-2.5 text-[13.5px]">
            <input
              ref={box}
              type="checkbox"
              checked={ticked}
              required
              aria-required="true"
              aria-invalid={missing && !ticked ? true : undefined}
              aria-describedby={missing && !ticked ? errorId : undefined}
              onChange={(e) => setTicked(e.target.checked)}
              className="mt-0.5 size-5 shrink-0 accent-ink"
              data-testid="purchase-accept"
            />
            <span className="min-w-0">{r.accept}</span>
          </label>
          {missing && !ticked ? (
            <p id={errorId} role="alert" className="mt-1.5 text-[13px] text-danger">
              {r.required}
            </p>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * /app/billing: the plan in force and what it allows, the plans side by side (upgrade, switch, cancel),
 * message packs, and the history. Coming back from the payment page it says how the payment ended —
 * and while the provider's notice is still on its way, it checks again by itself. `start`: the plan chosen on the home page (?plan=), on to its
 * payment page right away.
 */
export function BillingScreen({
  data,
  status,
  start = null,
  legal = false,
}: {
  data: BillingPageData;
  status: string | null;
  start?: 'pro' | 'business' | null;
  /** version 2 of the legal documents is in force: the terms are shown and accepted before paying */
  legal?: boolean;
}) {
  const { t, locale, fmt, number, date } = useUi();
  const b = t.billing;
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<Product | 'cancel' | 'card' | 'memories-stop' | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // the purchase whose terms the buyer is reading (legal)
  const [review, setReview] = useState<Product | null>(null);
  const { price: passPrice, events: passEvents, passes } = data.pass;
  // the event the package is bought for: the one chosen, else the first
  const [passFor, setPassFor] = useState<string | null>(null);
  const passEvent = passEvents.find((e) => e.id === passFor) ?? passEvents[0] ?? null;
  const passId = useId();
  const a = data.account;
  const off = data.mode === 'off';
  const money = (v: number, digits = 0) =>
    new Intl.NumberFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
      style: 'currency',
      currency: 'ILS',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(v);
  // a price as it is charged (agorot when there are any, as on the plan cards); version 2 shows the
  // packs the same way, where they used to be rounded to whole shekels
  const shown = (v: number) => money(v, Number.isInteger(v) ? 0 : 2);
  const renews = a.planRenewsAt
    ? date(a.planRenewsAt, { day: 'numeric', month: 'long', year: 'numeric' })
    : '';
  // a monthly charge that failed: the plan stays for the grace days after its renewal date, and that
  // is the last day to pay before the account moves to Free (effectivePlan)
  const graceEnds = a.planRenewsAt
    ? date(Date.parse(a.planRenewsAt) + RENEWAL_GRACE_DAYS * DAY, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';
  const discount = data.discount;
  // the last day a purchase gets it (it ends at midnight in Israel)
  const discountUntil = discount?.until
    ? date(Date.parse(discount.until) - 1, {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jerusalem',
      })
    : null;
  // a plan the Badook team gave as a gift (the admin console): no charge, no renewal, nothing to
  // cancel — it ends by itself at the end of its last day, and then the account is simply on Free
  const giftPlan = a.billingProvider === GIFT_PROVIDER && a.plan !== 'free' && !a.admin;
  const gift = giftPlan && a.effective !== 'free';
  // a paid plan whose time is up — canceled and its period over, a renewal that never came past the
  // grace days, an ended gift: the account is on Free, and the screen says just that (no date, nothing
  // canceled, nothing to cancel)
  const lapsed = a.plan !== 'free' && a.effective === 'free' && !a.admin;
  // a plan the customer canceled, still in force until its period ends: it can be bought again
  const canceledRunning = a.planStatus === 'canceled' && a.plan !== 'free' && !lapsed && !gift && !a.admin;
  const giftLastDay =
    gift && a.planRenewsAt
      ? date(Date.parse(a.planRenewsAt) - 1, {
          day: 'numeric',
          month: 'long',
          year: 'numeric',
          timeZone: 'Asia/Jerusalem',
        })
      : '';
  // bought at a discount: its monthly price, which the renewals keep
  const boughtFor =
    a.plan !== 'free' &&
    !a.admin &&
    !giftPlan &&
    !lapsed &&
    a.planPrice !== null &&
    a.planPrice < data.prices[a.plan]
      ? Number(a.planPrice)
      : null;

  // back from the payment page while its notice hasn't arrived yet: look again in a moment (each
  // look asks PayPlus too: every few seconds for a minute, then every 15 seconds)
  const pending = data.returned?.status === 'pending' && status === 'success';
  useEffect(() => {
    if (!pending) return;
    const since = Date.now();
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      if (Date.now() - since < 60_000 || tick % 6 === 0) router.refresh();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [pending, router]);
  // a monthly charge that failed (the plan still in its grace days): its own card offers to pay again
  const pastDue = a.planStatus === 'past_due' && a.effective !== 'free' && !a.admin;

  // the button a dialog was opened from (its data-opener), which gets the focus back when the dialog
  // closes (Dialog's returnFocus) — looked up at that moment, not kept from the opening: a purchase
  // button is drawn anew while the purchase is busy (a disabled one gets a wrapper for its tooltip)
  const openedFrom = useRef<string | null>(null);
  const opener = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        const key = openedFrom.current;
        return key ? document.querySelector<HTMLElement>(`[data-opener="${key}"]`) : null;
      },
    }),
    [],
  );

  // what a purchase costs this account today (a plan's month, a pack)
  const priceOf = (product: Product) =>
    product === 'memories'
      ? data.memories.price
      : product === 'event'
        ? (data.pass.price ?? 0)
        : product === 'pro' || product === 'business'
          ? (discount?.prices ?? data.prices)[product]
          : (data.packs.find((p) => p.product === product)?.price ?? 0);

  // the purchase the buyer just came back from, once it is paid (our record decides) — counted once
  // however often this address is opened, and not when an old one is opened again
  const paid = data.returned?.status === 'paid' && status === 'success' ? data.returned : null;
  useEffect(() => {
    if (!paid || Date.now() - Date.parse(paid.completedAt ?? paid.createdAt) > DAY) return;
    marketing(
      'inv_purchase',
      { value: Number(paid.amount), currency: 'ILS', content_name: paid.product },
      { once: paid.id },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per purchase, not per refresh
  }, [paid?.id]);

  const buy = async (product: Product, accepted = false) => {
    setBusy(product);
    setConfirmCancel(false);
    const res = await post('/api/billing/checkout', {
      product,
      ...(product === 'event' && passEvent ? { invitationId: passEvent.id } : {}),
      ...(accepted ? { accepted: true } : {}),
    });
    setReview(null);
    if (res.status === 401)
      return window.location.assign(`/login?next=${encodeURIComponent('/app/billing')}`);
    if (res.ok && res.body?.url)
      marketing('inv_begin_checkout', {
        value: Number(res.body.amount ?? 0) || priceOf(product),
        currency: 'ILS',
        content_name: product,
      });
    if (res.ok && res.body?.url) return window.location.assign(res.body.url);
    setBusy(null);
    toast({
      title:
        res.body?.code === 'already'
          ? b.errors.already
          : res.body?.code === 'not_configured'
            ? b.errors.not_configured
            : res.body?.code === 'provider_unavailable'
              ? b.errors.provider_unavailable
              : res.body?.code === 'terms_not_accepted'
                ? b.errors.terms_not_accepted
                : res.body?.code === 'event_not_offered' ||
                    (product === 'event' && res.body?.code === 'not_offered')
                  ? b.errors.event_not_offered
                  : res.body?.code === 'not_offered'
                    ? b.errors.memories_changed
                    : res.body?.code === 'needs_plan'
                      ? b.errors.needs_plan
                      : b.errors.server,
      variant: 'danger',
    });
  };

  // a purchase starts here: with version 2 of the legal documents, after the terms are shown and accepted
  // (its button, data-opener={product}, has the focus back when the dialogs close)
  const choose = (product: Product) => {
    openedFrom.current = product;
    // (what the package for one event is, and for which event, is always shown before paying)
    if (legal || product === 'event') setReview(product);
    else void buy(product);
  };
  // keeping the event's memories: the running monthly charge becomes theirs (agreed to in a dialog, as no
  // payment page opens), or, when it is over, they are bought like a plan
  const { offer: memoriesOffer, subscription: kept } = data.memories;
  const switching = memoriesOffer?.how === 'switch';
  const keepMemories = () => {
    setConfirmCancel(false);
    if (switching) {
      openedFrom.current = openedFrom.current ?? 'memories';
      setReview('memories');
    } else choose('memories');
  };
  const switchToMemories = async () => {
    setBusy('memories');
    const res = await post('/api/billing/memories', legal ? { accepted: true } : {});
    setBusy(null);
    setReview(null);
    if (res.ok) toast({ title: b.memories.done, variant: 'success' });
    else
      toast({
        title: res.status === 409 ? b.errors.memories_changed : b.errors.server,
        variant: 'danger',
      });
    router.refresh();
  };
  const stopMemories = async () => {
    setBusy('memories-stop');
    const res = await post('/api/billing/memories/cancel', {});
    setBusy(null);
    setConfirmStop(false);
    if (!res.ok && res.body?.code !== 'nothing_to_cancel')
      return toast({ title: b.errors.server, variant: 'danger' });
    toast({ title: b.memories.stopped, variant: 'success' });
    router.refresh();
  };
  const longDate = (at: string | null) =>
    at ? date(at, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  const keptUntil = longDate(kept?.renewsAt ?? null);
  const askCancel = (from: 'cancel' | 'to-free') => {
    openedFrom.current = from;
    setConfirmCancel(true);
  };

  // a link to one of the page's parts (/app/billing#credits, from a send dialog): the page arrives
  // after its loading skeleton, when the router has already looked for that part and not found it
  useEffect(() => {
    const part = window.location.hash.slice(1);
    if (part) document.getElementById(part)?.scrollIntoView({ block: 'start' });
  }, []);

  // once: the address drops ?plan= first, so coming back from the payment page doesn't start again
  const started = useRef(false);
  useEffect(() => {
    if (!start || started.current) return;
    started.current = true;
    window.history.replaceState(null, '', '/app/billing');
    if (off) return;
    if (a.effective === start && (a.planStatus === 'active' || a.planStatus === 'trialing'))
      toast({ title: b.errors.already });
    else choose(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  const cancel = async () => {
    setBusy('cancel');
    const res = await post('/api/billing/cancel', {});
    setBusy(null);
    setConfirmCancel(false);
    // nothing left to cancel (canceled meanwhile, or its time is up): the page shows how it stands
    if (res.body?.code === 'nothing_to_cancel') return router.refresh();
    if (!res.ok) return toast({ title: b.errors.server, variant: 'danger' });
    // after a failed charge the period was never paid for: canceling ends the plan now
    toast({ title: pastDue ? b.cancel.doneNow : fmt(b.cancel.done, { date: renews }), variant: 'success' });
    router.refresh();
  };

  // Stripe's own page: another card for the monthly charge, and the past invoices
  const byStripe = a.billingProvider === 'stripe' || a.billingProvider === 'stripe_test';
  const changeCard = async () => {
    setBusy('card');
    const res = await post('/api/billing/portal', {});
    if (res.ok && res.body?.url) return window.location.assign(res.body.url);
    setBusy(null);
    toast({ title: b.errors.server, variant: 'danger' });
  };

  const statusLine = a.admin
    ? b.status.admin
    : a.plan === 'free' || lapsed
      ? b.status.activeFree
      : gift
        ? fmt(b.status.gift, { date: giftLastDay })
        : a.planStatus === 'canceled'
          ? fmt(b.status.canceled, { date: renews })
          : a.planStatus === 'past_due'
            ? fmt(b.status.past_due, { date: graceEnds })
            : fmt(b.status.active, { date: renews });

  const planAction = (plan: PlanId) => {
    if (plan === 'free')
      return a.plan !== 'free' && a.planStatus !== 'canceled' && !gift ? (
        <Hint text={b.help.toFree}>
          <Button fullWidth variant="secondary" data-opener="to-free" onClick={() => askCancel('to-free')}>
            {b.toFree}
          </Button>
        </Hint>
      ) : null;
    const retry = pastDue && plan === a.effective;
    // the canceled plan, still in force: kept by buying it again (a new payment, a new month from today)
    const renew = canceledRunning && plan === a.effective;
    // a plan above the one in force is an upgrade while nothing renews (Free, or canceled); one below
    // it is a switch, and so is any change of a plan that still renews
    const upgrade =
      planRank(plan) > planRank(a.effective) && (a.effective === 'free' || a.planStatus === 'canceled');
    const label = retry
      ? b.choose.retry
      : renew
        ? plan === 'pro'
          ? b.choose.renewPro
          : b.choose.renewBusiness
        : upgrade
          ? b.choose[plan]
          : plan === 'pro'
            ? b.choose.switchPro
            : b.choose.switchBusiness;
    const button = (
      <Hint text={retry ? b.help.retry : renew ? b.help.renew : b.help.choose}>
        <Button
          fullWidth
          variant={plan === 'pro' ? 'primary' : 'secondary'}
          disabled={off || busy !== null}
          loading={busy === plan}
          data-opener={plan}
          onClick={() => choose(plan)}
        >
          {busy === plan ? b.going : label}
        </Button>
      </Hint>
    );
    // still marked as the plan in force, as PlanCards marks the current plan
    return renew ? (
      <div className="flex flex-col gap-2" data-testid="plan-renew">
        <p className="rounded-btn bg-brand-soft py-2.5 text-center text-[14px] font-semibold text-brand-deep">
          {t.site.plans.current}
        </p>
        {button}
      </div>
    ) : (
      button
    );
  };

  const passTitle = (e: { title: string; date: string | null }) =>
    [
      e.title || b.pass.unnamed,
      e.date
        ? date(`${e.date}T12:00:00Z`, { day: 'numeric', month: 'numeric', year: 'numeric' })
        : b.pass.noDate,
    ].join(' · ');
  const passAction = passEvent ? (
    <div className="flex flex-col gap-2">
      {passEvents.length > 1 ? (
        <div>
          <label htmlFor={passId} className="text-[13px] font-medium">
            {b.pass.choose}
          </label>
          <select
            id={passId}
            value={passEvent.id}
            onChange={(e) => setPassFor(e.target.value)}
            className="mt-1 h-10 w-full rounded-input border border-line-strong bg-surface px-3 text-[14px]"
          >
            {passEvents.map((e) => (
              <option key={e.id} value={e.id}>
                {passTitle(e)}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <p className="text-[13px] font-medium">{passTitle(passEvent)}</p>
      )}
      <Hint text={b.pass.help}>
        <Button
          fullWidth
          disabled={off || busy !== null}
          loading={busy === 'event'}
          data-opener="event"
          onClick={() => choose('event')}
        >
          {busy === 'event' ? b.going : b.pass.buy}
        </Button>
      </Hint>
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-muted">{b.pass.noEvent}</p>
      <Button asChild fullWidth variant="secondary">
        <Link href="/app/invitations/new">{b.pass.create}</Link>
      </Button>
    </div>
  );

  // purchases and monthly renewals, newest first
  const payments = [
    ...data.history.checkouts.map((c) => ({
      key: c.id,
      label: b.products[c.product],
      renewal: false,
      amount: Number(c.amount) as number | null,
      status: c.status,
      at: c.completedAt ?? c.createdAt,
      document: data.documents[c.id],
    })),
    ...data.history.renewals.map((r, i) => ({
      key: `renewal-${i}`,
      label: r.product ? b.products[r.product] : b.history.renewal,
      renewal: !!r.product,
      amount: r.amount === null ? null : Number(r.amount),
      status: r.status,
      at: r.at,
      document: data.documents[r.at],
    })),
  ].sort((x, y) => Date.parse(y.at) - Date.parse(x.at));
  // credit movements: a renewal's monthly credits named as the plan's, not as a purchase
  const reasons = creditReasons(data.history);

  // how the payment the visitor came back from ended: our record decides, not the address they came to
  const returned: keyof typeof b.returned | null =
    !status || !data.returned
      ? null
      : data.returned.status === 'paid'
        ? 'success'
        : data.returned.status === 'pending'
          ? status === 'success'
            ? 'pending'
            : status === 'cancel'
              ? 'cancel'
              : 'failure'
          : data.returned.status === 'canceled'
            ? 'cancel'
            : 'failure';

  return (
    <div className="mx-auto max-w-[1760px] px-4 pt-8 pb-16 sm:px-6">
      <div className="flex items-center gap-1">
        <PageTitle>{b.title}</PageTitle>
        <AreaHelp
          label={t.common.helpLabel}
          title={t.common.helpTitle}
          items={[
            { icon: <CreditCard />, label: b.choose.pro, text: b.help.choose },
            { icon: <CircleArrowDown />, label: b.toFree, text: b.help.toFree },
            { icon: <XCircle />, label: b.cancel.button, text: b.help.cancel },
            { icon: <Coins />, label: b.packs.buy, text: b.help.buy },
            { icon: <Gauge />, label: b.usageTitle, text: b.help.usage },
            { icon: <History />, label: b.history.title, text: b.help.history },
          ]}
        />
      </div>
      <p className="mt-1 text-muted">{b.subtitle}</p>

      {returned ? (
        <p
          role="status"
          data-testid="billing-returned"
          className={
            returned === 'success'
              ? 'mt-5 flex items-center gap-2 rounded-card border border-success-line bg-success-bg px-4 py-3 text-[14px] text-success'
              : returned === 'pending'
                ? 'mt-5 flex items-center gap-2 rounded-card border border-line bg-subtle px-4 py-3 text-[14px]'
                : 'mt-5 flex items-center gap-2 rounded-card border border-danger-line bg-danger-bg px-4 py-3 text-[14px] text-danger'
          }
        >
          {returned === 'success' ? (
            <CheckCircle2 aria-hidden className="size-5" />
          ) : (
            <CircleAlert aria-hidden className="size-5" />
          )}
          {b.returned[returned]}
        </p>
      ) : null}

      {off ? (
        <p className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-warning-line bg-warning-bg px-4 py-3 text-[14px] text-warning">
          {b.off}
          <Link href="/contact?topic=billing" className="font-semibold underline">
            {b.contact}
          </Link>
        </p>
      ) : null}

      {data.stripeTest ? (
        <p
          className="mt-5 rounded-card border border-warning-line bg-warning-bg px-4 py-3 text-[14px] text-warning"
          data-testid="stripe-test"
        >
          {b.stripe.test}
        </p>
      ) : null}

      <Card padding="md" className="mt-4" data-testid="current-plan">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[13px] font-semibold text-muted">{b.current}</p>
            <p className="mt-1 flex items-center gap-2 text-[22px] font-bold">
              {t.site.plans.names[a.effective]}
              {gift ? (
                <Badge variant="live" data-testid="plan-gift">
                  {b.history.statuses.gift}
                </Badge>
              ) : canceledRunning ? (
                <Badge variant="warning">{b.history.statuses.canceled}</Badge>
              ) : null}
              {pastDue ? <Badge variant="danger">{b.history.statuses.failed}</Badge> : null}
            </p>
            <p className="mt-1 text-[14px] text-muted">{statusLine}</p>
            {boughtFor !== null ? (
              <p className="mt-0.5 text-[14px] text-muted" data-testid="plan-price">
                {fmt(b.discount.yourPrice, { price: money(boughtFor, 2) })}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {byStripe ? (
              <Hint text={b.stripe.cardHelp}>
                <Button
                  variant="ghost"
                  icon={<CreditCard />}
                  disabled={busy !== null}
                  loading={busy === 'card'}
                  onClick={() => void changeCard()}
                >
                  {b.stripe.card}
                </Button>
              </Hint>
            ) : null}
            {a.plan !== 'free' &&
            a.planStatus !== 'canceled' &&
            // an admin's plan is the top one anyway: only a Stripe subscription they tried is theirs to stop
            (!a.admin || byStripe) &&
            !gift &&
            !lapsed ? (
              <Hint text={b.help.cancel}>
                <Button
                  variant="ghost"
                  icon={<XCircle />}
                  data-opener="cancel"
                  onClick={() => askCancel('cancel')}
                >
                  {b.cancel.button}
                </Button>
              </Hint>
            ) : null}
          </div>
        </div>
        <div className="mt-3 grid gap-x-6 gap-y-2 border-t border-line pt-3 sm:grid-cols-3">
          {[
            {
              label: b.usage.invitations,
              value:
                a.limits.activeInvitations === null
                  ? fmt(b.usage.unlimited, { used: number(a.activeInvitations) })
                  : fmt(b.usage.of, {
                      used: number(a.activeInvitations),
                      limit: number(a.limits.activeInvitations),
                    }),
            },
            { label: b.usage.guests, value: number(a.limits.guestsPerInvitation) },
            { label: b.usage.credits, value: number(a.credits), sub: b.usage.creditsHint },
          ].map((u) => (
            <dl key={u.label}>
              <dt className="text-[13px] text-muted">{u.label}</dt>
              <dd className="text-[18px] font-bold tabular-nums">{u.value}</dd>
              {u.sub ? <dd className="text-[12px] text-muted">{u.sub}</dd> : null}
            </dl>
          ))}
        </div>
      </Card>

      {kept || canceledRunning || lapsed || a.planStatus === 'canceled' ? (
        <MemoriesCard
          memories={data.memories}
          price={shown(data.memories.price)}
          paying={shown(kept?.price ?? data.memories.price)}
          busy={busy === 'memories'}
          disabled={busy !== null}
          ends={canceledRunning ? renews : null}
          onKeep={() => {
            openedFrom.current = 'memories';
            keepMemories();
          }}
          onStop={() => {
            openedFrom.current = 'memories-stop';
            setConfirmStop(true);
          }}
        />
      ) : null}

      {passes.length ? (
        <ul className="mt-4 flex flex-col gap-3" data-testid="event-passes">
          {passes.map((p) => (
            <li
              key={p.id}
              className="flex items-start gap-3 rounded-card border border-brand-line bg-brand-soft px-4 py-3"
            >
              <TicketCheck aria-hidden className="mt-0.5 size-5 shrink-0 text-brand-deep" />
              <div className="min-w-0 text-[14px]">
                <p className="font-bold">
                  <Link href={`/app/invitations/${p.id}`} className="underline-offset-2 hover:underline">
                    {fmt(b.pass.active, { event: p.title || b.pass.unnamed })}
                  </Link>
                </p>
                <p className="text-muted">
                  {fmt(b.pass.until, {
                    date: date(Date.parse(p.until) - 1, {
                      day: 'numeric',
                      month: 'long',
                      year: 'numeric',
                      timeZone: 'Asia/Jerusalem',
                    }),
                  })}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <h2 id="plans" className="mt-6 scroll-mt-20 text-[20px] font-bold">
        {b.plans}
      </h2>
      {discount ? (
        <div
          data-testid="discount"
          className="mt-4 flex items-start gap-3 rounded-card border border-brand/30 bg-brand-soft px-4 py-3.5"
        >
          <PercentCircle aria-hidden className="mt-0.5 size-6 shrink-0 text-brand" />
          <div className="min-w-0">
            <p className="text-[16px] font-bold text-brand-deep">
              {fmt(b.discount.title, { percent: number(discount.percent) })}
            </p>
            <p className="text-[13px] font-semibold text-brand-deep/80">
              {[
                b.discount.sources[discount.source],
                discountUntil ? fmt(b.discount.until, { date: discountUntil }) : b.discount.noEnd,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <p className="mt-1 text-[13px] text-muted">{b.discount.body}</p>
          </div>
        </div>
      ) : null}
      <div className="mt-4">
        <PlanCards
          compact
          t={t}
          locale={locale}
          prices={discount?.prices ?? data.prices}
          listPrices={discount ? data.prices : undefined}
          current={pastDue || canceledRunning ? undefined : a.effective}
          action={planAction}
          pass={passPrice === null ? null : { price: passPrice, action: passAction }}
        />
      </div>
      {off ? (
        // why the buttons are off
        <p className="mt-3 text-[13px] text-muted" data-testid="billing-disabled">
          {b.disabled.off}
        </p>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-[13px] text-muted">
          <ShieldCheck aria-hidden className="size-4 text-success" />
          {data.mode === 'stripe' ? b.stripe.secure : `${b.secure} ${t.site.plans.vat}`}
        </p>
      )}

      {/* under the plans, by the upgrade buttons: what every purchase is subject to (the terms, with
          cancelling a purchase and refunds), before buying */}
      <p className="mt-1.5 text-[13px] text-muted" data-testid="billing-terms">
        {b.terms.before}
        <Link
          href="/terms#plans"
          className="font-medium text-ink underline underline-offset-2 hover:text-brand-deep"
        >
          {b.terms.terms}
        </Link>
        {b.terms.middle}
        <Link
          href={legal ? '/refunds' : '/terms#cancel'}
          className="font-medium text-ink underline underline-offset-2 hover:text-brand-deep"
        >
          {b.terms.cancel}
        </Link>
        {b.terms.after}
      </p>

      <section id="credits" className="mt-12 scroll-mt-20">
        <h2 className="text-[20px] font-bold">{b.packs.title}</h2>
        <p className="mt-1 text-[14px] text-muted">{b.packs.subtitle}</p>
        {data.packsNeedPlan ? (
          // why the buttons are off
          <p className="mt-2 text-[14px]" data-testid="packs-need-plan">
            {fmt(b.packs.needPlan, { n: number(PLAN_LIMITS.pro.monthlyCredits) })}{' '}
            <a href="#plans" className="font-medium underline underline-offset-2 hover:text-brand-deep">
              {b.packs.seePlans}
            </a>
          </p>
        ) : null}
        <ul className="mt-4 grid gap-4 sm:grid-cols-3">
          {data.packs.map((p) => (
            <li key={p.product}>
              <Card padding="lg" className="flex h-full flex-col gap-2" data-pack={p.count}>
                <p className="flex items-center gap-2 text-[17px] font-bold">
                  <Coins aria-hidden className="size-5 text-brand" />
                  {fmt(b.packs.count, { n: number(p.count) })}
                </p>
                <p className="font-display text-[30px] leading-none font-bold">
                  {legal ? shown(p.price) : money(p.price)}
                </p>
                <p className="text-[13px] text-muted">
                  {fmt(b.packs.per, { price: money(data.messagePrice, 2) })}
                </p>
                <Hint text={b.help.buy}>
                  <Button
                    className="mt-auto"
                    variant="secondary"
                    disabled={off || data.packsNeedPlan || busy !== null}
                    loading={busy === p.product}
                    data-opener={p.product}
                    onClick={() => choose(p.product)}
                  >
                    {busy === p.product ? b.going : b.packs.buy}
                  </Button>
                </Hint>
              </Card>
            </li>
          ))}
        </ul>
        {off ? <p className="mt-3 text-[13px] text-muted">{b.disabled.off}</p> : null}
      </section>

      <section className="mt-12">
        <h2 className="flex items-center gap-2 text-[20px] font-bold">
          <History aria-hidden className="size-5 text-muted" />
          {b.history.title}
        </h2>
        <div className="mt-4 grid gap-5 lg:grid-cols-2">
          <Card className="overflow-hidden">
            <p className="border-b border-line px-4 py-3 text-[14px] font-semibold">{b.history.payments}</p>
            {payments.length ? (
              <ul className="divide-y divide-line text-[14px]" data-testid="payments">
                {payments.map((p) => (
                  <li key={p.key} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{p.label}</p>
                      <p className="text-[12px] text-muted">
                        {p.renewal ? `${b.history.renewal} · ` : ''}
                        {date(p.at, { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                      {p.document ? (
                        <a
                          href={p.document}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-flex min-h-6 items-center gap-1 text-[13px] underline underline-offset-2"
                          aria-label={fmt(b.history.invoiceOf, {
                            item: p.label,
                            date: date(p.at, { day: 'numeric', month: 'long', year: 'numeric' }),
                          })}
                        >
                          <FileText aria-hidden className="size-3.5" />
                          {b.history.invoice}
                        </a>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {p.amount !== null ? <span className="tabular-nums">{money(p.amount, 2)}</span> : null}
                      <Badge
                        variant={p.status === 'paid' ? 'live' : p.status === 'failed' ? 'danger' : 'neutral'}
                      >
                        {b.history.statuses[p.status]}
                      </Badge>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-[14px] text-muted">{b.history.none}</p>
            )}
          </Card>
          <Card className="overflow-hidden">
            <p className="border-b border-line px-4 py-3 text-[14px] font-semibold">{b.history.credits}</p>
            {data.history.credits.length ? (
              <ul className="divide-y divide-line text-[14px]">
                {data.history.credits.map((c, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate">
                        {c.reason === 'support' && c.delta < 0
                          ? b.history.reasons.support_removed
                          : (b.history.reasons[reasons[i] as keyof typeof b.history.reasons] ?? reasons[i])}
                      </p>
                      <p className="text-[12px] text-muted">
                        {date(c.at, { day: 'numeric', month: 'short', year: 'numeric' })}
                      </p>
                    </div>
                    <span
                      className={
                        c.delta > 0 ? 'font-semibold text-success tabular-nums' : 'text-muted tabular-nums'
                      }
                      dir="ltr"
                    >
                      {c.delta > 0 ? `+${number(c.delta)}` : number(c.delta)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-6 text-[14px] text-muted">{b.history.noCredits}</p>
            )}
          </Card>
        </div>
      </section>

      {review ? (
        <PurchaseReview
          product={review}
          plan={review === 'pro' || review === 'business' || review === 'memories'}
          vat={data.mode !== 'stripe'}
          price={shown(priceOf(review))}
          busy={busy === review}
          returnFocus={opener}
          accept={legal}
          pass={
            review === 'event' && passEvent
              ? { event: passTitle(passEvent), planEnds: canceledRunning ? renews : null }
              : null
          }
          firstCharge={
            review === 'memories' && switching
              ? fmt(b.memories.firstCharge, { date: longDate(memoriesOffer?.firstCharge ?? null) })
              : null
          }
          onConfirm={() =>
            void (review === 'memories' && switching ? switchToMemories() : buy(review, legal))
          }
          onClose={() => setReview(null)}
        />
      ) : null}

      {confirmStop && kept ? (
        <Dialog
          open
          onOpenChange={(open) => !open && setConfirmStop(false)}
          returnFocus={opener}
          title={b.memories.stopTitle}
          description={
            kept.status === 'past_due'
              ? b.memories.stopBodyNow
              : fmt(b.memories.stopBody, { date: keptUntil })
          }
          closeLabel={t.common.close}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmStop(false)}>
                {b.memories.stopKeep}
              </Button>
              <Button variant="danger" loading={busy === 'memories-stop'} onClick={() => void stopMemories()}>
                {b.memories.stop}
              </Button>
            </>
          }
        />
      ) : null}

      {confirmCancel && memoriesOffer ? (
        <CancelWithMemories
          memories={data.memories}
          price={shown(data.memories.price)}
          ends={renews}
          busy={busy === 'cancel'}
          returnFocus={opener}
          onKeep={keepMemories}
          onCancel={() => void cancel()}
          onClose={() => setConfirmCancel(false)}
        />
      ) : confirmCancel ? (
        <Dialog
          open
          onOpenChange={(open) => !open && setConfirmCancel(false)}
          returnFocus={opener}
          title={b.cancel.title}
          description={pastDue ? b.cancel.bodyNow : fmt(b.cancel.body, { date: renews })}
          closeLabel={t.common.close}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmCancel(false)}>
                {b.cancel.keep}
              </Button>
              <Button variant="danger" loading={busy === 'cancel'} onClick={() => void cancel()}>
                {b.cancel.confirm}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}
