/**
 * "+ Add section" catalog (§9B.3-D) and the content a new section starts with: the template's own copy
 * for the invitation's event type when it has some (the section the wizard would have seeded), else
 * short generic copy. Host-specific details (venue names, FAQ answers, gift links…) start empty, so
 * validation asks for them before publishing.
 */
import type {
  InvitationDocument,
  L10n,
  Locale,
  Section,
  SectionType,
  TemplateDefaults,
  TemplateManifest,
} from '../contracts/types';
import { COUPLE_EVENTS, SEED_COPY } from '../templates/seed-copy';
import {
  isV2Type,
  resolveEventDefaults,
  seedDocument,
  v2Section,
  wazeByDefault,
  type WizardInput,
} from '../templates/seed-document';
import { insertAt, uniqueId } from './paths';

export type TextKind = Extract<Section, { type: 'text' }>['data']['kind'];

export interface CatalogEntry {
  /** catalog key — also the dictionary key of its name/description */
  key: CatalogKey;
  type: SectionType;
  kind?: TextKind;
}

export type CatalogKey =
  | 'countdown'
  | 'story'
  | 'venues'
  | 'timeline'
  | 'transport'
  | 'accommodation'
  | 'dress_code'
  | 'menu'
  | 'activities'
  | 'custom'
  | 'faq'
  | 'gallery'
  | 'gifts'
  | 'reveal'
  | 'rsvp'
  // v2 section types (custom_media: the `custom` type — `custom` is the free-text section's key)
  | 'parents'
  | 'when'
  | 'where'
  | 'quote'
  | 'custom_media'
  // the live gallery on the invitation (feature live_gallery)
  | 'live_gallery';

export const CATALOG: readonly CatalogEntry[] = [
  { key: 'story', type: 'text', kind: 'story' },
  { key: 'custom_media', type: 'custom' },
  { key: 'quote', type: 'quote' },
  { key: 'when', type: 'when' },
  { key: 'where', type: 'where' },
  { key: 'parents', type: 'parents' },
  { key: 'countdown', type: 'countdown' },
  { key: 'venues', type: 'venues' },
  { key: 'timeline', type: 'timeline' },
  { key: 'transport', type: 'text', kind: 'transport' },
  { key: 'accommodation', type: 'text', kind: 'accommodation' },
  { key: 'dress_code', type: 'text', kind: 'dress_code' },
  { key: 'menu', type: 'text', kind: 'menu' },
  { key: 'activities', type: 'text', kind: 'activities' },
  { key: 'custom', type: 'text', kind: 'custom' },
  { key: 'faq', type: 'faq' },
  { key: 'gallery', type: 'gallery' },
  { key: 'gifts', type: 'gifts' },
  { key: 'reveal', type: 'reveal' },
  { key: 'rsvp', type: 'rsvp' },
  { key: 'live_gallery', type: 'live_gallery' },
];

/** Section types that exist exactly once and can't be added, removed or moved. */
export const LOCKED_TYPES: readonly SectionType[] = ['hero', 'footer'];

/**
 * The sections the host arranges, in order. The RSVP form the plan keeps off is one of them (shown
 * locked) — except before the host's first invitation is out: then it isn't shown at all.
 */
export const middleSections = (
  doc: Pick<InvitationDocument, 'sections'>,
  features: { rsvp?: 'on' | 'plan'; starting?: boolean },
) =>
  doc.sections.filter(
    (s) =>
      !LOCKED_TYPES.includes(s.type) && !(s.type === 'rsvp' && features.starting && features.rsvp === 'plan'),
  );

/** Section types an invitation has at most once (not added a second time, not duplicated). */
export const SINGLE: readonly SectionType[] = ['rsvp', 'live_gallery'];

/**
 * Entries the host can add now: ≤ 1 RSVP and one gallery section — the gallery's only while the event
 * has the `live_gallery` feature.
 */
export const availableEntries = (doc: InvitationDocument, features: { liveGallery?: boolean } = {}) =>
  CATALOG.filter(
    (e) =>
      (e.type !== 'live_gallery' || features.liveGallery === true) &&
      (!SINGLE.includes(e.type) || !doc.sections.some((s) => s.type === e.type)),
  );

const pick = (value: L10n, locales: readonly Locale[]): L10n => {
  const out: L10n = {};
  for (const l of locales) if (value[l] !== undefined) out[l] = value[l];
  return out;
};

/** The wizard input that reproduces this document's seed (event type, hosts, date, languages). */
export function wizardInputOf(doc: InvitationDocument): WizardInput {
  return {
    eventType: doc.eventType,
    locales: doc.locales,
    defaultLocale: doc.defaultLocale,
    hosts: {
      primary: doc.hosts.primary,
      secondary: COUPLE_EVENTS.includes(doc.eventType)
        ? (doc.hosts.secondary ?? { ...doc.hosts.primary })
        : null,
      parents: doc.hosts.parents,
    },
    date: doc.event.date,
    startTime: doc.event.startTime,
    endTime: doc.event.endTime,
    timezone: doc.timezone,
    slug: doc.share.slug,
  };
}

/** A new section for `entry`, with an id unique in `doc`. */
export function newSection(
  entry: CatalogEntry,
  doc: InvitationDocument,
  template: TemplateManifest,
  defaults: TemplateDefaults,
): Section {
  const ids = doc.sections.map((s) => s.id);
  // the v2 types: the template's copy for the event type (defaults.json) or the generic starter copy
  if (isV2Type(entry.type)) {
    const section = v2Section(entry.type, uniqueId(entry.type, ids), {
      eventType: doc.eventType,
      locales: doc.locales,
      startTime: doc.event.startTime,
      endTime: doc.event.endTime,
      defaults: resolveEventDefaults(defaults, doc.eventType).defaults,
      titled: true,
    });
    const variant = template.sectionDefaults.variants[entry.type];
    return variant ? ({ ...section, variant } as Section) : section;
  }
  const seeded = seedDocument(template, defaults, wizardInputOf(doc));
  const fromSeed = seeded.sections.find(
    (s) =>
      s.type === entry.type && (entry.type !== 'text' || (s.type === 'text' && s.data.kind === entry.kind)),
  );
  const locales = doc.locales;
  const variant = template.sectionDefaults.variants[entry.type];
  const base = { enabled: true, ...(variant ? { variant } : {}) };
  let section: Section;
  if (fromSeed) {
    section = { ...fromSeed, ...base } as Section;
    // Lists the template seeded empty get one item to fill in (an enabled empty list can't publish).
    if (
      (section.type === 'faq' || section.type === 'timeline' || section.type === 'venues') &&
      !section.data.items.length
    )
      section = {
        ...section,
        data: { ...section.data, items: (genericSection(entry, doc, locales) as typeof section).data.items },
      } as Section;
  } else {
    section = genericSection(entry, doc, locales);
    if (variant) section = { ...section, variant } as Section;
  }
  const idBase = (entry.type === 'text' ? (entry.kind ?? 'text') : entry.type).replace(/_/g, '-');
  // a section the template seeds keeps the template's presentation for it (its photo, layout, motion
  // — sectionDefaults.presentation); the rail drops it when the event lacks the `cinematic` feature
  return { ...section, id: uniqueId(idBase, ids) } as Section;
}

function genericSection(entry: CatalogEntry, doc: InvitationDocument, locales: readonly Locale[]): Section {
  switch (entry.type) {
    case 'text': {
      const kind = entry.kind ?? 'custom';
      return {
        id: kind,
        type: 'text',
        enabled: true,
        data: {
          kind,
          title: pick(SEED_COPY.textTitles[kind], locales),
          subtitle: null,
          body: {},
          illustration: null,
          cta: null,
        },
      };
    }
    case 'venues':
      return {
        id: 'venues',
        type: 'venues',
        enabled: true,
        data: {
          items: [
            {
              id: 'venue-1',
              label: pick(SEED_COPY.venueLabel, locales),
              name: {},
              address: {},
              geo: null,
              mapsQuery: null,
              date: null,
              startTime: doc.event.startTime,
              endTime: doc.event.endTime,
              showMap: true,
              buttons: { maps: true, waze: wazeByDefault(locales), calendar: true },
            },
          ],
        },
      };
    case 'timeline':
      return {
        id: 'timeline',
        type: 'timeline',
        enabled: true,
        data: {
          title: pick(SEED_COPY.timelineTitle(doc.eventType), locales),
          showDate: true,
          revealMode: 'none',
          items: [
            {
              id: 't1',
              time: doc.event.startTime,
              label: pick(SEED_COPY.timelineSample.label, locales),
              icon: 'glass',
            },
          ],
        },
      };
    case 'reveal':
      return {
        id: 'reveal',
        type: 'reveal',
        enabled: true,
        data: {
          title: pick(SEED_COPY.revealTitle, locales),
          mechanic: 'scratch',
          prompt: pick(SEED_COPY.revealPrompt.scratch, locales),
          showCalendarButton: true,
        },
      };
    case 'faq':
      return {
        id: 'faq',
        type: 'faq',
        enabled: true,
        data: {
          title: pick(SEED_COPY.faqTitle, locales),
          items: [{ id: 'q1', q: pick(SEED_COPY.faqSample, locales), a: {} }],
        },
      };
    case 'live_gallery':
      return {
        id: 'live-gallery',
        type: 'live_gallery',
        enabled: true,
        data: {
          title: pick(SEED_COPY.liveGallery.title, locales),
          body: pick(SEED_COPY.liveGallery.body, locales),
          afterTitle: pick(SEED_COPY.liveGallery.afterTitle, locales),
          afterBody: pick(SEED_COPY.liveGallery.afterBody, locales),
          showQr: true,
        },
      };
    default:
      // countdown / gallery / gifts / rsvp always come from the seed; hero and footer are never added.
      throw new Error(`newSection: no generic content for "${entry.type}"`);
  }
}

/** Where a new section goes: after the selected one (never after the footer), else before the footer. */
export function insertionIndex(doc: InvitationDocument, selectedId: string | null): number {
  const footer = doc.sections.findIndex((s) => s.type === 'footer');
  const end = footer === -1 ? doc.sections.length : footer;
  const sel = selectedId ? doc.sections.findIndex((s) => s.id === selectedId) : -1;
  return sel >= 0 && sel < end ? sel + 1 : end;
}

/** Where a section stood: its neighbours' ids and its index (for putting it back after a delete). */
export interface SectionPlace {
  index: number;
  after: string | null;
  before: string | null;
}

export function placeOf(doc: InvitationDocument, id: string): SectionPlace {
  const index = doc.sections.findIndex((s) => s.id === id);
  return {
    index,
    after: doc.sections[index - 1]?.id ?? null,
    before: doc.sections[index + 1]?.id ?? null,
  };
}

/**
 * A deleted section put back into the document as it is NOW (the changes made since stay): after the
 * section it followed, else before the one that followed it, else at its old index — between the hero
 * and the footer. The document itself when the section is already back (an undo from the top bar);
 * null when it can't come back: another section took its id, or one of its once-only type was added.
 */
export function restoreSection(
  doc: InvitationDocument,
  section: Section,
  place: SectionPlace,
): InvitationDocument | null {
  const same = doc.sections.find((s) => s.id === section.id);
  if (same) return same === section ? doc : null;
  if (SINGLE.includes(section.type) && doc.sections.some((s) => s.type === section.type)) return null;
  const find = (id: string | null) => (id ? doc.sections.findIndex((s) => s.id === id) : -1);
  const after = find(place.after);
  const before = find(place.before);
  const at = after >= 0 ? after + 1 : before >= 0 ? before : place.index;
  const hero = doc.sections.findIndex((s) => s.type === 'hero');
  const footer = doc.sections.findIndex((s) => s.type === 'footer');
  const end = footer === -1 ? doc.sections.length : footer;
  return insertAt(doc, 'sections', section, Math.min(Math.max(at, hero + 1), end));
}
