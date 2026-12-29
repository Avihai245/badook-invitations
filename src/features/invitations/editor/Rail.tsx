'use client';

import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type Modifier,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  BedDouble,
  Bus,
  CalendarClock,
  CalendarDays,
  Camera,
  Images,
  CaseSensitive,
  Clock,
  EyeOff,
  Gift,
  GripVertical,
  Heart,
  HeartHandshake,
  Image,
  ImagePlus,
  Languages,
  Layers,
  ListPlus,
  Lock,
  Mail,
  MapPin,
  MapPinned,
  MessageCircle,
  Music,
  Palette,
  PartyPopper,
  PenLine,
  Plus,
  Quote,
  Settings2,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Type,
  Users,
  UtensilsCrossed,
  LayoutTemplate,
  WandSparkles,
  type LucideIcon,
} from 'lucide-react';
import * as Popover from '@radix-ui/react-popover';
import { useDeferredValue, useId, useMemo, useState } from 'react';
import { Switch, cn, rovingKeyDown, useDir } from '@/components/app';
import { useReview } from '@/features/review/ui/host/ReviewProvider';
import { fmt } from '@/lib/i18n/app';
import { SectionHelp, sectionHelpKey } from './SectionHelp';
import { PANEL_HELP } from './panel-help';
import { HelpFor } from '../app/HelpFor';
import { useUi } from '@/lib/i18n/client';
import type { Section, V2_SECTION_TYPES } from '../contracts/types';
import { validateDocument } from '../contracts/validate';
import { availableEntries, insertionIndex, LOCKED_TYPES, newSection, type CatalogKey } from './catalog';
import { sectionName } from './fields/fields';
import { focusEditorForm } from './form-focus';
import { insertAt, moveAt } from './paths';
import { withoutPresentation } from './presentation';
import {
  CINEMATIC_PANELS,
  DESIGN_PANELS,
  SETTINGS_PANELS,
  useEditor,
  type PanelId,
  type RailTab,
} from './state/EditorProvider';

type IconKey =
  | CatalogKey
  | 'cover'
  | 'hero'
  | 'footer'
  | PanelId
  | Exclude<(typeof V2_SECTION_TYPES)[number], 'custom'>
  | 'custom_media';

export const SECTION_ICONS: Record<IconKey, LucideIcon> = {
  // v2 section types (custom_media: the `custom` type — `custom` is the free-text section's)
  parents: HeartHandshake,
  when: CalendarClock,
  where: MapPinned,
  quote: Quote,
  custom_media: ImagePlus,
  live_gallery: Images,
  cover: Mail,
  hero: Image,
  countdown: Clock,
  story: Heart,
  venues: MapPin,
  timeline: ListPlus,
  transport: Bus,
  accommodation: BedDouble,
  dress_code: Sparkles,
  menu: UtensilsCrossed,
  activities: PartyPopper,
  custom: PenLine,
  faq: MessageCircle,
  gallery: Camera,
  gifts: Gift,
  reveal: WandSparkles,
  rsvp: Users,
  footer: Type,
  palette: Palette,
  fonts: CaseSensitive,
  style: SlidersHorizontal,
  studio: WandSparkles,
  template: LayoutTemplate,
  music: Music,
  event: CalendarDays,
  languages: Languages,
  share: Share2,
};

/**
 * Sections move up and down only, and a row stays inside the visible list. Held past the list's edge, a
 * row's offset would add to the list's scroll area, and the auto-scroll would chase it on into empty
 * space without end (a phone's sheet, a finger held near its bottom); kept inside, the list scrolls only
 * as far as its last section.
 */
export const restrictToList: Modifier = ({ transform, draggingNodeRect, scrollableAncestorRects }) => {
  const list = scrollableAncestorRects[0];
  let y = transform.y;
  if (draggingNodeRect && list) {
    if (draggingNodeRect.top + y < list.top) y = list.top - draggingNodeRect.top;
    else if (draggingNodeRect.bottom + y > list.bottom) y = list.bottom - draggingNodeRect.bottom;
  }
  return { ...transform, x: 0, y };
};

export const iconOf = (section: Section): LucideIcon =>
  SECTION_ICONS[
    section.type === 'text'
      ? section.data.kind
      : section.type === 'custom'
        ? 'custom_media'
        : (section.type as IconKey)
  ];

/** Hidden between 1024 and 1279px, where the rail collapses to 64px of icons (§9B.3-D). */
const COMPACT_HIDE = 'lg:max-xl:hidden';
const COMPACT_SR = 'lg:max-xl:sr-only';

/** The editor's rail (§9B.3-D): tabs Sections · Design · Settings; the section list reorders by drag. */
export function Rail({
  onNavigate,
  onDragging,
}: {
  onNavigate?: () => void;
  /** a section is being moved (by pointer or keyboard) — e.g. the sheet then leaves Escape to the move */
  onDragging?: (on: boolean) => void;
}) {
  const { railTab, setRailTab } = useEditor();
  const review = useReview();
  const { t } = useUi();
  const r = t.editor.rail;
  const id = useId();
  const tabs: { value: RailTab; label: string; Icon: LucideIcon }[] = [
    { value: 'sections', label: r.tabs.sections, Icon: Layers },
    { value: 'design', label: r.tabs.design, Icon: Palette },
    { value: 'settings', label: r.tabs.settings, Icon: Settings2 },
  ];
  return (
    <aside aria-label={r.label} className="flex min-h-0 flex-col bg-surface">
      <div className="flex gap-1 border-b border-line px-3 py-2.5 lg:max-xl:flex-col lg:max-xl:px-2">
        <div
          role="tablist"
          aria-label={r.label}
          onKeyDown={rovingKeyDown}
          className="flex flex-1 gap-1 lg:max-xl:flex-col"
        >
          {tabs.map(({ value, label, Icon }) => {
            const on = railTab === value;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                id={`${id}-tab-${value}`}
                aria-selected={on}
                aria-controls={`${id}-panel-${value}`}
                tabIndex={on ? 0 : -1}
                data-roving-item=""
                title={label}
                onClick={() => setRailTab(value)}
                className={cn(
                  'inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-btn text-[13px] lg:max-xl:h-9 lg:max-xl:flex-none',
                  on ? 'bg-subtle font-semibold text-ink' : 'text-muted hover:text-ink',
                )}
              >
                <Icon aria-hidden size={15} strokeWidth={1.75} className="shrink-0" />
                <span className={COMPACT_SR}>{label}</span>
              </button>
            );
          })}
        </div>
        <HelpFor
          area="rail"
          hide={review?.access === 'on' ? [] : ['comments']}
          className="size-8 shrink-0 lg:max-xl:size-9"
        />
      </div>
      <div
        role="tabpanel"
        id={`${id}-panel-${railTab}`}
        aria-labelledby={`${id}-tab-${railTab}`}
        className="min-h-0 flex-1 overflow-auto p-2"
      >
        {railTab === 'sections' ? (
          <SectionList onNavigate={onNavigate} onDragging={onDragging} />
        ) : (
          <PanelList
            label={railTab === 'design' ? r.designLabel : r.settingsLabel}
            panels={railTab === 'design' ? DESIGN_PANELS : SETTINGS_PANELS}
            onNavigate={onNavigate}
          />
        )}
      </div>
      {railTab === 'sections' ? <AddSection onAdded={onNavigate} /> : null}
    </aside>
  );
}

// ─── rows ──────────────────────────────────────────────────────────────────────────────────────

function RowShell({
  selected,
  off,
  children,
  className,
  style,
  innerRef,
}: {
  selected: boolean;
  off?: boolean;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  innerRef?: (el: HTMLLIElement | null) => void;
}) {
  return (
    <li
      ref={innerRef}
      style={style}
      className={cn(
        'relative flex h-11 items-center gap-2.5 rounded-btn px-2.5 hover:bg-subtle lg:max-xl:justify-center lg:max-xl:px-0',
        selected && 'bg-subtle font-semibold',
        off && 'text-muted',
        className,
      )}
    >
      {selected ? (
        <span aria-hidden className="absolute inset-y-2 start-0 w-[3px] rounded-[3px] bg-ink" />
      ) : null}
      {children}
    </li>
  );
}

/** A section's dot: something to check (yellow), or something that blocks publishing (red). */
export type IssueMark = 'warning' | 'error';

function RowButton({
  icon: Icon,
  name,
  selected,
  onClick,
  flagged,
  comments = 0,
  off = false,
}: {
  icon: LucideIcon;
  name: string;
  selected: boolean;
  onClick: () => void;
  flagged?: IssueMark;
  /** the family's open comments on it (features/review) */
  comments?: number;
  /** hidden on the invitation (its switch is off) */
  off?: boolean;
}) {
  const { t, plural } = useUi();
  const r = t.editor.rail;
  const commentsText = comments ? plural(t.studio.review.railBadge, comments) : '';
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      onClick={(ev) => {
        onClick();
        // chosen with Enter or Space (no pointer): the keyboard goes on to the form it opened — from the
        // phone's sheet too, which closes on the choice (it keeps the focus where this puts it)
        if (ev.detail === 0) focusEditorForm();
      }}
      // the dot's meaning, as the row's description (its name stays the section's name)
      title={[
        name,
        off && r.hidden,
        flagged && (flagged === 'error' ? r.issueError : r.issueWarning),
        commentsText,
      ]
        .filter(Boolean)
        .join(' · ')}
      data-issue={flagged}
      data-off={off || undefined}
      className="relative flex h-full min-w-0 flex-1 items-center gap-2 text-start outline-offset-[-2px] lg:max-xl:flex-none lg:max-xl:justify-center lg:max-xl:px-3"
    >
      <Icon
        aria-hidden
        size={16}
        strokeWidth={1.75}
        className={cn('shrink-0', off ? 'text-faint' : 'text-muted')}
      />
      <span className={cn('truncate', COMPACT_SR)}>{name}</span>
      {off ? (
        // the 64px rail has no switch and no name to show it: a crossed eye at the icon's corner
        <span
          aria-hidden
          data-testid="rail-hidden-mark"
          className="hidden size-3.5 place-items-center rounded-full bg-surface text-muted lg:max-xl:absolute lg:max-xl:end-1 lg:max-xl:bottom-1.5 lg:max-xl:grid"
        >
          <EyeOff size={10} strokeWidth={2.25} />
        </span>
      ) : null}
      {comments ? (
        <span
          data-testid="rail-comments"
          className="ms-auto inline-grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-[#b42318] px-1 text-[11px] leading-none font-bold text-white lg:max-xl:absolute lg:max-xl:start-1.5 lg:max-xl:top-1"
        >
          <span aria-hidden>{comments}</span>
          <span className="sr-only">{commentsText}</span>
        </span>
      ) : null}
      {flagged ? (
        <span
          aria-hidden
          className={cn(
            'size-2 shrink-0 rounded-full ring-2 ring-surface lg:max-xl:absolute lg:max-xl:end-2 lg:max-xl:top-2',
            flagged === 'error' ? 'bg-danger' : 'bg-amber-400',
          )}
        />
      ) : null}
    </button>
  );
}

function LockedRow({
  icon,
  name,
  selected,
  onSelect,
  flagged,
  comments,
  helpKey,
}: {
  icon: LucideIcon;
  name: string;
  selected: boolean;
  onSelect: () => void;
  flagged?: IssueMark;
  comments?: number;
  /** its "?" (SectionHelp) */
  helpKey: string;
}) {
  const { t } = useUi();
  return (
    <RowShell selected={selected}>
      <Lock
        role="img"
        aria-label={t.editor.rail.locked}
        size={14}
        strokeWidth={1.75}
        className={cn('shrink-0 text-faint', COMPACT_HIDE)}
      />
      <RowButton
        icon={icon}
        name={name}
        selected={selected}
        onClick={onSelect}
        flagged={flagged}
        comments={comments}
      />
      <SectionHelp helpKey={helpKey} name={name} className={COMPACT_HIDE} />
      {/* where the other rows have their switch: the "?"s stay in one column */}
      <span aria-hidden className={cn('w-9 shrink-0', COMPACT_HIDE)} />
    </RowShell>
  );
}

function SortableRow({
  section,
  name,
  selected,
  onSelect,
  onToggle,
  locked = false,
  flagged,
  comments,
}: {
  section: Section;
  name: string;
  selected: boolean;
  onSelect: () => void;
  onToggle: (on: boolean) => void;
  /** not in the event's plan: a lock in place of its switch */
  locked?: boolean;
  flagged?: IssueMark;
  comments?: number;
}) {
  const { t } = useUi();
  const r = t.editor.rail;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({
      id: section.id,
    });
  return (
    <RowShell
      selected={selected}
      off={locked || !section.enabled}
      innerRef={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(isDragging && 'z-10 bg-surface shadow-lg')}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={fmt(r.drag, { name })}
        className={cn(
          // a 24px handle, touched over the row's whole height out to its edge (about 40×44); it lets
          // the list scroll (touch-manipulation): a section is picked up by pressing and holding
          "relative -ms-1 grid size-6 shrink-0 cursor-grab touch-manipulation place-items-center rounded-[6px] text-faint after:absolute after:-inset-y-2.5 after:-start-1.5 after:-end-2.5 after:content-[''] hover:text-muted active:cursor-grabbing",
          COMPACT_HIDE,
        )}
      >
        <GripVertical aria-hidden size={16} strokeWidth={1.75} />
      </button>
      <RowButton
        icon={iconOf(section)}
        name={name}
        selected={selected}
        onClick={onSelect}
        flagged={flagged}
        comments={comments}
        off={locked || !section.enabled}
      />
      <SectionHelp helpKey={sectionHelpKey(section)} name={name} className={COMPACT_HIDE} />
      {locked ? (
        <span className={cn('grid w-9 shrink-0 place-items-center', COMPACT_HIDE)}>
          <Lock role="img" aria-label={r.upgrade} size={16} strokeWidth={1.75} className="text-brand-deep" />
        </span>
      ) : (
        <Switch
          label={fmt(r.toggle, { name })}
          checked={section.enabled}
          onCheckedChange={onToggle}
          className={COMPACT_HIDE}
        />
      )}
    </RowShell>
  );
}

// ─── lists ─────────────────────────────────────────────────────────────────────────────────────

function SectionList({
  onNavigate,
  onDragging,
}: {
  onNavigate?: () => void;
  onDragging?: (on: boolean) => void;
}) {
  const { doc, guestDoc, template, selection, select, apply, issues, showIssues, features } = useEditor();
  const { t, locale } = useUi();
  const e = t.editor;
  const dir = useDir();
  const openComments = useReview()?.openBySection;
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // a finger: press and hold to pick a section up — a quick swipe over the handles scrolls the list
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const middle = doc.sections.filter((s) => !LOCKED_TYPES.includes(s.type));
  const hero = doc.sections.find((s) => s.type === 'hero');
  const footer = doc.sections.find((s) => s.type === 'footer');
  // Yellow: the section has something to check (anything the publish window would list — an empty
  // field, a missing translation, a warning). Red, once a publish was tried: something in it blocks
  // publishing (the publish rules, exactly as the publish window applies them).
  const deferred = useDeferredValue(guestDoc);
  const blocking = useMemo(
    () => (showIssues ? validateDocument(deferred, template, { mode: 'publish' }).errors : []),
    [showIssues, deferred, template],
  );
  const flagged = useMemo(() => {
    const marks = new Map<string, IssueMark>();
    for (const i of issues.issues) if (i.sectionId) marks.set(i.sectionId, 'warning');
    for (const i of blocking) if (i.sectionId) marks.set(i.sectionId, 'error');
    return marks;
  }, [issues, blocking]);
  const nameOf = (id: string | number) => {
    const s = doc.sections.find((x) => x.id === id);
    return s ? sectionName(s, e, locale) : '';
  };
  const positionOf = (id: string | number) => middle.findIndex((s) => s.id === id) + 1;
  const dndId = useId();
  const d = e.rail.dnd;
  const announcements: Announcements = {
    onDragStart: ({ active }) => fmt(d.picked, { name: nameOf(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? fmt(d.over, { name: nameOf(active.id), n: positionOf(over.id), total: middle.length })
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? fmt(d.dropped, { name: nameOf(active.id), n: positionOf(over.id), total: middle.length })
        : undefined,
    onDragCancel: ({ active }) => fmt(d.cancelled, { name: nameOf(active.id) }),
  };
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    onDragging?.(false);
    if (!over || active.id === over.id) return;
    apply((doc) => {
      const from = doc.sections.findIndex((s) => s.id === active.id);
      const to = doc.sections.findIndex((s) => s.id === over.id);
      return from < 0 || to < 0 ? doc : moveAt(doc, 'sections', from, to);
    }, null);
  };
  const go = (fn: () => void) => {
    fn();
    onNavigate?.();
  };
  const isSelected = (id: string) => selection.kind === 'section' && selection.id === id;

  return (
    <ul aria-label={e.rail.sectionsLabel} className="flex flex-col gap-0.5" dir={dir}>
      <LockedRow
        icon={SECTION_ICONS.cover}
        name={e.names.cover}
        helpKey="cover"
        selected={selection.kind === 'panel' && selection.panel === 'cover'}
        onSelect={() => go(() => select({ kind: 'panel', panel: 'cover' }))}
      />
      {hero ? (
        <LockedRow
          icon={SECTION_ICONS.hero}
          name={e.names.hero}
          helpKey="hero"
          selected={isSelected(hero.id)}
          onSelect={() => go(() => select({ kind: 'section', id: hero.id }))}
          flagged={flagged.get(hero.id)}
          comments={openComments?.get(hero.id)}
        />
      ) : null}
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[restrictToList]}
        onDragStart={() => onDragging?.(true)}
        onDragEnd={onDragEnd}
        onDragCancel={() => onDragging?.(false)}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: d.instructions },
          // its live region beside the page, not inside the list (a list holds items only)
          container: typeof document === 'undefined' ? undefined : document.body,
        }}
      >
        <SortableContext items={middle.map((s) => s.id)} strategy={verticalListSortingStrategy}>
          {middle.map((s) => {
            const index = doc.sections.indexOf(s);
            return (
              <SortableRow
                key={s.id}
                section={s}
                name={sectionName(s, e, locale)}
                locked={s.type === 'rsvp' && features.rsvp === 'plan'}
                selected={isSelected(s.id)}
                onSelect={() => go(() => select({ kind: 'section', id: s.id }))}
                onToggle={(on) =>
                  apply(
                    (doc) => ({
                      ...doc,
                      sections: doc.sections.map((x, i) => (i === index ? { ...x, enabled: on } : x)),
                    }),
                    null,
                  )
                }
                flagged={flagged.get(s.id)}
                comments={openComments?.get(s.id)}
              />
            );
          })}
        </SortableContext>
      </DndContext>
      {footer ? (
        <LockedRow
          icon={SECTION_ICONS.footer}
          name={e.names.footer}
          helpKey="footer"
          selected={isSelected(footer.id)}
          onSelect={() => go(() => select({ kind: 'section', id: footer.id }))}
          flagged={flagged.get(footer.id)}
          comments={openComments?.get(footer.id)}
        />
      ) : null}
    </ul>
  );
}

function PanelList({
  label,
  panels,
  onNavigate,
}: {
  label: string;
  panels: readonly PanelId[];
  onNavigate?: () => void;
}) {
  const { selection, select, features } = useEditor();
  const { t } = useUi();
  // without the `cinematic` feature its panels aren't offered; "design it for me" only with its own
  const shown = panels.filter(
    (p) =>
      (features.cinematic !== false || !CINEMATIC_PANELS.includes(p)) &&
      (p !== 'studio' || !!features.artDirection),
  );
  return (
    <ul aria-label={label} className="flex flex-col gap-0.5">
      {shown.map((panel) => {
        const selected = selection.kind === 'panel' && selection.panel === panel;
        return (
          <RowShell key={panel} selected={selected}>
            <RowButton
              icon={SECTION_ICONS[panel]}
              name={t.editor.names[panel]}
              selected={selected}
              onClick={() => {
                select({ kind: 'panel', panel });
                onNavigate?.();
              }}
            />
            <HelpFor area={PANEL_HELP[panel]} className={COMPACT_HIDE} />
          </RowShell>
        );
      })}
    </ul>
  );
}

// ─── add section ───────────────────────────────────────────────────────────────────────────────

/** "+ הוספת סקשן" (dashed, 40px) → a popover grid of section types (icon + name + one line). */
function AddSection({ onAdded }: { onAdded?: () => void }) {
  const { doc, template, defaults, selection, apply, select, features } = useEditor();
  const { t } = useUi();
  const e = t.editor;
  const dir = useDir();
  const [open, setOpen] = useState(false);
  const entries = availableEntries(doc, { liveGallery: features.liveGallery });
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title={e.rail.addSection}
          className="m-2 flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-input border border-dashed border-line-strong font-semibold text-muted hover:bg-subtle hover:text-ink"
        >
          <Plus aria-hidden size={16} strokeWidth={1.75} />
          <span className={COMPACT_SR}>{e.rail.addSection}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={12}
          dir={dir}
          aria-label={e.rail.addSectionTitle}
          className="z-[70] w-[min(560px,calc(100vw-24px))] rounded-dialog border border-line bg-surface p-3 shadow-lg motion-safe:data-[state=open]:animate-app-fade-in"
        >
          <p className="px-1 pb-2 text-[13px] font-bold text-muted">{e.rail.addSectionTitle}</p>
          <div className="grid max-h-[60vh] grid-cols-1 gap-1 overflow-auto sm:grid-cols-2">
            {entries.map((entry) => {
              const Icon = SECTION_ICONS[entry.key];
              return (
                <button
                  key={entry.key}
                  type="button"
                  onClick={() => {
                    const seeded = newSection(entry, doc, template, defaults);
                    // the template's photo and motion for it need the `cinematic` feature
                    const section = features.cinematic === false ? withoutPresentation(seeded) : seeded;
                    const at = insertionIndex(doc, selection.kind === 'section' ? selection.id : null);
                    apply((d) => insertAt(d, 'sections', section, at), null);
                    select({ kind: 'section', id: section.id });
                    setOpen(false);
                    onAdded?.();
                  }}
                  className="flex items-start gap-3 rounded-btn p-2.5 text-start hover:bg-subtle"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-btn bg-subtle text-muted">
                    <Icon aria-hidden size={18} strokeWidth={1.75} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold">{e.names[entry.key]}</span>
                    <span className="block text-[12px] text-muted">{e.catalog[entry.key]}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
