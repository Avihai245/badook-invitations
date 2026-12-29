'use client';

import {
  ArrowLeft,
  Check,
  CircleAlert,
  CloudOff,
  Crown,
  ExternalLink,
  Eye,
  History,
  LoaderCircle,
  MessageCircleQuestion,
  MessageSquareText,
  Monitor,
  MoreHorizontal,
  Redo2,
  Send,
  Smartphone,
  Undo2,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { navigate } from '@/components/app/NavEffects.client';
import * as Popover from '@radix-ui/react-popover';
import { useRef } from 'react';
import { Badge, Button, Hint, IconButton, Menu, Segmented, cn, useDir } from '@/components/app';
import { HelpFor } from '@/features/invitations/app/HelpFor';
import { useReview } from '@/features/review/ui/host/ReviewProvider';
import { openSupport } from '@/features/support/open';
import { useUi } from '@/lib/i18n/client';
import type { InvitationDocument, Locale, TemplateManifest } from '../contracts/types';
import { sceneNeedsPlan } from '../renderer/scene/model';
import { isPremiumTemplate } from '../templates/tier';
import type { Device } from './Canvas';
import { hostsText } from './fields/fields';
import type { SaveStatus } from './state/useAutosave';
import { useEditor } from './state/EditorProvider';

/** The editor's top bar (§9B.3-D, app.html `.topbar`): 56px. */
export function Topbar({
  status,
  device,
  onDevice,
  onPublish,
  onVersions,
  onPreview,
  onComments,
}: {
  status: SaveStatus;
  device: Device;
  onDevice: (d: Device) => void;
  onPublish: () => void;
  /**
   * `opener`: the button it came from (on a phone, the ⋯ menu's): the drawer gives the focus back to it
   * when it closes
   */
  onVersions: (opener: HTMLElement | null) => void;
  onPreview: () => void;
  /** the family's review (features/review) — absent when the event doesn't have it */
  onComments?: (opener: HTMLElement | null) => void;
}) {
  const { doc, meta, locale, setLocale, undo, redo, canUndo, canRedo } = useEditor();
  const { t, locale: ui, plural } = useUi();
  const router = useRouter();
  const openComments = useReview()?.openCount ?? 0;
  const commentsLabel = openComments
    ? `${t.studio.review.button}, ${plural(t.studio.review.railBadge, openComments)}`
    : t.studio.review.button;
  const e = t.editor;
  const title = titleNames(doc, ui);
  const published = meta.status === 'published';
  const stage = t.status[meta.status];
  const stageShort = e.statusShort[meta.status];
  // what the drawers opened from the ⋯ menu give the focus back to (its items are gone by then)
  const more = useRef<HTMLButtonElement>(null);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-surface px-3 max-sm:gap-2 max-sm:px-2">
      <Link
        href={`/app/invitations/${meta.id}`}
        aria-label={e.back}
        title={e.back}
        className="grid size-9 shrink-0 place-items-center rounded-btn text-muted hover:bg-subtle hover:text-ink"
      >
        <ArrowLeft aria-hidden size={18} strokeWidth={1.75} className="icon-dir" />
      </Link>
      <div className="min-w-0">
        {/* a phone: a closer, slimmer badge — the hosts' names keep their room ("נועה & איתי" at 360px) */}
        <div className="flex min-w-0 items-center gap-1.5 text-[15px] font-bold max-sm:gap-1">
          <h1 className="truncate">
            {title ? (
              <>
                <bdi lang={title.lang}>{title.names}</bdi>
                <span className="max-sm:hidden">
                  {e.titleSeparator}
                  {t.eventTypes[doc.eventType]}
                </span>
              </>
            ) : (
              t.eventTypes[doc.eventType]
            )}
          </h1>
          {/* an archived invitation says so (not "not published yet"): publishing brings it back. A
              phone has a word for it, so the hosts' names keep their room; the narrowest, none (it is
              still read out) — it would run over the buttons */}
          <Badge
            variant={published ? 'live' : meta.status === 'archived' ? 'neutral' : 'draft'}
            className="max-[359px]:sr-only max-sm:px-1.5"
          >
            {stage === stageShort ? (
              stage
            ) : (
              <>
                <span className="max-sm:hidden">{stage}</span>
                <span className="sm:hidden">{stageShort}</span>
              </>
            )}
          </Badge>
          {published && meta.unpublishedChanges ? (
            <Badge variant="warning" className="max-md:hidden">
              {e.unpublishedChanges}
            </Badge>
          ) : null}
          <PremiumNotice />
        </div>
        <SaveLine status={status} />
      </div>

      <div className="mx-auto hidden items-center gap-2 lg:flex">
        <Segmented<Device>
          label={e.device}
          value={device}
          onValueChange={onDevice}
          options={[
            { value: 'mobile', label: e.mobile, icon: <Smartphone /> },
            { value: 'desktop', label: e.desktop, icon: <Monitor /> },
          ]}
        />
        {doc.locales.length > 1 ? (
          <Segmented<Locale>
            label={e.previewLanguage}
            value={locale}
            onValueChange={setLocale}
            options={doc.locales.map((l) => ({
              value: l,
              label: e.languageShort[l],
              ariaLabel: e.languageFull[l],
            }))}
          />
        ) : null}
      </div>

      <div className="ms-auto flex shrink-0 items-center gap-1.5 lg:ms-0 lg:gap-2">
        <HelpFor area="editor" hide={onComments ? [] : ['comments']} />
        <IconButton
          label={e.undo}
          tooltip
          disabledTooltip={e.undoNone}
          onClick={undo}
          disabled={!canUndo}
          aria-keyshortcuts="Control+Z Meta+Z"
        >
          <Undo2 className="icon-dir" />
        </IconButton>
        {/* phones: in the ⋯ menu, to leave room for the "?" */}
        <IconButton
          label={e.redo}
          tooltip
          disabledTooltip={e.redoNone}
          onClick={redo}
          disabled={!canRedo}
          aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
          className="max-sm:hidden"
        >
          <Redo2 className="icon-dir" />
        </IconButton>
        <div className="hidden items-center gap-2 md:flex">
          <IconButton
            label={t.support.open}
            tooltip
            onClick={() => openSupport()}
            data-testid="support-button"
          >
            <MessageCircleQuestion />
          </IconButton>
          <IconButton label={e.versions} tooltip onClick={(ev) => onVersions(ev.currentTarget)}>
            <History />
          </IconButton>
          {onComments ? (
            <Hint text={t.studio.review.buttonHint}>
              <Button
                variant="secondary"
                size="sm"
                icon={<MessageSquareText />}
                onClick={(ev) => onComments(ev.currentTarget)}
                aria-label={commentsLabel}
                data-testid="review-button"
              >
                {t.studio.review.button}
                {openComments ? (
                  <span
                    aria-hidden
                    className="-me-1 inline-grid h-5 min-w-5 place-items-center rounded-full bg-[#b42318] px-1 text-[11px] font-bold text-white"
                  >
                    {openComments}
                  </span>
                ) : null}
              </Button>
            </Hint>
          ) : null}
          <Button variant="secondary" size="sm" icon={<Eye />} onClick={onPreview}>
            {e.preview}
          </Button>
        </div>
        <div className="md:hidden">
          <Menu
            trigger={
              <IconButton ref={more} label={e.moreActions}>
                <MoreHorizontal />
              </IconButton>
            }
            items={[
              { label: e.preview, icon: <Eye />, onSelect: onPreview },
              { label: e.redo, icon: <Redo2 className="icon-dir" />, onSelect: redo, disabled: !canRedo },
              { label: e.versions, icon: <History />, onSelect: () => onVersions(more.current) },
              ...(onComments
                ? [
                    {
                      label: commentsLabel,
                      icon: <MessageSquareText />,
                      onSelect: () => onComments(more.current),
                    },
                  ]
                : []),
              { label: t.support.open, icon: <MessageCircleQuestion />, onSelect: () => openSupport() },
              { type: 'separator' as const },
              // the way on from the invitation (changes are saved as they are made)
              {
                label: e.toGuests,
                icon: <Users />,
                onSelect: () => navigate(router, `/app/invitations/${meta.id}/guests`),
              },
            ]}
          />
        </div>
        {/* phones: the icon only (still named for screen readers), so the invitation's name keeps its room */}
        <Button
          size="sm"
          icon={<Send className="icon-dir" />}
          onClick={onPublish}
          title={published ? e.publishChanges : e.publish}
        >
          <span className="max-sm:sr-only">{published ? e.publishChanges : e.publish}</span>
        </Button>
      </div>
    </header>
  );
}

/**
 * The hosts' names for the editor's title: in the UI's language, else in the invitation's default
 * language (a language just added has no names yet). null: no names yet, so the title is the event
 * type alone.
 */
export function titleNames(doc: InvitationDocument, ui: Locale): { names: string; lang: Locale } | null {
  for (const lang of doc.locales.includes(ui) ? [ui, doc.defaultLocale] : [doc.defaultLocale]) {
    const names = hostsText(doc, lang);
    if (names) return { names, lang };
  }
  return null;
}

/**
 * Publishing needs a paid plan: a premium design (manifest tier) — `design` — or an animated invitation
 * (the scroll scene, on any design whose scene isn't free) — `scene`; null when the plan has them (the 402s of the publish route).
 */
export const premiumLocked = (
  template: TemplateManifest,
  doc: Pick<InvitationDocument, 'theme'>,
  features: { premiumTemplates: boolean },
): 'design' | 'scene' | null =>
  features.premiumTemplates
    ? null
    : isPremiumTemplate(template)
      ? 'design'
      : sceneNeedsPlan(doc, template)
        ? 'scene'
        : null;

/**
 * A premium design on a plan without premium designs: a small "Premium" tag in the bar that says, as
 * early as the editor opens, that publishing it needs Pro or Business — editing goes on as usual.
 */
function PremiumNotice() {
  const { template, doc, features } = useEditor();
  const { t } = useUi();
  const dir = useDir();
  const locked = premiumLocked(template, doc, features);
  if (!locked) return null;
  // a premium design, or an animated invitation on any design
  const p = locked === 'scene' ? { ...t.editor.premium, ...t.editor.premium.scene } : t.editor.premium;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={p.label}
          title={p.body}
          data-testid="premium-notice"
          className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-full bg-[#2b2118] px-2 text-[11.5px] font-semibold text-[#f3d98b] transition-colors hover:bg-black"
        >
          <Crown aria-hidden className="size-3" />
          <span className="max-sm:sr-only">{p.badge}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          dir={dir}
          align="start"
          sideOffset={8}
          collisionPadding={12}
          className="z-[70] w-[min(300px,calc(100vw-24px))] rounded-[14px] border border-brand-line bg-surface p-4 shadow-lg outline-none data-[state=open]:animate-app-dialog-in motion-reduce:animate-none"
        >
          <p className="flex items-center gap-2 text-[14px] font-bold">
            <span
              aria-hidden
              className="grid size-7 place-items-center rounded-full bg-[#2b2118] text-[#f3d98b]"
            >
              <Crown className="size-3.5" />
            </span>
            {p.title}
          </p>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{p.body}</p>
          <Button size="sm" className="mt-3" icon={<ExternalLink className="icon-dir" />} asChild>
            {/* a new tab: the editor stays open as it is */}
            <a href="/app/billing" target="_blank" rel="noreferrer">
              {p.cta}
              <span className="sr-only"> {p.newTab}</span>
            </a>
          </Button>
          <Popover.Arrow className="fill-surface" width={12} height={6} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function SaveLine({ status }: { status: SaveStatus }) {
  const { t } = useUi();
  const s = t.editor.save;
  const busy = status === 'saving' || status === 'dirty';
  const bad = status === 'failed' || status === 'invalid' || status === 'conflict';
  const text =
    status === 'saved'
      ? s.saved
      : busy
        ? s.saving
        : status === 'offline'
          ? s.offline
          : status === 'invalid'
            ? s.invalid
            : s.failed;
  // the narrowest phones: a word or two that fit beside the names (the whole line is still read out)
  const short =
    status === 'saved'
      ? s.short.saved
      : busy
        ? s.saving
        : status === 'offline'
          ? s.short.offline
          : s.short.failed;
  const Icon =
    status === 'saved' ? Check : busy ? LoaderCircle : status === 'offline' ? CloudOff : CircleAlert;
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex min-w-0 items-center gap-1 text-[12px]', bad ? 'text-danger' : 'text-muted')}
    >
      <Icon
        aria-hidden
        size={12}
        strokeWidth={1.75}
        className={cn('shrink-0', busy && 'motion-safe:animate-spin')}
      />
      <span className="truncate max-[360px]:sr-only">{text}</span>
      <span aria-hidden className="truncate min-[360px]:hidden">
        {short}
      </span>
    </div>
  );
}
