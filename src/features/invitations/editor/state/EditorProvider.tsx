'use client';

import {
  createContext,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AssetRef,
  InvitationDocument,
  Locale,
  TemplateDefaults,
  TemplateManifest,
} from '../../contracts/types';
import { withoutRsvp } from '../../lib/rsvp-access';
import { validateDocument, type ValidationResult } from '../../contracts/validate';
import { resolveAsset, type AssetBases } from '../../renderer/assets';
import { getTemplate } from '../../templates/registry';
import { commit, createHistory, redo, replacePresent, undo, type History } from '../history';
import { setAt } from '../paths';
import type { PreviewCaret } from '../preview/protocol';

const PANEL_IDS = [
  'template',
  'studio',
  'cover',
  'palette',
  'fonts',
  'style',
  'music',
  'event',
  'languages',
  'share',
] as const;
export type PanelId = (typeof PANEL_IDS)[number];
export type Selection = { kind: 'section'; id: string } | { kind: 'panel'; panel: PanelId };
export type RailTab = 'sections' | 'design' | 'settings';

/**
 * The design tab's panels (`style`: the type scale, spacing and motion — feature `cinematic`;
 * `studio`: "design it for me" — feature `art_direction`).
 */
export const DESIGN_PANELS: readonly PanelId[] = [
  'template',
  'studio',
  'palette',
  'fonts',
  'style',
  'cover',
  'music',
];
/** Panels only an event with the `cinematic` feature has. */
export const CINEMATIC_PANELS: readonly PanelId[] = ['style'];
export const SETTINGS_PANELS: readonly PanelId[] = ['event', 'languages', 'share'];

export interface InvitationMeta {
  id: string;
  slug: string;
  status: 'draft' | 'published' | 'archived';
  version: number;
  publishedAt: string | null;
  /** the published document differs from the draft */
  unpublishedChanges: boolean;
}

type Action =
  | { type: 'update'; path: string; value: unknown; key: string | null }
  | { type: 'apply'; fn: (doc: InvitationDocument) => InvitationDocument; key: string | null }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'replace'; doc: InvitationDocument; clear: boolean };

function reducer(h: History<InvitationDocument>, a: Action): History<InvitationDocument> {
  switch (a.type) {
    case 'update':
      return commit(h, setAt(h.present, a.path, a.value), { key: a.key });
    case 'apply':
      return commit(h, a.fn(h.present), { key: a.key });
    case 'undo':
      return undo(h);
    case 'redo':
      return redo(h);
    case 'replace':
      return replacePresent(h, a.doc, { clear: a.clear });
  }
}

/** What the host's plan allows in the editor (features/billing/plans.ts). */
export interface EditorFeatures {
  /** the "made with" credit at the bottom can be turned off */
  removeBranding: boolean;
  /** premium designs can be published */
  premiumTemplates: boolean;
  /** the event has the `cinematic` feature (features/flags): the preview shows the v2 presentation */
  cinematic?: boolean;
  /** languages beyond Hebrew and English may be added (feature `languages`; absent: yes) */
  languages?: boolean;
  /** the family's review link with comment pins (feature `draft_review`) */
  draftReview?: StudioAccess;
  /** "design it for me": three design concepts from the event's photos (feature `art_direction`) */
  artDirection?: StudioAccess;
  /** the invitation read aloud to guests (feature `voice`) */
  voice?: StudioAccess;
  /**
   * the machine translation (feature `translate_ai`): 'plan' when the owner's plan doesn't include it
   * (the languages panel offers the plan that does); whether it can run now is the translations' own
   * answer (useTranslations().available)
   */
  translate?: StudioAccess;
  /** the guests' replies (feature `rsvp`; absent: on): 'plan' — the section is shown locked */
  rsvp?: StudioAccess;
  /** nothing published yet on the free plan: what only a higher plan opens is left out, not shown locked */
  starting?: boolean;
  /** the event has the `live_gallery` feature: the gallery section can be added */
  liveGallery?: boolean;
  /** the event's live gallery is on (the gallery section's form says when it isn't) */
  galleryOn?: boolean;
  /** "change it in words" (features/invitations/assist): this deployment has the model */
  assist?: boolean;
  /** …and the host's plan doesn't include it: its line opens the upgrade pitch */
  assistLocked?: boolean;
}

/**
 * A studio capability for this event (Phase 5C): on, or not in the owner's plan (the editor offers
 * the upgrade); absent — switched off, or not offered here — it isn't shown at all.
 */
export type StudioAccess = 'on' | 'plan';
const ALL_FEATURES: EditorFeatures = { removeBranding: true, premiumTemplates: true };

export interface EditorContextValue {
  doc: InvitationDocument;
  /** the document as guests get it: without the RSVP form when the plan doesn't include it */
  guestDoc: InvitationDocument;
  template: TemplateManifest;
  defaults: TemplateDefaults;
  bases: AssetBases;
  publicBaseUrl: string;
  features: EditorFeatures;
  meta: InvitationMeta;
  setMeta: (update: Partial<InvitationMeta>) => void;
  /** language being edited — also the preview language */
  locale: Locale;
  setLocale: (l: Locale) => void;
  selection: Selection;
  railTab: RailTab;
  setRailTab: (tab: RailTab) => void;
  /**
   * select a section or panel; `focusPath` asks the panel to focus (and reveal) that field — `caret`:
   * where in its text the host clicked it in the preview
   */
  select: (selection: Selection, focusPath?: string, caret?: PreviewCaret) => void;
  focusRequest: { path: string; nonce: number; caret?: PreviewCaret } | null;
  /** set a value by document path (one undo step per `key`, coalesced while typing) */
  update: (path: string, value: unknown, key?: string | null) => void;
  /** any other change, as a pure function of the current document */
  apply: (fn: (doc: InvitationDocument) => InvitationDocument, key?: string | null) => void;
  /** replace the document without an undo step (server conflict, restored version with `clear`) */
  replace: (doc: InvitationDocument, clear?: boolean) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** live validation (edit mode) of a slightly deferred copy of the document */
  issues: ValidationResult;
  /** after a publish attempt: show issue messages next to the fields */
  showIssues: boolean;
  setShowIssues: (on: boolean) => void;
  assetUrl: (ref: AssetRef | null | undefined) => string | null;
}

/** The rail tab that lists a selection (the cover is listed under both Sections and Design). */
function railTabFor(selection: Selection, current: RailTab): RailTab {
  if (selection.kind === 'section') return 'sections';
  if (SETTINGS_PANELS.includes(selection.panel)) return 'settings';
  if (selection.panel === 'cover') return current === 'design' ? 'design' : 'sections';
  return 'design';
}

const EditorContext = createContext<EditorContextValue | null>(null);

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext);
  if (!value) throw new Error('useEditor() outside <EditorProvider>');
  return value;
}

export function EditorProvider({
  initialDoc,
  initialMeta,
  template: initialTemplate,
  defaults: initialDefaults,
  bases,
  publicBaseUrl,
  initialLocale,
  features = ALL_FEATURES,
  children,
}: {
  initialDoc: InvitationDocument;
  initialMeta: InvitationMeta;
  template: TemplateManifest;
  defaults: TemplateDefaults;
  bases: AssetBases;
  publicBaseUrl: string;
  initialLocale: Locale;
  features?: EditorFeatures;
  children: ReactNode;
}) {
  const [history, dispatch] = useReducer(reducer, initialDoc, createHistory);
  const doc = history.present;
  // The design is the document's: a design concept (features/art-direction) or a restored version may
  // move the invitation to another template — and undo moves it back.
  const own = doc.templateId === initialTemplate.id ? null : getTemplate(doc.templateId);
  const template = own?.manifest ?? initialTemplate;
  const defaults = own?.defaults ?? initialDefaults;
  const [meta, setMetaState] = useState(initialMeta);
  const [locale, setLocaleState] = useState<Locale>(
    initialDoc.locales.includes(initialLocale) ? initialLocale : initialDoc.defaultLocale,
  );
  const [selection, setSelection] = useState<Selection>(() => {
    const hero = initialDoc.sections.find((s) => s.type === 'hero');
    return hero ? { kind: 'section', id: hero.id } : { kind: 'panel', panel: 'event' };
  });
  const [railTab, setRailTab] = useState<RailTab>('sections');
  const [focusRequest, setFocusRequest] = useState<EditorContextValue['focusRequest']>(null);
  const [showIssues, setShowIssues] = useState(false);
  const nonce = useRef(0);

  // Where the host was: a phone that reloads the page (the browser dropped the tab in the background,
  // a pull-to-refresh, a return from WhatsApp) opens the same section again, not the cover. Per tab.
  const positionKey = `badook:editor-position:${initialMeta.id}`;
  useEffect(() => {
    let stored: Selection | null = null;
    // a link to one of the panels (`?panel=share`: "the picture comes from here", messages screen)
    const asked = new URLSearchParams(window.location.search).get('panel');
    if (asked && (PANEL_IDS as readonly string[]).includes(asked)) {
      const linked: Selection = { kind: 'panel', panel: asked as PanelId };
      setSelection(linked);
      setRailTab((tab) => railTabFor(linked, tab));
      return;
    }
    try {
      stored = JSON.parse(sessionStorage.getItem(positionKey) ?? 'null') as Selection | null;
    } catch {
      return;
    }
    const valid =
      stored?.kind === 'section'
        ? initialDoc.sections.some((s) => s.id === stored.id)
        : stored?.kind === 'panel' && (PANEL_IDS as readonly string[]).includes(stored.panel);
    if (!stored || !valid) return;
    const restored = stored;
    setSelection(restored);
    setRailTab((tab) => railTabFor(restored, tab));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the page's first render
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(positionKey, JSON.stringify(selection));
    } catch {
      /* private mode / storage full: the editor just opens at the cover next time */
    }
  }, [positionKey, selection]);

  // The editing language must stay one of the invitation's languages.
  const activeLocale = doc.locales.includes(locale) ? locale : doc.defaultLocale;

  const rsvpLocked = features.rsvp === 'plan';
  const guestDoc = useMemo(() => (rsvpLocked ? withoutRsvp(doc) : doc), [rsvpLocked, doc]);
  const deferred = useDeferredValue(guestDoc);
  const issues = useMemo(() => validateDocument(deferred, template, { mode: 'edit' }), [deferred, template]);

  const select = useCallback((next: Selection, focusPath?: string, caret?: PreviewCaret) => {
    setSelection(next);
    setRailTab((tab) => railTabFor(next, tab));
    setFocusRequest(
      focusPath ? { path: focusPath, nonce: ++nonce.current, ...(caret ? { caret } : {}) } : null,
    );
  }, []);

  const value = useMemo<EditorContextValue>(
    () => ({
      doc,
      guestDoc,
      template,
      defaults,
      bases,
      publicBaseUrl,
      features,
      meta,
      setMeta: (update) => setMetaState((m) => ({ ...m, ...update })),
      locale: activeLocale,
      setLocale: setLocaleState,
      selection,
      railTab,
      setRailTab,
      select,
      focusRequest,
      update: (path, v, key = path) => dispatch({ type: 'update', path, value: v, key }),
      apply: (fn, key = null) => dispatch({ type: 'apply', fn, key }),
      replace: (next, clear = false) => dispatch({ type: 'replace', doc: next, clear }),
      undo: () => dispatch({ type: 'undo' }),
      redo: () => dispatch({ type: 'redo' }),
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      issues,
      showIssues,
      setShowIssues,
      assetUrl: (ref) => resolveAsset(ref, template, bases),
    }),
    [
      doc,
      guestDoc,
      template,
      defaults,
      bases,
      publicBaseUrl,
      features,
      meta,
      activeLocale,
      selection,
      railTab,
      select,
      focusRequest,
      history.past.length,
      history.future.length,
      issues,
      showIssues,
    ],
  );
  return <EditorContext.Provider value={value}>{children}</EditorContext.Provider>;
}
