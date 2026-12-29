'use client';

import {
  CircleAlert,
  CircleCheck,
  Copy,
  ExternalLink,
  LoaderCircle,
  MessageCircle,
  QrCode,
  TriangleAlert,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { marketing } from '@/features/marketing/events';
import { Button, Dialog, Field, Hint, Input, cn, useDir, useToast } from '@/components/app';
import { fmt } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import { NEW_SLUG_RE } from '../contracts/schemas';
import { LOCALES, RTL_LOCALES, type Locale } from '../contracts/types';
import { validateDocument, type Issue } from '../contracts/validate';
import { hostApi } from '../app/api';
import { HelpFor } from '../app/HelpFor';
import { posterColors } from '../app/poster';
import { nativeName } from '../lib/locales';
import { hostsText, issueText, sectionName } from './fields/fields';
import { useShareAuto, useShareImage } from './panels/ShareCard';
import { issueTarget } from './issues';
import { useEditor } from './state/EditorProvider';
import { useTranslations } from './translations';

type SlugState = 'current' | 'checking' | 'available' | 'taken' | 'invalid';
type PublishResponse =
  | { ok: true; slug: string; version: number; publishedAt: string; updatedAt: string; warnings: Issue[] }
  | { ok: false; code: string; issues?: Issue[] };

/**
 * Publish (§7.7, §9B.3-F): the address with a live availability check, blocking errors and warnings
 * (each row jumps to its field), the WhatsApp card, then publish → the link to share.
 */
/** A language at the end of an issue's path ('…label.ru'): the field itself is what to focus. */
const LOCALE_SUFFIX = new RegExp(`\\.(${LOCALES.join('|')})$`);

export function PublishDialog({
  onClose,
  onJump,
  flush,
  onPublished,
}: {
  onClose: () => void;
  /**
   * A row took the host to its field: the form has to be what shows (a phone shows the form or the
   * preview, one at a time), or the window just closes over the preview.
   */
  onJump?: () => void;
  flush: () => Promise<boolean>;
  /** publishing moves the row's `updatedAt`: the autosave's next save has to start from the new one */
  onPublished?: (updatedAt: string) => void;
}) {
  const { doc, guestDoc, template, meta, setMeta, publicBaseUrl, select, setLocale, setShowIssues } =
    useEditor();
  const shareAuto = useShareAuto();
  // the image WhatsApp will show with the link (the one the share screen shows)
  const shareImage = useShareImage(doc.defaultLocale);
  const { t, locale: ui, plural, date, number } = useUi();
  const { toast } = useToast();
  const e = t.editor;
  const p = e.publishDialog;
  const [slug, setSlug] = useState(meta.slug);
  const [slugState, setSlugState] = useState<SlugState>('current');
  const [phase, setPhase] = useState<'review' | 'publishing' | 'done'>('review');
  const [error, setError] = useState<string | null>(null);
  // the plan doesn't include this: a premium design, or turning off the credit — or, for an invitation
  // in the archive, one more active invitation (publishing brings it back)
  const [premium, setPremium] = useState<'premium' | 'branding' | 'scene' | 'limit' | null>(null);
  const [limit, setLimit] = useState(1);
  // the address that would be set: a hyphen still at the end of what is being typed goes (the current
  // address stays as it is, whatever its form)
  const wanted = slug === meta.slug ? slug : slug.replace(/-+$/, '');
  const base = publicBaseUrl.replace(/\/+$/, '');
  const url = `${base}/i/${phase === 'done' ? meta.slug : wanted}`;
  // a live invitation moving to another address: its link, and every link already sent, stop working
  const relink = meta.status === 'published' && wanted !== meta.slug;

  const { errors, warnings } = useMemo(
    () =>
      validateDocument({ ...guestDoc, share: { ...guestDoc.share, slug: wanted } }, template, {
        mode: 'publish',
      }),
    [guestDoc, template, wanted],
  );
  // The slug's own format is shown next to the field, not in the list.
  const listErrors = errors.filter((i) => i.path !== 'share.slug');
  // machine translations the host hasn't approved: publishing waits for them (as the server does)
  const tr = useTranslations();
  const pendingTranslations = tr?.pending() ?? [];
  const pendingLocales = [...new Set(pendingTranslations.map((r) => r.locale))];

  useEffect(() => {
    if (wanted === meta.slug) return setSlugState('current');
    if (!NEW_SLUG_RE.test(wanted)) return setSlugState('invalid');
    setSlugState('checking');
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await hostApi<{ valid: boolean; available: boolean }>(
          `/api/invitations/slug?${new URLSearchParams({ slug: wanted, id: meta.id })}`,
          { signal: ctrl.signal },
        );
        if (!res.body) return setSlugState('available'); // offline: the publish call decides
        setSlugState(!res.body.valid ? 'invalid' : res.body.available ? 'available' : 'taken');
      } catch {
        // aborted by a newer keystroke
      }
    }, 300);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [wanted, meta.slug, meta.id]);

  const jump = (issue: Issue) => {
    const target = issueTarget(issue, doc);
    if (!target) return;
    setShowIssues(true);
    onClose();
    onJump?.();
    // a text's issue names its language ("missing in Hebrew"): the field opens on that language
    const lang = LOCALE_SUFFIX.exec(issue.path)?.[1] as Locale | undefined;
    if (lang && doc.locales.includes(lang)) setLocale(lang);
    select(target, issue.path.replace(LOCALE_SUFFIX, ''));
  };

  const publish = async () => {
    setError(null);
    setPhase('publishing');
    if (!(await flush())) {
      setPhase('review');
      return setError(p.failed);
    }
    const res = await hostApi<PublishResponse>(`/api/invitations/${meta.id}/publish`, {
      method: 'POST',
      body: wanted === meta.slug ? {} : { slug: wanted },
    });
    const body = res.body;
    if (res.ok && body?.ok) {
      if (body.version === 1) marketing('inv_publish_invitation');
      onPublished?.(body.updatedAt);
      setMeta({
        slug: body.slug,
        status: 'published',
        version: body.version,
        publishedAt: body.publishedAt,
        unpublishedChanges: false,
      });
      setShowIssues(false);
      // the window itself says so ("the invitation is live!"): no toast as well, whose layer would
      // take the first Escape meant for the window
      setPhase('done');
      return;
    }
    setPhase('review');
    const failed = res.body as { code?: string; locales?: Locale[]; limit?: number } | null;
    if (failed?.code === 'slug_invalid') setSlugState('invalid');
    else if (res.status === 409) setSlugState('taken');
    else if (res.status === 422 && failed?.code === 'translations_unreviewed')
      setError(p.blockedTranslations);
    else if (res.status === 422) setShowIssues(true);
    else if (res.status === 402 && failed?.code === 'languages')
      setError(fmt(p.languagesRefused, { languages: (failed.locales ?? []).map(nativeName).join(', ') }));
    else if (res.status === 402 && failed?.code === 'plan_limit') {
      setLimit(Number(failed.limit) || 1);
      setPremium('limit');
    } else if (res.status === 402)
      setPremium(
        failed?.code === 'branding' ? 'branding' : failed?.code === 'premium_scene' ? 'scene' : 'premium',
      );
    else setError(p.failed);
  };

  const blocked =
    listErrors.length > 0 ||
    pendingTranslations.length > 0 ||
    slugState === 'taken' ||
    slugState === 'invalid' ||
    slugState === 'checking';
  // why "publish" can't be pressed yet (its hint while disabled)
  const blockedReason = listErrors.length
    ? p.blocked
    : pendingTranslations.length
      ? p.blockedTranslations
      : slugState === 'checking'
        ? p.blockedChecking
        : p.blockedSlug;
  const shownDate = (iso: string) => date(iso);
  const labelOf = (issue: Issue) => {
    if (issue.code === 'empty_section' && issue.sectionId) {
      const s = doc.sections.find((x) => x.id === issue.sectionId);
      if (s) return issueText(issue, e, sectionName(s, e, ui), shownDate);
    }
    // a couple's first name is "שם 1", as in the form
    return issueText(issue, e, undefined, shownDate, doc.eventType);
  };
  const where = (issue: Issue) => {
    const target = issueTarget(issue, doc);
    if (!target) return '';
    if (target.kind === 'panel') return e.names[target.panel];
    const s = doc.sections.find((x) => x.id === target.id);
    return s ? sectionName(s, e, ui) : '';
  };

  if (phase === 'done') {
    const message = `${hostsText(doc, doc.defaultLocale)}\n${url}`;
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={p.doneTitle}
        description={p.doneBody}
        closeLabel={t.common.close}
        help={<HelpFor area="publish" inDialog />}
        footer={
          <>
            <Button variant="secondary" icon={<ExternalLink className="icon-dir" />} asChild>
              <a href={url} target="_blank" rel="noreferrer">
                {p.open}
              </a>
            </Button>
            <Button variant="secondary" icon={<QrCode />} asChild>
              <Link href={`/app/invitations/${meta.id}/share`}>{p.moreSharing}</Link>
            </Button>
            <Button variant="whatsapp" icon={<MessageCircle />} asChild>
              <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
                {p.toShare}
              </a>
            </Button>
          </>
        }
      >
        {/* the whole link, wrapped onto more lines on a phone (a one-line box showed only its domain),
            and "copy" under it when there's no room beside it */}
        <div className="flex flex-wrap items-start gap-2">
          <LinkBox url={url} />
          <Button
            variant="secondary"
            icon={<Copy />}
            onClick={() =>
              void navigator.clipboard
                .writeText(url)
                .then(() => toast({ title: p.copied, variant: 'success' }))
            }
          >
            {p.copy}
          </Button>
        </div>
        {/* the way on from the invitation to the people it is for */}
        <div
          className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-brand-line bg-brand-soft/40 px-3.5 py-3"
          data-testid="publish-next"
        >
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-[14px] font-bold">{p.nextTitle}</p>
            <p className="mt-0.5 text-[13px] text-muted">{p.nextBody}</p>
          </div>
          <Button icon={<Users />} asChild>
            <Link href={`/app/invitations/${meta.id}/guests`}>{p.toGuests}</Link>
          </Button>
        </div>
      </Dialog>
    );
  }

  const colors = posterColors(template, doc.cover.sealColor);
  const cardTitle = doc.share.ogTitle?.[doc.defaultLocale]?.trim() || shareAuto.title(doc.defaultLocale);
  const cardDescription =
    doc.share.ogDescription?.[doc.defaultLocale]?.trim() || shareAuto.description(doc.defaultLocale);

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && phase !== 'publishing' && onClose()}
      title={meta.status === 'published' ? p.titleUpdate : p.title}
      closeLabel={phase === 'publishing' ? undefined : t.common.close}
      help={phase === 'publishing' ? undefined : <HelpFor area="publish" inDialog />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={phase === 'publishing'}>
            {t.common.cancel}
          </Button>
          <Hint text={p.publish} disabledText={blockedReason}>
            <Button
              onClick={() => void publish()}
              disabled={blocked && phase !== 'publishing'}
              loading={phase === 'publishing'}
            >
              {phase === 'publishing' ? p.publishing : p.publish}
            </Button>
          </Hint>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {meta.status === 'archived' ? (
          // not a first publish: it was taken offline, and this brings it back
          <p
            className="flex items-start gap-2 rounded-card bg-subtle px-3 py-2.5 text-[13px]"
            data-testid="publish-archived"
          >
            <CircleAlert aria-hidden size={16} strokeWidth={1.75} className="mt-px shrink-0 text-muted" />
            {p.fromArchive}
          </p>
        ) : null}
        <Field
          label={p.slug}
          help={
            slugState === 'invalid' ? undefined : relink ? (
              <span className="inline-flex items-start gap-1 font-semibold text-warning" data-testid="relink">
                <TriangleAlert aria-hidden size={14} strokeWidth={1.75} className="mt-px shrink-0" />
                {p.relink}
              </span>
            ) : (
              p.slugHelp
            )
          }
          error={slugState === 'invalid' ? p.invalid : slugState === 'taken' ? p.taken : undefined}
        >
          {/* the address keeps 10rem at least (under the domain on a narrow phone); the badge has a
              line of its own on a phone */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5" dir="ltr">
            <span className="shrink-0 text-[13px] text-muted">{base.replace(/^https?:\/\//, '')}/i/</span>
            <Input
              className="min-w-0 flex-[1_1_10rem]"
              value={slug}
              onChange={(ev) => setSlug(typedSlug(ev.target.value))}
              // done typing: no hyphen left at the end
              onBlur={() => setSlug(wanted)}
              dir="ltr"
              textAlign="start"
              spellCheck={false}
              autoComplete="off"
            />
            <SlugBadge state={slugState} />
          </div>
        </Field>

        <section aria-labelledby="publish-issues">
          <h3 id="publish-issues" className="sr-only">
            {p.title}
          </h3>
          {pendingLocales.length && tr ? (
            <ul className="mb-3 flex flex-col gap-2" data-testid="publish-translations">
              {pendingLocales.map((l) => {
                const n = pendingTranslations.filter((r) => r.locale === l).length;
                return (
                  <li
                    key={l}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-card border border-warning-line bg-warning-bg px-3 py-2.5 text-[13px] text-warning"
                  >
                    <TriangleAlert aria-hidden size={16} strokeWidth={1.75} className="shrink-0" />
                    <span className="min-w-0 flex-1">
                      {plural(p.translations, n, { n: String(n), language: e.languageIn[l] })}
                    </span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        onClose();
                        tr.review(l);
                      }}
                    >
                      {p.reviewTranslations}
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : null}
          {listErrors.length === 0 && warnings.length === 0 && !pendingLocales.length ? (
            <p className="flex items-center gap-2 rounded-card bg-success-bg px-3 py-2.5 text-[13px] font-semibold text-success">
              <CircleCheck aria-hidden size={16} strokeWidth={1.75} />
              {p.ready}
            </p>
          ) : null}
          {listErrors.length ? (
            <IssueList
              title={plural(p.errors, listErrors.length)}
              tone="error"
              issues={listErrors}
              labelOf={labelOf}
              where={where}
              onJump={jump}
              goTo={p.goTo}
            />
          ) : null}
          {warnings.length ? (
            <IssueList
              title={plural(p.warnings, warnings.length)}
              tone="warning"
              issues={warnings}
              labelOf={labelOf}
              where={where}
              onJump={jump}
              goTo={p.goTo}
              className={listErrors.length ? 'mt-3' : undefined}
            />
          ) : null}
        </section>

        <section>
          <h3 className="mb-2 text-[13px] font-semibold">{p.card}</h3>
          <div
            className="max-w-[320px] rounded-[10px] bg-[#DCF8C6] p-1.5 shadow-sm"
            dir={RTL_LOCALES.includes(doc.defaultLocale) ? 'rtl' : 'ltr'}
          >
            <div className="overflow-hidden rounded-[8px] bg-white/70">
              {shareImage.image ? (
                <img
                  src={shareImage.image}
                  alt=""
                  className="block aspect-[1200/630] w-full object-cover"
                  data-testid="publish-card-image"
                />
              ) : (
                // until the real image is drawn: the invitation's colours, not a picture of their own
                <div
                  className="aspect-[1200/630] w-full motion-safe:animate-pulse"
                  style={{ background: colors.background }}
                  aria-hidden
                />
              )}
              <div className="px-2.5 py-2" lang={doc.defaultLocale}>
                <div className="truncate text-[13px] font-semibold text-[#111]">{cardTitle}</div>
                <div className="truncate text-[12px] text-[#555]">{cardDescription}</div>
                <div className="truncate text-[11px] text-[#666]" dir="ltr">
                  {base.replace(/^https?:\/\//, '')}
                </div>
              </div>
            </div>
          </div>
        </section>

        {error ? (
          <p role="alert" className="rounded-input bg-danger/10 px-3 py-2 text-[13px] text-danger">
            {error}
          </p>
        ) : null}
        {premium ? (
          <p
            role="alert"
            data-testid="premium-needed"
            className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-input border border-brand-line bg-brand-soft px-3 py-2.5 text-[13px]"
          >
            <span className="font-semibold">
              {premium === 'branding'
                ? t.billing.upgrade.brandingTitle
                : premium === 'scene'
                  ? t.billing.upgrade.sceneTitle
                  : premium === 'limit'
                    ? t.billing.upgrade.planLimitTitle
                    : t.billing.upgrade.premiumTitle}
              :
            </span>
            {premium === 'branding'
              ? t.billing.upgrade.brandingBody
              : premium === 'scene'
                ? t.billing.upgrade.sceneBody
                : premium === 'limit'
                  ? plural(t.billing.upgrade.planLimitBody, limit, { n: number(limit) })
                  : t.billing.upgrade.premiumBody}
            <Link href="/app/billing" className="font-semibold text-brand-deep underline">
              {t.billing.upgrade.cta}
            </Link>
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}

/**
 * What the address field keeps of what is typed: a-z, 0-9 and single hyphens in place of anything
 * else ('My Slug שלום' → 'my-slug-'), never a hyphen first (so never hyphens alone). A hyphen at the
 * end stays while typing (the next word follows it); it goes at the check, the publish and the blur.
 */
export function typedSlug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+/, '')
    .slice(0, 60);
}

/**
 * The published link, read-only: all of it, on as many lines as it takes (a textbox still, to select
 * and copy by hand). The box under it, invisible, gives it its height (a textarea doesn't grow alone).
 */
function LinkBox({ url }: { url: string }) {
  const { t } = useUi();
  // the same box twice: the invisible copy is laid out like the text and sets the height
  const text = 'px-3 py-[7px] text-[14px] leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap';
  return (
    <div className="grid min-w-0 flex-[1_1_16rem]" dir="ltr">
      {/* on touch screens theme.css sets text fields to 16px (no zoom on focus): the copy follows, or
          the box is a line short and the link's end is cut off (council m34-d4-left) */}
      <span
        aria-hidden
        className={cn(
          text,
          'invisible col-start-1 row-start-1 border [@media(hover:none)_and_(pointer:coarse)]:text-[16px]',
        )}
      >
        {url}
      </span>
      <textarea
        readOnly
        rows={1}
        value={url}
        aria-label={t.editor.publishDialog.link}
        onFocus={(ev) => ev.target.select()}
        data-testid="published-link"
        className={cn(
          text,
          'col-start-1 row-start-1 w-full resize-none overflow-hidden rounded-input border border-line bg-surface text-ink',
          'focus:border-ink focus:shadow-ring focus:outline-hidden',
        )}
      />
    </div>
  );
}

/** The address's state, in the UI's direction (on a phone it has a line of its own, under the address). */
function SlugBadge({ state }: { state: SlugState }) {
  const { t } = useUi();
  const dir = useDir();
  const p = t.editor.publishDialog;
  if (state === 'checking')
    return (
      <span
        className="flex shrink-0 items-center gap-1 text-[12px] text-muted max-sm:basis-full"
        dir={dir}
        aria-live="polite"
      >
        <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />
        {p.checking}
      </span>
    );
  if (state === 'available' || state === 'current')
    return (
      <span
        className="flex shrink-0 items-center gap-1 text-[12px] font-semibold text-success max-sm:basis-full"
        dir={dir}
        aria-live="polite"
      >
        <CircleCheck aria-hidden size={14} strokeWidth={1.75} />
        {state === 'current' ? p.current : p.available}
      </span>
    );
  return null;
}

function IssueList({
  title,
  tone,
  issues,
  labelOf,
  where,
  onJump,
  goTo,
  className,
}: {
  title: string;
  tone: 'error' | 'warning';
  issues: Issue[];
  labelOf: (i: Issue) => string;
  where: (i: Issue) => string;
  onJump: (i: Issue) => void;
  goTo: string;
  className?: string;
}) {
  const Icon = tone === 'error' ? CircleAlert : TriangleAlert;
  return (
    <div className={className}>
      <p className={cn('mb-1.5 text-[13px] font-bold', tone === 'error' ? 'text-danger' : 'text-warning')}>
        {title}
      </p>
      <ul className="max-h-[240px] overflow-auto rounded-card border border-line">
        {issues.map((issue, i) => (
          <li key={`${issue.path}-${issue.code}-${i}`} className="border-b border-line last:border-b-0">
            <button
              type="button"
              onClick={() => onJump(issue)}
              className="flex w-full items-start gap-2.5 px-3 py-2.5 text-start hover:bg-subtle"
              aria-label={`${labelOf(issue)} — ${goTo}`}
            >
              <Icon
                aria-hidden
                size={16}
                strokeWidth={1.75}
                className={cn('mt-0.5 shrink-0', tone === 'error' ? 'text-danger' : 'text-warning')}
              />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px]">{labelOf(issue)}</span>
                {where(issue) ? <span className="block text-[12px] text-muted">{where(issue)}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
