import {
  V2_SECTION_TYPES,
  type EventDefaults,
  type EventType,
  type HHmm,
  type ISODate,
  type InvitationDocument,
  type L10n,
  type Locale,
  type Section,
  type SectionType,
  type TemplateDefaults,
  type TemplateManifest,
} from '../contracts/types';
import { firstGrapheme, suggestSlug } from '../lib/text';
import { withCultureCopy } from './culture-copy';
import { COUPLE_EVENTS, SEED_COPY } from './seed-copy';

export type V2SectionType = (typeof V2_SECTION_TYPES)[number];
export const isV2Type = (type: SectionType): type is V2SectionType =>
  (V2_SECTION_TYPES as readonly SectionType[]).includes(type);

export interface WizardInput {
  eventType: EventType;
  locales: Locale[];
  defaultLocale: Locale;
  hosts: { primary: L10n; secondary?: L10n | null; parents?: L10n | null };
  date: ISODate;
  startTime: HHmm;
  endTime?: HHmm | null;
  timezone: string;
  slug?: string;
  /** Today in the event's time zone. With it, the default RSVP deadline never starts out already passed. */
  today?: ISODate;
}

/** The languages most Israeli invitations are written in — their venues get a Waze button. */
const ISRAELI_LOCALES: readonly Locale[] = ['he', 'ar', 'ru', 'am'];
/** A new venue's Waze button: on when the event is most likely in Israel (ISRAELI_LOCALES). */
export const wazeByDefault = (locales: readonly Locale[]) => locales.some((l) => ISRAELI_LOCALES.includes(l));
/** The hosts' names a slug is made of: a Latin-script language's, else Hebrew's or Russian's (transliterated). */
const SLUG_LOCALES: readonly Locale[] = ['en', 'he', 'fr', 'es', 'ru'];

/** Closest event type whose seed copy a template can borrow (§3 seedDocument comment). */
const FALLBACKS: Partial<Record<EventType, EventType[]>> = {
  wedding: ['engagement', 'save_the_date'],
  engagement: ['wedding', 'save_the_date'],
  save_the_date: ['wedding', 'engagement'],
  henna: ['wedding', 'engagement'],
  bar_mitzvah: ['bat_mitzvah'],
  bat_mitzvah: ['bar_mitzvah'],
  brit: ['baby_shower'],
  baby_shower: ['brit'],
};

export interface ResolvedDefaults {
  eventType: EventType;
  defaults: EventDefaults;
  /** false when the copy was borrowed from another event type → the editor shows "review texts". */
  exact: boolean;
}

/**
 * The seeded texts come from another event type (the editor asks the host to review them). A
 * save-the-date has its own seed copy (`SEED_COPY.saveTheDate`) for what it shows.
 */
export const borrowedCopy = (defaults: TemplateDefaults, eventType: EventType): boolean =>
  eventType !== 'save_the_date' && !resolveEventDefaults(defaults, eventType).exact;

export function resolveEventDefaults(defaults: TemplateDefaults, eventType: EventType): ResolvedDefaults {
  const direct = defaults.defaults[eventType];
  if (direct) return { eventType, defaults: direct, exact: true };
  for (const alt of FALLBACKS[eventType] ?? []) {
    const d = defaults.defaults[alt];
    if (d) return { eventType: alt, defaults: d, exact: false };
  }
  const first = Object.entries(defaults.defaults).find(([, d]) => d);
  if (!first || !first[1]) throw new Error(`Template "${defaults.templateId}" has no default copy`);
  return { eventType: first[0] as EventType, defaults: first[1], exact: false };
}

/** Keep only the host-selected locales of a template string. */
const pick = (value: L10n, locales: readonly Locale[]): L10n => {
  const out: L10n = {};
  for (const l of locales) if (value[l] !== undefined) out[l] = value[l];
  return out;
};
/**
 * An optional text in the chosen languages — or none, when the design writes it only in languages the
 * invitation doesn't have (a subtitle about the design's own details, say): nothing to show, nothing
 * the host must fill.
 */
const pickOrNull = (value: L10n | null | undefined, locales: readonly Locale[]) => {
  const out = value ? pick(value, locales) : null;
  return out && Object.values(out).some((v) => v?.trim()) ? out : null;
};

/** What a schema-v2 section's starter content depends on. */
export interface V2SeedInput {
  eventType: EventType;
  locales: readonly Locale[];
  startTime: HHmm;
  endTime: HHmm | null;
  /** the template's copy for the event type (its v2 fields), when there is one */
  defaults?: EventDefaults | null;
  /** the n-th `custom` of the template's order (1-based): its copy is the n-th of `defaults.custom` */
  n?: number;
  /** a `custom` without the template's copy: a picture band (seed) or a titled section (editor) */
  titled?: boolean;
}

/**
 * A schema-v2 section (parents · when · where · quote · text & picture) with its starter content: the
 * template's copy for the event type (defaults.json), else the generic copy (SEED_COPY). Shared by the
 * seed and the editor's "add section"; `id` must be unique in the document.
 */
export function v2Section(type: V2SectionType, id: string, input: V2SeedInput): Section {
  const { locales, eventType } = input;
  const d = input.defaults ?? null;
  const orNull = (v: L10n | null | undefined) => (v ? pick(v, locales) : null);
  switch (type) {
    case 'parents':
      return {
        id,
        type,
        enabled: true,
        data: {
          title: orNull(d?.parents ? d.parents.title : SEED_COPY.parentsTitle(eventType)),
          // no names of its own: the section shows hosts.parents (the wizard's parents)
          items: [],
          note: orNull(d?.parents?.note),
        },
      };
    case 'when':
      return {
        id,
        type,
        enabled: true,
        data: {
          title: orNull(d?.when ? d.when.title : SEED_COPY.whenTitle(eventType)),
          showWeekday: true,
          showHebrewDate: locales.includes('he'),
          showTime: true,
          countdown: true,
          showCalendar: true,
          note: orNull(d?.when?.note),
        },
      };
    case 'where':
      return {
        id,
        type,
        enabled: true,
        data: {
          venue: {
            id: 'venue-1',
            label: pick(d?.venueLabels[0] ?? SEED_COPY.whereLabel, locales),
            name: {},
            address: {},
            geo: null,
            mapsQuery: null,
            date: null,
            startTime: input.startTime,
            endTime: input.endTime,
            showMap: true,
            buttons: { maps: true, waze: wazeByDefault(locales), calendar: true },
          },
          note: null,
        },
      };
    case 'quote': {
      const q = d?.quote ?? SEED_COPY.quote(eventType);
      return {
        id,
        type,
        enabled: true,
        data: { text: pick(q.text, locales), attribution: orNull(q.attribution) },
      };
    }
    case 'custom': {
      const own = d?.custom?.[(input.n ?? 1) - 1];
      return {
        id,
        type,
        enabled: true,
        data: own
          ? {
              title: orNull(own.title),
              subtitle: orNull(own.subtitle),
              body: pick(own.body, locales),
              cta: null,
            }
          : {
              title: input.titled ? pick(SEED_COPY.customTitle, locales) : null,
              subtitle: null,
              body: {},
              cta: null,
            },
      };
    }
  }
}

const addDays = (iso: ISODate, days: number): ISODate => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** How long before the event guests are asked to answer, longest first. */
const DEADLINE_LEADS = [14, 7, 3, 1] as const;

/**
 * The RSVP deadline a new invitation starts with: two weeks before the event, or — for an event
 * that is closer than that — the longest lead that is still ahead of `today`. An event within a day
 * or two gets none, so the form stays open until the hosts decide: a deadline that has already
 * passed replaces the form with "RSVPs are closed" before a single guest has seen it.
 */
export function defaultRsvpDeadline(eventDate: ISODate, today?: ISODate): ISODate | null {
  if (!today) return addDays(eventDate, -DEADLINE_LEADS[0]);
  for (const lead of DEADLINE_LEADS) {
    const deadline = addDays(eventDate, -lead);
    if (deadline > today) return deadline;
  }
  return null;
}

/** Seals (≤ 5 glyphs) get initials — "נ&א" / "J"; wider overlays (tickets) get the name — "DANA". */
function monogram(hosts: WizardInput['hosts'], locales: readonly Locale[], maxGlyphs: number): L10n {
  const out: L10n = {};
  for (const l of locales) {
    const a = firstGrapheme(hosts.primary[l] ?? '');
    const b = hosts.secondary ? firstGrapheme(hosts.secondary[l] ?? '') : '';
    const name = (hosts.primary[l] ?? '').trim().toLocaleUpperCase(l);
    const text = a && b ? `${a}&${b}` : maxGlyphs >= 6 ? name : a.toLocaleUpperCase(l);
    out[l] = [...new Intl.Segmenter(l, { granularity: 'grapheme' }).segment(text)]
      .map((s) => s.segment)
      .slice(0, Math.max(1, maxGlyphs))
      .join('')
      .trim();
  }
  return out;
}

/**
 * seedDocument(template, defaults, wizardInput) → InvitationDocument (§3 / §7.2).
 * The host starts from a complete invitation in the template's order and copy, in the chosen locales only.
 */
export function seedDocument(
  template: TemplateManifest,
  templateDefaults: TemplateDefaults,
  input: WizardInput,
): InvitationDocument {
  const { locales } = input;
  const resolved = resolveEventDefaults(templateDefaults, input.eventType);
  const { exact } = resolved;
  // the languages the pack doesn't write get the culture's own wording (templates/culture-copy.ts)
  const d = withCultureCopy(resolved.defaults, input.eventType, locales);
  // §10.3: a save-the-date shows the hero, the date reveal, a short note and the footer; the rest of
  // the template's sections are there, switched off, for the host to add
  const saveTheDate = input.eventType === 'save_the_date';
  const std = SEED_COPY.saveTheDate;
  const variants = template.sectionDefaults.variants;
  const withVariant = <S extends Section>(s: S): S => {
    const v = variants[s.type];
    return v ? { ...s, variant: v } : s;
  };
  const couple = COUPLE_EVENTS.includes(input.eventType) && !!input.hosts.secondary;
  const endTime = input.endTime ?? null;
  const heroOption = template.hero.options[0]!;

  const story: Section[] = d.story
    ? [
        {
          id: 'story',
          type: 'text',
          enabled: !saveTheDate,
          data: {
            kind: 'story',
            title: pick(d.story.title, locales),
            subtitle: null,
            body: pick(d.story.body, locales),
            illustration: null,
            cta: null,
          },
        },
      ]
    : [];
  const extras: Section[] = d.extraSections.map((x, i) => ({
    id: `${x.kind.replace(/_/g, '-')}${d.extraSections.findIndex((y) => y.kind === x.kind) === i ? '' : `-${i + 1}`}`,
    type: 'text',
    // a template's own extra ("a book instead of a card") without a word in the chosen languages waits,
    // hidden, for the host to write it
    enabled: !saveTheDate && locales.some((l) => !!x.body[l]?.trim()),
    data: {
      kind: x.kind,
      title: pick(x.title, locales),
      subtitle: pickOrNull(x.subtitle, locales),
      body: pick(x.body, locales),
      illustration: x.illustration,
      cta: null,
    },
  }));

  const timelineVariant = variants.timeline;
  const bySlot: Partial<Record<Section['type'], Section[]>> = {
    hero: [
      {
        id: 'hero',
        type: 'hero',
        enabled: true,
        data: {
          eyebrow: pick(saveTheDate && !exact ? std.eyebrow : d.eyebrow, locales),
          title:
            d.heroTitle.mode === 'hosts'
              ? { mode: 'hosts' }
              : { mode: 'custom', text: pick(d.heroTitle.text, locales) },
          // a save-the-date's date is the reveal's
          showDate: !saveTheDate,
          locationLine: null,
          media: heroOption.media,
          overlayOpacity: template.hero.defaultOverlay,
          captions: false,
          greeting: null,
        },
      },
      ...(input.eventType === 'save_the_date'
        ? ([
            {
              id: 'reveal',
              type: 'reveal',
              enabled: true,
              data: {
                title: pick(SEED_COPY.revealTitle, locales),
                mechanic: 'scratch',
                prompt: pick(SEED_COPY.revealPrompt.scratch, locales),
                showCalendarButton: true,
              },
            },
            {
              id: 'note',
              type: 'text',
              enabled: true,
              data: {
                kind: 'custom',
                title: null,
                subtitle: null,
                body: pick(std.note, locales),
                illustration: null,
                cta: null,
              },
            },
          ] satisfies Section[])
        : []),
    ],
    countdown: [
      {
        id: 'countdown',
        type: 'countdown',
        enabled: input.eventType !== 'save_the_date',
        data: {
          title: pick(d.countdown.title, locales),
          subtitle: pickOrNull(d.countdown.subtitle, locales),
          target: 'event',
          afterEvent: pick(d.countdown.afterEvent, locales),
        },
      },
    ],
    text: story,
    venues: [
      {
        id: 'venues',
        type: 'venues',
        enabled: !saveTheDate,
        data: {
          items: d.venueLabels.map((label, i) => ({
            id: `venue-${i + 1}`,
            label: pick(label, locales),
            name: {},
            address: {},
            geo: null,
            mapsQuery: null,
            date: null,
            startTime: input.startTime,
            endTime,
            showMap: true,
            // Waze: the event is most likely in Israel (an invitation in Hebrew, Arabic, Russian or Amharic)
            buttons: { maps: true, waze: wazeByDefault(locales), calendar: true },
          })),
        },
      },
    ],
    timeline: [
      {
        id: 'timeline',
        type: 'timeline',
        enabled: !saveTheDate && d.timeline.length > 0,
        data: {
          title: pick(SEED_COPY.timelineTitle(input.eventType), locales),
          showDate: true,
          revealMode: timelineVariant === 'flip-cards' ? 'flip' : 'none',
          items: d.timeline.map((t, i) => ({
            id: `t${i + 1}`,
            time: t.time,
            label: pick(t.label, locales),
            icon: t.icon,
          })),
        },
      },
      ...extras,
    ],
    gallery: [
      {
        id: 'gallery',
        type: 'gallery',
        enabled: false,
        data: { title: pick(SEED_COPY.galleryTitle, locales), layout: 'carousel', images: [] },
      },
    ],
    faq: [
      {
        id: 'faq',
        type: 'faq',
        enabled: false,
        data: { title: pick(SEED_COPY.faqTitle, locales), items: [] },
      },
    ],
    gifts: [
      {
        id: 'gifts',
        type: 'gifts',
        enabled: false,
        data: {
          title: pick(SEED_COPY.giftsTitle, locales),
          body: pick(SEED_COPY.giftsBody, locales),
          links: [],
        },
      },
    ],
    rsvp: [
      {
        id: 'rsvp',
        type: 'rsvp',
        enabled: !saveTheDate,
        data: {
          title: pick(d.rsvp.title, locales),
          subtitle: pickOrNull(d.rsvp.subtitle, locales),
          askChildren: true,
          maxAdults: 4,
          maxChildren: 4,
          requirePhone: true,
          requireEmail: false,
          askEmail: true,
          nameFormat: 'split',
          askMessage: true,
          // off: one card for the one answering (name, phone, how many); the host turns on a card per guest
          perAttendeeDetails: false,
          dietary: {
            enabled: d.rsvp.dietaryOptions.length > 0,
            options: d.rsvp.dietaryOptions,
            note: pickOrNull(d.rsvp.dietaryNote, locales),
          },
          customQuestions: [],
          messageLabel: pick(d.rsvp.messageLabel, locales),
          successMessage: pick(d.rsvp.successMessage, locales),
          declineMessage: pick(d.rsvp.declineMessage, locales),
          closedMessage: pick(d.rsvp.closedMessage, locales),
        },
      },
    ],
    footer: [
      {
        id: 'footer',
        type: 'footer',
        enabled: true,
        data: {
          showHosts: true,
          showDate: true,
          showParents: !!input.hosts.parents,
          closingLine: pick(saveTheDate && !exact ? std.closing : d.closingLine, locales),
          showCredit: true,
        },
      },
    ],
  };

  const order = template.sectionDefaults.order;
  const sections: Section[] = [];
  const seen: Partial<Record<Section['type'], number>> = {};
  for (const type of order) {
    const n = (seen[type] = (seen[type] ?? 0) + 1);
    if (isV2Type(type)) {
      // v2 types come only from the order (`custom` may repeat: custom, custom-2…)
      const section = v2Section(type, n === 1 ? type : `${type}-${n}`, {
        eventType: input.eventType,
        locales,
        startTime: input.startTime,
        endTime,
        defaults: d,
        n,
      });
      sections.push(withVariant({ ...section, enabled: !saveTheDate } as Section));
    } else if (n === 1) {
      sections.push(...(bySlot[type] ?? []).map(withVariant));
    }
  }
  // Section types that exist in the seed but not in the template order are added hidden (the template
  // left them out, the host can switch them on) — before the RSVP, else before the footer, so a design
  // that ends on its RSVP still does.
  for (const [type, list] of Object.entries(bySlot)) {
    if (!order.includes(type as Section['type'])) {
      const rsvp = sections.findIndex((s) => s.type === 'rsvp');
      const footer = sections.findIndex((s) => s.type === 'footer');
      const at = rsvp >= 0 ? rsvp : footer >= 0 ? footer : sections.length;
      sections.splice(at, 0, ...(list ?? []).map((s) => ({ ...withVariant(s), enabled: false }) as Section));
    }
  }
  // v2: the template's own presentation of each seeded section — its photo, layout, motion, colors
  const presentation = template.sectionDefaults.presentation ?? {};
  for (const [i, s] of sections.entries()) {
    const own = presentation[s.id];
    if (own) sections[i] = { ...s, ...structuredClone(own) } as Section;
  }

  // the slug from the names in a Latin-script language first, else transliterated (lib/text)
  const nameIn = (value: L10n | null | undefined) =>
    SLUG_LOCALES.map((l) => value?.[l]?.trim()).find(Boolean) ?? '';
  const names = [nameIn(input.hosts.primary), nameIn(input.hosts.secondary)];
  return {
    schemaVersion: 2,
    templateId: template.id,
    eventType: input.eventType,
    locales,
    defaultLocale: input.defaultLocale,
    timezone: input.timezone,
    hosts: {
      primary: pick(input.hosts.primary, locales),
      secondary: couple ? pick(input.hosts.secondary!, locales) : null,
      joiner: couple ? pick(SEED_COPY.joiner, locales) : null,
      parents: pickOrNull(input.hosts.parents, locales),
    },
    event: {
      date: input.date,
      startTime: input.startTime,
      endTime,
      hebrewDate: locales.includes('he') ? 'day' : 'off',
      timeFormat: null,
      rsvpDeadline: saveTheDate ? null : defaultRsvpDeadline(input.date, input.today),
    },
    theme: { fontPairId: template.fontPairs[0]!.id, palette: null },
    cover: {
      enabled: true,
      monogram: monogram(
        couple ? input.hosts : { primary: input.hosts.primary },
        locales,
        template.cover.overlay.text.maxGlyphs,
      ),
      sealColor: template.cover.overlay.recolor ? (template.cover.sealColors[0] ?? null) : null,
      hint: pick(d.coverHint, locales),
    },
    music: {
      enabled: template.music.defaultTrackId !== null,
      trackId: template.music.defaultTrackId,
      customUrl: null,
      volume: 0.6,
      startAtSec: 0,
      videoSound: false,
    },
    share: {
      slug: input.slug ?? suggestSlug(names.filter(Boolean)),
      ogTitle: null,
      ogDescription: null,
      ogImage: null,
      noindex: true,
    },
    sections,
  };
}
