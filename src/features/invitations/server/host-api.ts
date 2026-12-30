/**
 * Host-app API logic (§4 routes: create, autosave, publish, restore, versions, slug, uploads, duplicate,
 * archive) as plain functions over injected dependencies — the route files only parse the request,
 * resolve the signed-in user and send the result. Tested in tests/unit/host-api.test.ts.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { safeMigrateDocument } from '../contracts/migrate';
import {
  EventTypeSchema,
  HHmmSchema,
  ISODateSchema,
  L10nSchema,
  LocaleSchema,
  NEW_SLUG_RE,
  SLUG_RE,
  TimezoneSchema,
} from '../contracts/schemas';
import { LOCALES, type InvitationDocument, type L10n, type Locale, type Venue } from '../contracts/types';
import { CAPS, todayIn, validateDocument } from '../contracts/validate';
import type { Feature } from '@/features/flags/features';
import { findFontPair } from '../fonts/library';
import { paidLocales } from '../lib/locales';
import { graphemes } from '../lib/text';
import { hasCinematicValues, introducedCinematic } from '../renderer/cinematic/presentation';
import { followUpDocument, followUpSlug, saveTheDateSlug } from '../templates/follow-up';
import { COUPLE_EVENTS } from '../templates/seed-copy';
import type { TemplateEntry } from '../templates/registry';
import { seedDocument } from '../templates/seed-document';
import { sceneOn } from '../renderer/scene/model';
import { isPremiumTemplate } from '../templates/tier';
import { blockedLocales, type TranslationRow } from '../translate/fields';

export { isPremiumTemplate };
import type { HostDb } from './host-db';
import { NOTIFY_MODES } from '../lib/responses';
import { withoutRsvp } from '../lib/rsvp-access';
import { hasUnpublishedChanges, VERSIONS } from '../lib/versions';

export type ApiResult<T = unknown> = { status: number; body: T };
const ok = <T>(body: T, status = 200): ApiResult<T> => ({ status, body });
const fail = (status: number, code: string, extra: Record<string, unknown> = {}): ApiResult => ({
  status,
  body: { ok: false, code, ...extra },
});

/** What the signed-in host's plan allows right now (features/billing/plans.ts). */
export interface Entitlements {
  /** invitations that may be active at once; null = unlimited */
  activeInvitations: number | null;
  /** active now (not archived; a save-the-date's full invitation doesn't count) */
  used: number;
  premiumTemplates: boolean;
  /** the "made with" credit may be turned off */
  removeBranding: boolean;
}

export interface HostDeps {
  db: HostDb;
  template(id: string): TemplateEntry | undefined;
  /** refreshes the cached public page /i/<slug> (all languages) */
  revalidate(slug: string): void;
  now(): number;
  /** the host's plan limits (absent: nothing is limited) */
  entitlements?(): Promise<Entitlements>;
  /** the event's own gift or package in force: every design is its to publish, and with a package the
      credit is its to turn off. Absent: it has none */
  extras?(invitationId: string): Promise<{ gift: boolean; pass: boolean }>;
  /**
   * What an event may use (features/flags) — or, with null, a new event of this host. Absent:
   * everything (tests, scripts).
   */
  features?(invitationId: string | null): Promise<ReadonlySet<Feature>>;
  /** the event's machine translations (translate/): publishing waits for their review. Absent: none */
  translations?(invitationId: string, ownerId: string): Promise<TranslationRow[]>;
  /**
   * The event has the `cinematic` feature (features/flags) — without it a save may not bring new v2
   * values (sections' media, layouts, motion, colors, the opening, the tokens). Absent: not checked.
   */
  cinematic?(invitationId: string): Promise<boolean>;
  /**
   * The event has the `live_gallery` feature — without it a save may not add the gallery's section (one
   * the stored draft already has stays). Absent: not checked.
   */
  liveGallery?(invitationId: string): Promise<boolean>;
  /** the signed-in user is one of the platform's admins (unlisted designs are theirs to use) */
  admin?: boolean;
  /**
   * "Something changed" to a Realtime channel's open pages (lib/live) — the family's review pages
   * when the draft changes. Absent: nobody is told.
   */
  broadcast?(channel: string, kind: string): Promise<unknown>;
  /**
   * After a publish: the invitation read aloud (features/voice) — its languages queued and made in
   * the background, never holding up the answer. Absent: no voice.
   */
  voice?(invitationId: string, ownerId: string, doc: InvitationDocument): void;
}

/**
 * 402 `languages` when the document has languages beyond Hebrew and English and the event may not use
 * them (the `languages` feature: switched off for this deployment or by the host). `allowed`: the
 * languages it may keep anyway (a draft that already had them).
 */
async function languagesRefused(
  locales: readonly Locale[],
  invitationId: string | null,
  deps: HostDeps,
  allowed: readonly Locale[] = [],
): Promise<ApiResult | null> {
  const paid = paidLocales(locales).filter((l) => !allowed.includes(l));
  if (!paid.length || !deps.features) return null;
  if ((await deps.features(invitationId)).has('languages')) return null;
  return fail(402, 'languages', { locales: paid });
}

/** 402 when the plan has no room for one more active invitation. */
async function noRoom(deps: HostDeps): Promise<ApiResult | null> {
  const e = await deps.entitlements?.();
  if (e && e.activeInvitations !== null && e.used >= e.activeInvitations)
    return fail(402, 'plan_limit', { limit: e.activeInvitations });
  return null;
}

/**
 * The database's own check refused one more active invitation — two made at the same moment (it counts
 * under a lock per owner; the check above can't see the other one): the same 402. Anything else is
 * thrown on.
 */
async function refusedOverLimit(err: unknown, deps: HostDeps): Promise<ApiResult> {
  const { code, message } = (err ?? {}) as { code?: string; message?: string };
  if (code !== 'P0001' || !/\bplan_limit\b/.test(message ?? '')) throw err;
  const e = await deps.entitlements?.().catch(() => undefined);
  return fail(402, 'plan_limit', { limit: e?.activeInvitations ?? null });
}

// ─── create (wizard) ─────────────────────────────────────────────────────────────────────────────

export const CreateInvitationSchema = z.strictObject({
  templateId: z.string().min(1),
  eventType: EventTypeSchema,
  locales: z.array(LocaleSchema).min(1).max(LOCALES.length),
  defaultLocale: LocaleSchema,
  hosts: z.strictObject({
    primary: L10nSchema,
    secondary: L10nSchema.nullable().optional(),
    parents: L10nSchema.nullable().optional(),
  }),
  /** birthday: shown with the name on a ticket-style cover ("DANA 30") */
  age: z.number().int().min(1).max(120).nullable().optional(),
  /** chosen in the gallery's preview dialog */
  paletteId: z.string().min(1).nullable().optional(),
  fontPairId: z.string().min(1).nullable().optional(),
  date: ISODateSchema,
  startTime: HHmmSchema,
  endTime: HHmmSchema.nullable().optional(),
  timezone: TimezoneSchema,
  /** the AI questionnaire: the place (the first venue) and a personal line (the design's story) */
  venue: z.strictObject({ name: L10nSchema, address: L10nSchema }).nullable().optional(),
  story: L10nSchema.nullable().optional(),
});
export type CreateInvitationInput = z.infer<typeof CreateInvitationSchema>;

const filled = (value: L10n | null | undefined, locales: readonly Locale[]) =>
  !!value && locales.every((l) => !!value[l]?.trim());
const trimmed = (value: L10n | null | undefined): L10n | null => {
  if (!value) return null;
  const out: L10n = {};
  for (const [k, v] of Object.entries(value)) if (v?.trim()) out[k as Locale] = v.trim().slice(0, 40);
  return Object.keys(out).length ? out : null;
};

/** Up to `max` characters of each of the invitation's languages; null when none is left. */
const within = (value: L10n | null | undefined, locales: readonly Locale[], max: number): L10n | null => {
  const out: L10n = {};
  for (const l of locales) {
    const v = value?.[l]?.trim();
    if (v) out[l] = [...v].slice(0, max).join('').trim();
  }
  return Object.keys(out).length ? out : null;
};

/**
 * The AI questionnaire's extra details on the seeded draft: the place on the first venue (of a venues
 * section, or a "where" section's) and the personal line in the design's story section.
 */
function applyDetails(
  doc: InvitationDocument,
  locales: readonly Locale[],
  input: Pick<CreateInvitationInput, 'venue' | 'story'>,
) {
  const name = within(input.venue?.name, locales, 80);
  const address = within(input.venue?.address, locales, 80);
  if (name || address) {
    const query = [name, address]
      .map((v) => (v ? locales.map((l) => v[l]).find(Boolean) : null))
      .filter(Boolean)
      .join(', ');
    const place = <V extends Venue>(v: V): V => ({
      ...v,
      name: name ?? v.name,
      address: address ?? v.address,
      mapsQuery: query || v.mapsQuery,
    });
    for (const s of doc.sections) {
      if (s.type === 'venues' && s.data.items[0]) s.data.items[0] = place(s.data.items[0]);
      else if (s.type === 'where') s.data.venue = place(s.data.venue);
    }
  }
  const story = within(input.story, locales, CAPS.body);
  if (story) {
    const section = doc.sections.find((s) => s.type === 'text' && s.id === 'story');
    if (section?.type === 'text') section.data.body = story;
  }
}

export async function createInvitation(userId: string, raw: unknown, deps: HostDeps): Promise<ApiResult> {
  const parsed = CreateInvitationSchema.safeParse(raw);
  if (!parsed.success)
    return fail(400, 'invalid', { issues: parsed.error.issues.map((i) => i.path.join('.')) });
  const input = parsed.data;
  const entry = deps.template(input.templateId);
  // an unlisted design (not in the public gallery) is for the platform's admins only
  if (!entry || (!entry.manifest.listed && deps.admin === false))
    return fail(400, 'invalid', { issues: ['templateId'] });
  const { manifest, defaults } = entry;
  const locales = [...new Set(input.locales)];
  const bad: string[] = [];
  if (!manifest.categories.includes(input.eventType)) bad.push('eventType');
  if (!locales.every((l) => manifest.supportsLocales.includes(l))) bad.push('locales');
  if (!locales.includes(input.defaultLocale)) bad.push('defaultLocale');
  if (!filled(input.hosts.primary, locales)) bad.push('hosts.primary');
  const couple = COUPLE_EVENTS.includes(input.eventType);
  if (couple && !filled(input.hosts.secondary, locales)) bad.push('hosts.secondary');
  const preset = input.paletteId ? manifest.palettePresets.find((p) => p.id === input.paletteId) : null;
  if (input.paletteId && !preset) bad.push('paletteId');
  if (input.fontPairId && !findFontPair(manifest, input.fontPairId)) bad.push('fontPairId');
  if (bad.length) return fail(400, 'invalid', { issues: bad });
  const refused = await languagesRefused(locales, null, deps);
  if (refused) return refused;
  const limited = await noRoom(deps);
  if (limited) return limited;

  const doc = seedDocument(manifest, defaults, {
    eventType: input.eventType,
    locales,
    defaultLocale: input.defaultLocale,
    hosts: {
      primary: trimmed(input.hosts.primary)!,
      secondary: couple ? trimmed(input.hosts.secondary) : null,
      parents: trimmed(input.hosts.parents),
    },
    date: input.date,
    startTime: input.startTime,
    endTime: input.endTime ?? null,
    timezone: input.timezone,
    today: todayIn(input.timezone, deps.now()),
  });
  if (preset) {
    const editable = new Set<string>(manifest.tokens.editablePaletteKeys);
    doc.theme.palette = Object.fromEntries(Object.entries(preset.palette).filter(([k]) => editable.has(k)));
  }
  if (input.fontPairId) doc.theme.fontPairId = input.fontPairId;
  applyDetails(doc, locales, input);
  // Birthday age on the cover: a seal that fits it shows "30"; a ticket shows "DANA 30" / "דנה 30".
  const age = input.eventType === 'birthday' && input.age ? String(input.age) : null;
  if (
    age &&
    manifest.cover.overlay.kind !== 'ticket_text' &&
    age.length <= manifest.cover.overlay.text.maxGlyphs
  ) {
    doc.cover.monogram = Object.fromEntries(locales.map((l) => [l, age]));
  } else if (age && manifest.cover.overlay.kind === 'ticket_text') {
    const max = manifest.cover.overlay.text.maxGlyphs;
    doc.cover.monogram = Object.fromEntries(
      locales.map((l) => {
        const suffix = ` ${age}`;
        const name = graphemes((doc.hosts.primary[l] ?? '').toLocaleUpperCase(l))
          .slice(0, Math.max(1, max - suffix.length))
          .join('');
        return [l, `${name.trim()}${suffix}`];
      }),
    );
  }
  // No usable name for a slug ('invitation-new': emoji, other scripts…) → a random one.
  const base = usableSlug(doc.share.slug) ?? randomSlug();
  // a save-the-date leaves the plain slug to the full invitation that follows it
  const slug = input.eventType === 'save_the_date' ? saveTheDateSlug(base) : base;
  let created: { id: string; slug: string };
  try {
    created = await deps.db.create(userId, manifest.id, input.eventType, slug, {
      ...doc,
      share: { ...doc.share, slug },
    });
  } catch (err) {
    return refusedOverLimit(err, deps);
  }
  return ok({ ok: true, id: created.id, slug: created.slug }, 201);
}

const usableSlug = (slug: string | null) =>
  slug && SLUG_RE.test(slug) && slug !== 'invitation-new' ? slug : null;
const randomSlug = () => `invite-${randomBytes(3).toString('hex')}`;

// ─── save-the-date → the full invitation ─────────────────────────────────────────────────────────

export const FollowUpSchema = z.strictObject({ eventType: EventTypeSchema });

/**
 * POST /api/invitations/:id/follow-up — the full invitation for a save-the-date: a new draft in the
 * same template for `eventType`, with the save-the-date's names, date, design and cover
 * (`followUpDocument`). The save-the-date itself and its link stay as they are.
 */
export async function createFollowUp(
  userId: string,
  id: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = FollowUpSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid', { issues: ['eventType'] });
  const source = await deps.db.get(id, userId);
  if (!source) return fail(404, 'not_found');
  if (source.eventType !== 'save_the_date') return fail(409, 'not_save_the_date');
  const entry = deps.template(source.templateId);
  const { eventType } = parsed.data;
  if (!entry) return fail(400, 'invalid', { issues: ['templateId'] });
  if (eventType === 'save_the_date' || !entry.manifest.categories.includes(eventType))
    return fail(400, 'invalid', { issues: ['eventType'] });
  const doc = followUpDocument(entry.manifest, entry.defaults, source.draft, eventType);
  // "noa-and-itay-save-the-date" → "noa-and-itay"; otherwise from the names (the RPC makes it unique)
  const slug = usableSlug(followUpSlug(source.slug)) ?? usableSlug(doc.share.slug) ?? randomSlug();
  let created: { id: string; slug: string };
  try {
    created = await deps.db.create(
      userId,
      entry.manifest.id,
      eventType,
      slug,
      { ...doc, share: { ...doc.share, slug } },
      source.id,
    );
  } catch (err) {
    // the save-the-date's first full invitation is free; another one counts like any invitation
    // (the database's invitations_active_limit)
    return refusedOverLimit(err, deps);
  }
  return ok({ ok: true, id: created.id, slug: created.slug }, 201);
}

// ─── autosave ────────────────────────────────────────────────────────────────────────────────────

export const SaveDraftSchema = z.strictObject({ draft: z.unknown(), updatedAt: z.string().min(1) });

export async function saveDraft(
  userId: string,
  id: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = SaveDraftSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  // any known schema version (an editor still open on the previous release saves v1): stored as the latest
  const draft = safeMigrateDocument(parsed.data.draft);
  if (!draft.success) return fail(422, 'invalid', { issues: draft.issues.slice(0, 20).map((i) => i.path) });
  // a language beyond Hebrew and English needs the `languages` feature — unless the draft had it
  // already (switched off since: the host can still edit and remove it)
  if (paidLocales(draft.data.locales).length && (await languagesRefused(draft.data.locales, id, deps))) {
    const stored = await deps.db.get(id, userId);
    if (!stored) return fail(404, 'not_found');
    const refused = await languagesRefused(draft.data.locales, id, deps, stored.draft.locales);
    if (refused) return refused;
  }
  // Without the `cinematic` feature the editor hides the v2 controls, and the server refuses what they
  // would add: a new or changed v2 value. What the stored draft has already stays (the host keeps
  // saving a draft made while the feature was on).
  if (deps.cinematic && hasCinematicValues(draft.data) && !(await deps.cinematic(id))) {
    const stored = await deps.db.get(id, userId);
    if (!stored) return fail(404, 'not_found');
    const introduced = introducedCinematic(stored.draft, draft.data);
    if (introduced.length)
      return fail(403, 'feature_off', { feature: 'cinematic', issues: introduced.slice(0, 20) });
  }
  // A design concept may move the invitation to another template (features/art-direction): one this
  // deployment has — an unlisted one only for the admins, unless the invitation is on it already.
  const entry = deps.template(draft.data.templateId);
  if (!entry) return fail(422, 'invalid', { issues: ['templateId'] });
  if (!entry.manifest.listed && deps.admin === false) {
    const stored = await deps.db.get(id, userId);
    if (!stored) return fail(404, 'not_found');
    if (stored.templateId !== entry.manifest.id) return fail(422, 'invalid', { issues: ['templateId'] });
  }
  // The gallery's section (feature `live_gallery`) the same way: a new one needs the feature.
  const galleryIds = draft.data.sections.filter((s) => s.type === 'live_gallery').map((s) => s.id);
  if (deps.liveGallery && galleryIds.length && !(await deps.liveGallery(id))) {
    const stored = await deps.db.get(id, userId);
    if (!stored) return fail(404, 'not_found');
    const had = new Set(stored.draft.sections.filter((s) => s.type === 'live_gallery').map((s) => s.id));
    const added = galleryIds.filter((sid) => !had.has(sid));
    if (added.length)
      return fail(403, 'feature_off', {
        feature: 'live_gallery',
        issues: added.map((sid) => `sections.${draft.data.sections.findIndex((s) => s.id === sid)}`),
      });
  }
  const result = await deps.db.saveDraft(id, userId, draft.data, parsed.data.updatedAt);
  if (!result) return fail(404, 'not_found');
  if (!result.ok) return fail(409, 'conflict', { updatedAt: result.updatedAt, draft: result.draft });
  // the family's open review pages show the new draft
  if (result.reviewChannel) await deps.broadcast?.(result.reviewChannel, 'draft');
  return ok({ ok: true, updatedAt: result.updatedAt });
}

// ─── slug ────────────────────────────────────────────────────────────────────────────────────────

export async function checkSlug(slug: string, id: string | null, deps: HostDeps): Promise<ApiResult> {
  // the address the host is about to set: the rule of new addresses ('---', 'my-slug-' are refused)
  if (!NEW_SLUG_RE.test(slug)) return ok({ ok: true, valid: false, available: false });
  return ok({ ok: true, valid: true, available: await deps.db.slugAvailable(slug, id) });
}

// ─── publish ─────────────────────────────────────────────────────────────────────────────────────

export const PublishSchema = z.strictObject({ slug: z.string().optional() });

export async function publish(userId: string, id: string, raw: unknown, deps: HostDeps): Promise<ApiResult> {
  const parsed = PublishSchema.safeParse(raw ?? {});
  if (!parsed.success) return fail(400, 'invalid');
  const inv = await deps.db.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  const entry = deps.template(inv.templateId);
  if (!entry) return fail(500, 'template_missing');

  const previousSlug = inv.status === 'published' ? inv.slug : null;
  const slug = parsed.data.slug?.trim() || inv.slug;
  // a new address follows the rule of new ones (the stored one stays as it is, whatever its form)
  if (slug !== inv.slug && !NEW_SLUG_RE.test(slug)) return fail(422, 'slug_invalid');
  const draft = { ...inv.draft, share: { ...inv.draft.share, slug } };
  // Validate first, so a failed publish never leaves a half-applied slug change behind.
  // (share.slug is checked here too — the schema's slug format rule.)
  // an RSVP form the plan keeps off isn't shown, so what is missing in it doesn't hold the invitation back
  const replies = !deps.features || (await deps.features(id)).has('rsvp');
  const { errors, warnings } = validateDocument(replies ? draft : withoutRsvp(draft), entry.manifest, {
    mode: 'publish',
    now: deps.now(),
  });
  if (errors.length) return fail(422, 'invalid', { issues: errors, warnings });
  const refused = await languagesRefused(draft.locales, id, deps);
  if (refused) return refused;
  // a language with machine text the host hasn't approved (or whose source changed since) waits
  if (deps.translations) {
    const locales = blockedLocales(draft, await deps.translations(id, userId));
    if (locales.length) return fail(422, 'translations_unreviewed', { locales });
  }
  if (deps.entitlements) {
    const e = await deps.entitlements();
    const needsPremium = isPremiumTemplate(entry.manifest);
    const animated = sceneOn(draft, entry.manifest, true);
    const creditOff = draft.sections.some((s) => s.type === 'footer' && (!s.enabled || !s.data.showCredit));
    const lacks = ((needsPremium || animated) && !e.premiumTemplates) || (creditOff && !e.removeBranding);
    const extras = lacks ? await deps.extras?.(id) : undefined;
    const premium = e.premiumTemplates || !!extras?.gift || !!extras?.pass;
    if (needsPremium && !premium) return fail(402, 'premium_template');
    // an animated invitation (the scroll scene) is part of the paid plans too, on any design
    if (animated && !premium) return fail(402, 'premium_scene');
    // the credit is the footer's: a footer turned off (the editor never does that — an API call can)
    // takes the credit with it, which is the paid plans' too
    if (creditOff && !e.removeBranding && !extras?.pass) return fail(402, 'branding');
  }
  // publishing an archived invitation brings it back from the archive: it counts again, as restoring
  // does (and is refused the same way at the plan's limit — before its address changes)
  if (inv.status === 'archived' && !inv.sourceSlug) {
    const limited = await noRoom(deps);
    if (limited) return limited;
  }
  if (slug !== inv.slug) {
    const res = await deps.db.setSlug(id, userId, slug);
    if (!res) return fail(404, 'not_found');
    if (!res.ok) return fail(409, res.code === 'taken' ? 'slug_taken' : 'slug_invalid');
  }
  let published: Awaited<ReturnType<HostDeps['db']['publish']>>;
  try {
    published = await deps.db.publish(id, userId);
  } catch (err) {
    // the database's own count (another event made active at the same moment, or a second full
    // invitation of a save-the-date): the same 402, not a server error
    return refusedOverLimit(err, deps);
  }
  if (!published) return fail(404, 'not_found');
  deps.revalidate(published.slug);
  if (previousSlug && previousSlug !== published.slug) deps.revalidate(previousSlug);
  // the save-the-date it was created from links here now (and follows a new slug)
  if (inv.sourceSlug) deps.revalidate(inv.sourceSlug);
  deps.voice?.(id, userId, draft);
  return ok({ ok: true, ...published, warnings });
}

// ─── versions / restore ──────────────────────────────────────────────────────────────────────────

export async function listVersions(userId: string, id: string, deps: HostDeps): Promise<ApiResult> {
  const inv = await deps.db.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  return ok({ ok: true, versions: await deps.db.versions(id, userId) });
}

export async function getVersion(
  userId: string,
  id: string,
  version: number,
  deps: HostDeps,
): Promise<ApiResult> {
  if (!Number.isInteger(version) || version < 1) return fail(400, 'invalid');
  const doc = await deps.db.version(id, userId, version);
  return doc ? ok({ ok: true, version, document: doc }) : fail(404, 'not_found');
}

export async function restoreVersion(
  userId: string,
  id: string,
  version: number,
  deps: HostDeps,
): Promise<ApiResult> {
  if (!Number.isInteger(version) || version < 1) return fail(400, 'invalid');
  const restored = await deps.db.restore(id, userId, version);
  if (!restored) return fail(404, 'not_found');
  const inv = await deps.db.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  return ok({ ok: true, draft: inv.draft, updatedAt: inv.updatedAt });
}

/**
 * GET /api/invitations/:id — the draft and when it was saved (the gallery's "design it for me" puts
 * the chosen design on the invitation it just made, then saves it with this `updatedAt`).
 */
export async function getDraft(userId: string, id: string, deps: HostDeps): Promise<ApiResult> {
  const inv = await deps.db.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  return ok({ ok: true, draft: inv.draft, updatedAt: inv.updatedAt, templateId: inv.templateId });
}

// ─── the history: every publish and the draft's saves (Phase 5C) ─────────────────────────────────

/** GET /api/invitations/:id/history — publishes and saves, newest first, with the keeping rules. */
export async function listHistory(userId: string, id: string, deps: HostDeps): Promise<ApiResult> {
  const inv = await deps.db.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  return ok({
    ok: true,
    entries: await deps.db.history(id, userId),
    keep: { days: VERSIONS.keepSavesDays, max: VERSIONS.maxSaves },
  });
}

/** GET /api/invitations/:id/history/:entry — one entry with its document (preview, what changed). */
export async function getEntry(
  userId: string,
  id: string,
  entryId: number,
  deps: HostDeps,
): Promise<ApiResult> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) return fail(400, 'invalid');
  const found = await deps.db.entry(id, userId, entryId);
  return found ? ok({ ok: true, entry: found.entry, document: found.document }) : fail(404, 'not_found');
}

/**
 * POST /api/invitations/:id/history/:entry/restore — the entry becomes the draft; the draft it
 * replaces is kept in the history first (the restore can be undone). → { draft, updatedAt }
 */
export async function restoreEntry(
  userId: string,
  id: string,
  entryId: number,
  deps: HostDeps,
): Promise<ApiResult> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) return fail(400, 'invalid');
  const restored = await deps.db.restoreEntry(id, userId, entryId);
  if (!restored) return fail(404, 'not_found');
  if (restored.reviewChannel) await deps.broadcast?.(restored.reviewChannel, 'draft');
  // whether the restored draft is what guests see, for the editor's "unpublished changes" (the live
  // version brought back takes it away). The restore is done: a failed read only leaves it unsaid.
  const now = await deps.db.get(id, userId).catch(() => null);
  return ok({
    ok: true,
    draft: restored.draft,
    updatedAt: restored.updatedAt,
    ...(now ? { unpublishedChanges: hasUnpublishedChanges({ ...now, draft: restored.draft }) } : {}),
  });
}

export const SnapshotSchema = z.strictObject({ reason: z.enum(['concept', 'restore']) });

/** POST /api/invitations/:id/snapshot { reason } — the draft kept before a design concept replaces it. */
export async function snapshotDraft(
  userId: string,
  id: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = SnapshotSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const kept = await deps.db.snapshot(id, userId, parsed.data.reason);
  return kept ? ok({ ok: true, kept: kept.id !== null }) : fail(404, 'not_found');
}

// ─── duplicate / archive ─────────────────────────────────────────────────────────────────────────

export async function duplicate(userId: string, id: string, deps: HostDeps): Promise<ApiResult> {
  const limited = await noRoom(deps);
  if (limited) return limited;
  let copy: { id: string; slug: string } | null;
  try {
    copy = await deps.db.duplicate(id, userId);
  } catch (err) {
    return refusedOverLimit(err, deps);
  }
  return copy ? ok({ ok: true, ...copy }, 201) : fail(404, 'not_found');
}

export const ArchiveSchema = z.strictObject({ archived: z.boolean() });

export async function setArchived(
  userId: string,
  id: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = ArchiveSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  if (!parsed.data.archived) {
    // back from the archive: it counts again
    const inv = await deps.db.get(id, userId);
    if (inv?.status === 'archived' && !inv.sourceSlug) {
      const limited = await noRoom(deps);
      if (limited) return limited;
    }
  }
  let res: Awaited<ReturnType<HostDeps['db']['setArchived']>>;
  try {
    res = await deps.db.setArchived(id, userId, parsed.data.archived);
  } catch (err) {
    return refusedOverLimit(err, deps);
  }
  if (!res) return fail(404, 'not_found');
  deps.revalidate(res.slug);
  // a save-the-date links to its full invitation only while that one is published
  const sourceSlug = (await deps.db.get(id, userId))?.sourceSlug;
  if (sourceSlug) deps.revalidate(sourceSlug);
  return ok({ ok: true, ...res });
}

// ─── responses (§9B.3-G) ─────────────────────────────────────────────────────────────────────────

/** DELETE a guest's reply (and its attendees) from the dashboard. */
export async function deleteResponse(
  userId: string,
  id: string,
  responseId: string,
  deps: HostDeps,
): Promise<ApiResult> {
  if (!(await deps.db.deleteResponse(id, userId, responseId))) return fail(404, 'not_found');
  return ok({ ok: true });
}

const LinkSchema = z.strictObject({ guestId: z.uuid().nullable() });

/** PATCH { guestId } — a reply from the general link matched to a guest on the list (null: unmatched). */
export async function linkResponse(
  userId: string,
  id: string,
  responseId: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = LinkSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const done = await deps.db.linkResponse(id, userId, responseId, parsed.data.guestId);
  if (done === 'taken') return fail(409, 'taken');
  if (done !== 'ok') return fail(404, 'not_found');
  return ok({ ok: true });
}

const NotifySchema = z.strictObject({ mode: z.enum(NOTIFY_MODES) });

/** How the host hears about replies: every reply, a daily digest, or not at all. */
export async function setNotify(
  userId: string,
  id: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = NotifySchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  if (!(await deps.db.setNotify(id, userId, parsed.data.mode))) return fail(404, 'not_found');
  return ok({ ok: true, mode: parsed.data.mode });
}

// ─── uploads (§4 storage: signed upload URLs, MIME whitelist, size limits) ───────────────────────

export const UPLOAD_LIMITS: Record<string, { kind: 'image' | 'video' | 'audio'; ext: string; max: number }> =
  {
    'image/jpeg': { kind: 'image', ext: 'jpg', max: 8 * 1024 * 1024 },
    'image/png': { kind: 'image', ext: 'png', max: 8 * 1024 * 1024 },
    'image/webp': { kind: 'image', ext: 'webp', max: 8 * 1024 * 1024 },
    'image/avif': { kind: 'image', ext: 'avif', max: 8 * 1024 * 1024 },
    'video/mp4': { kind: 'video', ext: 'mp4', max: 15 * 1024 * 1024 },
    'audio/mpeg': { kind: 'audio', ext: 'mp3', max: 10 * 1024 * 1024 },
  };

export const UploadSchema = z.strictObject({
  contentType: z.string(),
  size: z.number().int().positive(),
});

export async function createUpload(
  userId: string,
  id: string,
  raw: unknown,
  deps: HostDeps,
): Promise<ApiResult> {
  const parsed = UploadSchema.safeParse(raw);
  if (!parsed.success) return fail(400, 'invalid');
  const limit = UPLOAD_LIMITS[parsed.data.contentType];
  if (!limit) return fail(415, 'unsupported_type');
  if (parsed.data.size > limit.max) return fail(413, 'too_large', { max: limit.max });
  const inv = await deps.db.get(id, userId);
  if (!inv) return fail(404, 'not_found');
  const path = `${userId}/${id}/${randomUUID()}.${limit.ext}`;
  const signed = await deps.db.signedUpload(path);
  return ok({
    ok: true,
    path: signed.path,
    token: signed.token,
    /** PUT the file here (raw body, its content type) */
    url: signed.url,
    ref: `upload:${signed.path}`,
    kind: limit.kind,
  });
}
