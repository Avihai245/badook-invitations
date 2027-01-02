'use client';

import { Clapperboard, Crown, LayoutGrid } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { cn, PageHeader, PaletteDots, Segmented } from '@/components/app';
import { UpgradeDialog, type UpgradeReason } from '@/features/billing/UpgradeDialog.client';
import { StudioEntry } from '@/features/art-direction/ui/StudioEntry';
import type { UiLocale } from '@/lib/i18n/app';
import { useUi } from '@/lib/i18n/client';
import { EVENT_TYPES, type EventType, type Locale, type TemplateManifest } from '../../contracts/types';
import type { AssetBases } from '../../renderer/assets';
import { templateFileUrl } from '../../renderer/assets';
import { TEMPLATES } from '../../templates/registry';
import { opensStartWizard } from '../onboarding/address';
import { noteJustMade } from '../../editor/just-made';
import { readAnswers } from '../onboarding/answers';
import { useFollowAddress } from '../onboarding/follow-address';
import { posterImage, posterSample, type PosterText } from '../poster';
import { TemplatePoster, type PosterTemplate } from '../TemplatePoster';
import { AssistantWizard, assistantLocale } from './AssistantWizard';
import { createInvitation } from './create';
import { CreateWizard, type WizardSeed } from './CreateWizard';
import { fromStart } from './from-start';
import { PreviewDialog, createHelpHide, type CreateMode, type DesignChoice } from './PreviewDialog';
import { usePreviewVideos } from './preview-videos';
import { EVENT_ICONS } from '../event-icons';
import { HelpFor } from '../HelpFor';

/** Every design, the animated ones (made as a scroll scene — renderer/scene), or those of an event type. */
type Filter = EventType | 'all' | 'animated';

/**
 * The gallery's event-type chips: every type at least one design is made for, in the contract's
 * order (EVENT_TYPES), with how many designs each has. A design shows under each of its types.
 */
export function eventTypeFilters(
  manifests: readonly Pick<TemplateManifest, 'categories'>[],
): { type: EventType; count: number }[] {
  return EVENT_TYPES.map((type) => ({
    type,
    count: manifests.filter((m) => m.categories.includes(type)).length,
  })).filter((f) => f.count > 0);
}

/** A design made as a film: its backdrop moves as the guest scrolls (manifest `scene`). */
export const isAnimated = (manifest: Pick<TemplateManifest, 'scene'>) => !!manifest.scene?.enabled;

/**
 * A design to open the preview dialog on right away, from a link's `?template=<id>` (the support
 * chat's own `<templates>` list, chat.ts, names real ids for this). An id that doesn't exist, or isn't
 * listed (unless `admin`), opens nothing — the gallery itself, same as without the query string.
 */
export function initialPreview(id: string | null | undefined, admin: boolean): string | null {
  if (!id) return null;
  const entry = TEMPLATES.get(id);
  return entry && (entry.manifest.listed || admin) ? id : null;
}

/**
 * The address once a preview opened from a link (`?template=`) closes: without the parameter, so a
 * reload shows the gallery rather than that preview again — and still the gallery (`?gallery=1`), not
 * the start wizard, when nothing else asks for it. Null: the address has no `?template=`.
 */
export function previewClosedHref(href: string): string | null {
  const url = new URL(href);
  if (!url.searchParams.has('template')) return null;
  url.searchParams.delete('template');
  if (opensStartWizard(Object.fromEntries(url.searchParams))) url.searchParams.set('gallery', '1');
  return url.pathname + url.search + url.hash;
}

/** The history entry a preview opened from a card adds: the design's id under this key. */
export const PREVIEW_STEP = 'galleryPreview';
/** On that entry once the preview went on to its wizard ("fill in by hand", "quick create with AI"). */
export const WIZARD_STEP = 'galleryWizard';

/** The wizard a design's preview went on to: the design and choices, and which of the two. */
interface Wizard {
  seed: WizardSeed;
  mode: CreateMode;
}

/** The step goes (the Back this sets off finds what it stood for closed already). */
function stepBack(stepped: { current: boolean }) {
  stepped.current = false;
  window.history.back();
}

/**
 * The preview or wizard shown, and the browser's history around them. A preview opened from a card is
 * a step of its own, like a screen: the phone's (or the browser's) Back closes it and leaves the host
 * in the gallery as it was, filter and all, instead of leaving the gallery; closing it any other way
 * takes that step back, and a reload on it opens it again. The wizard it goes on to takes over its step
 * (council r19-n0): Back closes the wizard the same way. Forward onto a step opens again what Back
 * closed (r19-n1) — the preview, or the wizard with its design and choices (what was typed is gone), so
 * no Back or Forward press does nothing. A preview opened from a link (`?template=`) stands on the
 * link's own entry: closing it takes the parameter off the address (previewClosedHref); its wizard gets
 * a step of its own.
 */
function useSteps(initialTemplateId: string | null, admin: boolean) {
  const [preview, setPreview] = useState<string | null>(() => initialPreview(initialTemplateId, admin));
  const [wizard, setWizard] = useState<Wizard | null>(null);
  /** a step of the history stands for the open preview or wizard */
  const stepped = useRef(false);
  /** the wizard opened last: Forward onto its step opens it again */
  const last = useRef<Wizard | null>(null);

  /** Shows what an entry of the history stands for: Back, Forward, a reload on a step. */
  const follow = useCallback(
    (state: unknown) => {
      const step = (state && typeof state === 'object' ? state : {}) as Record<string, unknown>;
      const id = step[PREVIEW_STEP];
      if (typeof id !== 'string' || !initialPreview(id, admin)) {
        stepped.current = false;
        setPreview(null);
        setWizard(null);
        return;
      }
      stepped.current = true;
      // a wizard this page no longer has (a reload, Back from the editor): its design's preview
      const again = step[WIZARD_STEP] && last.current?.seed.templateId === id ? last.current : null;
      setWizard(again);
      setPreview(again ? null : id);
    },
    [admin],
  );
  useEffect(() => {
    if (typeof window.history.state?.[PREVIEW_STEP] === 'string') follow(window.history.state);
    const onPop = (event: PopStateEvent) => follow(event.state);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [follow]);

  const open = useCallback((id: string) => {
    setPreview(id);
    if (stepped.current) return;
    // (the same address: Next.js copies its own state into the entry)
    window.history.pushState({ [PREVIEW_STEP]: id }, '');
    stepped.current = true;
  }, []);
  const close = useCallback(() => {
    setPreview(null);
    if (stepped.current) return stepBack(stepped);
    const href = previewClosedHref(window.location.href);
    // null, not history.state: Next learns the new address and a refresh keeps it (commit dfcdd24)
    if (href) window.history.replaceState(null, '', href);
  }, []);
  /** The preview goes on to its wizard, on the preview's step (or a step of its own). */
  const startWizard = useCallback((next: Wizard) => {
    last.current = next;
    setPreview(null);
    setWizard(next);
    const step = { [PREVIEW_STEP]: next.seed.templateId, [WIZARD_STEP]: true };
    if (stepped.current) return window.history.replaceState(step, '');
    const href = previewClosedHref(window.location.href);
    if (href) window.history.replaceState(null, '', href);
    window.history.pushState(step, '');
    stepped.current = true;
  }, []);
  /** "fill in by hand" from the AI's questionnaire: the same wizard's step */
  const switchWizard = useCallback((mode: CreateMode) => {
    if (last.current) last.current = { ...last.current, mode };
    setWizard((w) => (w ? { ...w, mode } : null));
  }, []);
  const closeWizard = useCallback(() => {
    setWizard(null);
    if (stepped.current) stepBack(stepped);
  }, []);
  return { preview, open, close, wizard, startWizard, switchWizard, closeWizard };
}

/**
 * A row of chips that scrolls sideways (a phone's): the pressed one brought to the middle of it, so the
 * filter the gallery opened on (the start wizard's kind of event) is seen and not left off the screen
 * while every chip in sight looks unselected.
 */
export function revealPressed(row: HTMLElement): void {
  const chip = row.querySelector<HTMLElement>('[aria-pressed="true"]');
  if (!chip || row.scrollWidth <= row.clientWidth) return;
  const r = row.getBoundingClientRect();
  const c = chip.getBoundingClientRect();
  // (the same in both directions: a right-to-left row's scrollLeft runs from 0 down)
  row.scrollLeft += c.left + c.width / 2 - (r.left + r.width / 2);
}

/** The designs a chip shows. */
export const matchesFilter = (manifest: Pick<TemplateManifest, 'categories' | 'scene'>, filter: Filter) =>
  filter === 'all' || (filter === 'animated' ? isAnimated(manifest) : manifest.categories.includes(filter));

/** Whether a design's preview offers "quick create with AI" (the questionnaire writes Hebrew or English). */
export const offersAi = (templateId: string, ui: UiLocale) => assistantLocale(templateId, ui) !== null;

/** The cards drawn with the page (the first screens, a phone's or a computer's); the rest as they near the screen. */
const DRAWN_FIRST = 8;

const never = () => () => undefined;

/**
 * The fonts a page of posters and previews writes in: the posters' own with the page, every design's and
 * the font library's (the previews' "Fonts") once a preview opens. Files of the build (poster-art.ts); a
 * build without them: the rules themselves.
 */
export type GalleryFonts = { posters: string; previews: string } | { css: string };

/** Dev/QA: the same fixture files on every card instead of the templates' own previews. */
export interface DevPreviews {
  image: string | null;
  video: string;
}

/**
 * Template gallery (§7.1, §9B.3-B): filter chips by event type, 9:16 posters (the preview video plays
 * muted on hover, or on touch screens when the card is in view), a preview dialog with a live phone, then
 * the editor: at once with the start wizard's details in (./from-start), else after the 3-step wizard.
 */
export function TemplateGallery({
  bases,
  fonts,
  devPreviews = null,
  moreLanguages = true,
  aiLocked = false,
  aiHidden = false,
  premiumLocked = false,
  admin = false,
  studio = null,
  initialTemplateId = null,
  initialType = null,
}: {
  bases: AssetBases;
  fonts: GalleryFonts;
  devPreviews?: DevPreviews | null;
  /** the host may use languages beyond Hebrew and English (feature `languages`) */
  moreLanguages?: boolean;
  /** the host's plan doesn't include "quick create with AI": its button opens the upgrade pitch */
  aiLocked?: boolean;
  /** …and it isn't mentioned at all (a host with nothing published yet) */
  aiHidden?: boolean;
  /** the plan doesn't publish premium designs: they come after the others, under their own heading */
  premiumLocked?: boolean;
  /** the platform's admins also see the unlisted designs (manifest `listed: false`), marked */
  admin?: boolean;
  /** "design it from my photos" (feature `art_direction`): on, offered as an upgrade, or not shown */
  studio?: { access: 'on' | 'plan'; cinematic: boolean } | null;
  /**
   * From the page's own `?template=` (e.g. a link from the support chat): opens straight to it. Only
   * read once, on mount — the page keys this component by it (NewInvitationPage), so a new link while
   * already here mounts a fresh instance rather than relying on an update to this prop alone.
   */
  initialTemplateId?: string | null;
  /** the kind of event chosen in the start wizard (`?type=`): the gallery opens filtered by it */
  initialType?: EventType | null;
}) {
  const { t, locale, plural, number } = useUi();
  const router = useRouter();
  const videos = usePreviewVideos();
  const [filter, setFilter] = useState<Filter>(initialType ?? 'all');
  const [previewLocale, setPreviewLocale] = useState<Locale>(locale);
  const {
    preview,
    open: openPreview,
    close: closePreview,
    wizard,
    startWizard,
    switchWizard,
    closeWizard,
  } = useSteps(initialTemplateId, admin);
  // Back onto the start wizard's address with the designs still shown: the wizard, in full
  useFollowAddress('gallery');
  /** the card the preview was opened from: the focus goes back to it when the preview or the wizard closes */
  const opener = useRef<HTMLElement | null>(null);
  const chipRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (chipRow.current) revealPressed(chipRow.current);
  }, []);

  /** the invitation being made straight from a preview, and what stopped it */
  const [making, setMaking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [upgrade, setUpgrade] = useState<UpgradeReason | null>(null);
  // the previews' fonts, from the first one opened on
  const [opened, setOpened] = useState(false);
  if (preview && !opened) setOpened(true);

  const seedFor = (templateId: string, choice: DesignChoice): WizardSeed => ({
    templateId,
    ...choice,
    // the type the gallery was filtered by, when this design is made for it
    eventType:
      filter !== 'all' &&
      filter !== 'animated' &&
      TEMPLATES.get(templateId)?.manifest.categories.includes(filter)
        ? filter
        : null,
  });
  /** The invitation this design makes from the start wizard's details (null: the create wizard asks). */
  const readyFor = (templateId: string, choice: DesignChoice) => {
    const entry = TEMPLATES.get(templateId);
    return entry
      ? fromStart(readAnswers(), seedFor(templateId, choice), entry.manifest, {
          ui: locale,
          moreLanguages,
          fields: t.wizard.fields,
        })
      : null;
  };
  // (this tab's storage: the server, and the page as it hydrates, know nothing of it)
  const ready = useSyncExternalStore(
    never,
    () => !!preview && !!readyFor(preview, { paletteId: null, fontPairId: null }),
    () => false,
  );

  /** "Use this design": the invitation, at once when its details are in; else the wizard that asks. */
  async function use(templateId: string, choice: DesignChoice, mode: CreateMode) {
    const invitation = mode === 'manual' ? readyFor(templateId, choice) : null;
    if (!invitation) return startWizard({ mode, seed: seedFor(templateId, choice) });
    setMaking(true);
    setFailed(false);
    const made = await createInvitation(invitation, readAnswers());
    // the button keeps turning until the editor replaces this page, on the preview's step of the history
    if (made.kind === 'created') {
      noteJustMade(made.id);
      return router.replace(`/app/invitations/${made.id}/edit`);
    }
    if (made.kind === 'signed_out')
      return router.push(`/login?next=${encodeURIComponent('/app/invitations/new')}`);
    setMaking(false);
    if (made.kind === 'limit') setUpgrade(made.reason);
    else setFailed(true);
  }

  const templates = useMemo(
    () =>
      [...TEMPLATES.values()]
        .filter(({ manifest }) => manifest.listed || admin)
        .map(({ manifest }) => ({
          manifest,
          image: devPreviews ? devPreviews.image : posterImage(manifest, bases),
          video: devPreviews ? devPreviews.video : templateFileUrl(manifest.id, manifest.previewVideo, bases),
          // the poster speaks the preview language (the switch above the gallery)
          sample: posterSample(manifest.id, previewLocale),
        })),
    [bases, previewLocale, devPreviews, admin],
  );
  const visible = templates.filter(({ manifest }) => matchesFilter(manifest, filter));
  // the designs this host can publish first; the premium ones apart, so nobody fills one in unknowingly
  const apart = (x: (typeof templates)[number]) => premiumLocked && x.manifest.tier === 'premium';
  const groups = [visible.filter((x) => !apart(x)), visible.filter(apart)] as const;
  // the "?" names the buttons the previews end with
  const helpHide = useMemo(
    () =>
      createHelpHide(templates.map(({ manifest }) => !aiHidden && offersAi(manifest.id, locale as UiLocale))),
    [templates, locale, aiHidden],
  );
  const chips = useMemo(() => {
    const animated = templates.filter((x) => isAnimated(x.manifest)).length;
    return [
      { type: 'all' as const, count: templates.length },
      // the animated designs, right after "all" (a style, not an event type)
      ...(animated ? [{ type: 'animated' as const, count: animated }] : []),
      ...eventTypeFilters(templates.map((x) => x.manifest)),
    ];
  }, [templates]);

  return (
    <div className="mx-auto max-w-[1760px] px-4 pt-6 pb-16 sm:px-6 sm:pt-8">
      {'css' in fonts ? (
        <style dangerouslySetInnerHTML={{ __html: fonts.css }} />
      ) : (
        <>
          <link rel="stylesheet" href={fonts.posters} />
          {opened ? <link rel="stylesheet" href={fonts.previews} /> : null}
        </>
      )}
      <PageHeader
        title={t.gallery.title}
        help={<HelpFor area="gallery" hide={helpHide} />}
        description={t.gallery.subtitle}
        actions={
          <Segmented<Locale>
            label={t.gallery.previewLanguage}
            value={previewLocale}
            onValueChange={setPreviewLocale}
            options={[
              { value: 'he', label: t.common.hebrew },
              { value: 'en', label: t.common.english },
            ]}
          />
        }
      />
      {studio ? (
        <StudioEntry access={studio.access} cinematic={studio.cinematic} moreLanguages={moreLanguages} />
      ) : null}
      {/* phones: one row that scrolls sideways; wider screens: the chips wrap */}
      <div
        ref={chipRow}
        role="group"
        aria-label={t.gallery.filterLabel}
        className="-mx-4 mt-5 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&::-webkit-scrollbar]:hidden"
      >
        {chips.map(({ type, count }) => {
          const Icon = type === 'all' ? LayoutGrid : type === 'animated' ? Clapperboard : EVENT_ICONS[type];
          const on = filter === type;
          return (
            <button
              key={type}
              type="button"
              aria-pressed={on}
              data-filter={type}
              onClick={() => setFilter(type)}
              className={cn(
                'inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border ps-3 pe-2 text-[13px] font-medium whitespace-nowrap transition-colors duration-150 motion-reduce:transition-none',
                on
                  ? 'border-ink bg-inverse text-white shadow-sm'
                  : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-subtle',
              )}
            >
              <Icon aria-hidden className={cn('size-4 shrink-0', on ? 'text-white/85' : 'text-brand')} />
              {type === 'all' ? t.gallery.all : type === 'animated' ? t.gallery.animated : t.eventTypes[type]}
              <span
                aria-hidden
                className={cn(
                  'min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-semibold tabular-nums',
                  on ? 'bg-white/20 text-white' : 'bg-subtle text-ink/70',
                )}
              >
                {number(count)}
              </span>
            </button>
          );
        })}
      </div>
      <p aria-live="polite" className="sr-only">
        {plural(t.gallery.results, visible.length, { n: number(visible.length) })}
      </p>
      {visible.length ? (
        groups.map((group, i) =>
          group.length ? (
            <section
              key={i}
              aria-labelledby={i ? 'gallery-premium' : undefined}
              data-gallery-group={i ? 'premium' : 'plan'}
            >
              {i ? (
                <div className="mt-10 border-t border-line pt-6">
                  <h2 id="gallery-premium" className="flex items-center gap-1.5 text-[18px] font-bold">
                    <Crown aria-hidden className="size-4.5 text-brand" />
                    {t.gallery.premiumTitle}
                  </h2>
                  <p className="mt-0.5 text-[13.5px] text-muted">{t.gallery.premiumHint}</p>
                </div>
              ) : null}
              <ul className="mt-6 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
                {group.map(({ manifest, image, video, sample }, at) => (
                  <li key={manifest.id}>
                    <GalleryCard
                      name={manifest.name[locale as UiLocale] ?? manifest.name.en ?? manifest.id}
                      premium={manifest.tier === 'premium'}
                      animated={isAnimated(manifest)}
                      unlisted={!manifest.listed}
                      categories={manifest.categories.map((c) => t.eventTypes[c]).join(' · ')}
                      palette={manifest.tokens.palette}
                      template={manifest}
                      locale={previewLocale}
                      image={image}
                      video={video}
                      sample={sample}
                      videos={videos}
                      first={(i ? groups[0].length : 0) + at < DRAWN_FIRST}
                      onOpen={(card) => {
                        opener.current = card;
                        setFailed(false);
                        openPreview(manifest.id);
                      }}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )
      ) : (
        <p className="mt-10 text-center text-muted">{t.gallery.noResults}</p>
      )}
      {preview ? (
        <PreviewDialog
          templateId={preview}
          locale={previewLocale}
          onLocaleChange={setPreviewLocale}
          onClose={closePreview}
          returnFocus={opener}
          ai={!aiHidden && offersAi(preview, locale as UiLocale)}
          premiumLocked={premiumLocked}
          aiLocked={aiLocked}
          ready={ready}
          creating={making}
          error={failed ? t.wizard.errors.create : null}
          onUse={(choice, how) => void use(preview, choice, how)}
        />
      ) : null}
      {upgrade ? <UpgradeDialog reason={upgrade} onClose={() => setUpgrade(null)} /> : null}
      {wizard?.mode === 'ai' ? (
        <AssistantWizard
          seed={wizard.seed}
          locked={aiLocked}
          onClose={closeWizard}
          onManual={() => switchWizard('manual')}
          returnFocus={opener}
        />
      ) : wizard ? (
        <CreateWizard
          seed={wizard.seed}
          onClose={closeWizard}
          moreLanguages={moreLanguages}
          returnFocus={opener}
        />
      ) : null}
    </div>
  );
}

/**
 * True once the element is within a screen of view (or from the start, `first`): a poster's scenery runs
 * to hundreds of SVG elements, and some 60 of them at once kept a phone from answering the first taps.
 */
function useNear(first: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(first);
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setNear(true);
      },
      { rootMargin: '100% 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  return { ref, near };
}

function GalleryCard({
  name,
  premium,
  animated = false,
  unlisted = false,
  categories,
  palette,
  template,
  locale,
  image,
  video,
  sample,
  videos,
  first,
  onOpen,
}: {
  name: string;
  premium: boolean;
  animated?: boolean;
  unlisted?: boolean;
  categories: string;
  palette: { bg: string; accent: string; ink: string };
  template: PosterTemplate;
  locale: Locale;
  image: string | null;
  video: string | null;
  sample: PosterText;
  videos: ReturnType<typeof usePreviewVideos>;
  /** drawn with the page, not as it nears the screen */
  first: boolean;
  /** with the card's own button (the focus comes back to it) */
  onOpen: (card: HTMLElement) => void;
}) {
  const { t, fmt } = useUi();
  const { ref: card, near } = useNear(first);
  const ref = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  // a preview that can't load (not produced yet, offline) leaves the poster
  const [failed, setFailed] = useState(false);
  const { register } = videos;
  // a stable ref callback: a new one each render would unregister and register the video every time
  const attach = useCallback(
    (el: HTMLVideoElement | null) => {
      ref.current = el;
      return register(el);
    },
    [register],
  );
  return (
    <button
      ref={card}
      type="button"
      onClick={(e) => onOpen(e.currentTarget)}
      onMouseEnter={() => videos.hover(ref.current, true)}
      onMouseLeave={() => videos.hover(ref.current, false)}
      aria-label={
        fmt(t.gallery.playPreview, { name }) +
        (animated ? ` (${t.gallery.animatedBadge})` : '') +
        (premium ? ` (${t.gallery.premium})` : '')
      }
      className="group block w-full text-start"
    >
      <TemplatePoster
        template={template}
        locale={locale}
        text={sample}
        image={image}
        frameOnly={!near}
        play={!playing}
        badge={
          premium || animated || unlisted ? (
            <span className="flex flex-wrap gap-[1.5cqw]">
              {animated ? <AnimatedBadge label={t.gallery.animatedBadge} /> : null}
              {premium ? <PremiumBadge label={t.gallery.premium} /> : null}
              {unlisted ? (
                <span className="inline-flex items-center rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-semibold text-white">
                  {t.gallery.unlisted}
                </span>
              ) : null}
            </span>
          ) : null
        }
        className="transition-[transform,box-shadow] duration-250 group-hover:-translate-y-1 group-hover:shadow-lg motion-reduce:transition-none motion-reduce:group-hover:translate-y-0"
      >
        {near && video && !failed ? (
          <video
            ref={attach}
            src={video}
            muted
            playsInline
            loop
            preload="none"
            aria-hidden
            data-playing={playing ? '' : undefined}
            onPlaying={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => {
              setPlaying(false);
              setFailed(true);
            }}
            className={cn(
              'absolute inset-0 size-full object-cover transition-opacity duration-300 motion-reduce:transition-none',
              playing ? 'opacity-100' : 'opacity-0',
            )}
          />
        ) : null}
      </TemplatePoster>
      <div className="mt-2.5">
        <div className="flex items-center justify-between gap-2 text-[15px] font-bold">
          <span className="truncate">{name}</span>
          <PaletteDots palette={palette} />
        </div>
        <div className="mt-0.5 text-[12px] text-muted">{categories}</div>
      </div>
    </button>
  );
}

/** Animated designs (made as a film) wear a small tag on their poster. */
function AnimatedBadge({ label }: { label: string }) {
  return (
    <span
      data-animated=""
      className="inline-flex h-[22px] items-center gap-1 rounded-full bg-black/60 px-2 text-[11px] font-semibold text-white shadow-sm backdrop-blur-[2px]"
    >
      <Clapperboard aria-hidden size={12} className="text-[#9CC3FF]" />
      {label}
    </span>
  );
}

/** Premium designs wear a small tag on their poster. */
function PremiumBadge({ label }: { label: string }) {
  return (
    <span
      data-premium=""
      className="inline-flex h-[22px] items-center gap-1 rounded-full bg-black/60 px-2 text-[11px] font-semibold text-white shadow-sm backdrop-blur-[2px]"
    >
      <Crown aria-hidden size={12} className="text-[#F3D98B]" />
      {label}
    </span>
  );
}
