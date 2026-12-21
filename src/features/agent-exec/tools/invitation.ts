import 'server-only';
import { z } from 'zod';
import { rethemeDocument } from '@/features/art-direction/apply';
import { CATALOG, LOCKED_TYPES, newSection, type CatalogKey } from '@/features/invitations/editor/catalog';
import { getAt, insertAt, moveAt, removeAt, setAt } from '@/features/invitations/editor/paths';
import {
  EVENT_TYPES,
  LOCALES,
  type InvitationDocument,
  type L10n,
} from '@/features/invitations/contracts/types';
import { InvitationDocumentSchema } from '@/features/invitations/contracts/schemas';
import { validateDocument } from '@/features/invitations/contracts/validate';
import {
  createInvitation,
  duplicate,
  publish,
  saveDraft,
  setArchived,
} from '@/features/invitations/server/host-api';
import { posterImage } from '@/features/invitations/app/poster';
import { assetBasesFromEnv } from '@/features/invitations/renderer/assets';
import { isPremiumTemplate } from '@/features/invitations/templates/tier';
import { serverEnv } from '@/lib/env';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import type { Card } from '../types';
import { studioHref } from './chat';
import {
  defineTool,
  fromApi,
  InvitationIdSchema,
  toolError,
  type ToolContext,
  type ToolDef,
} from '../server/registry';

/**
 * The events and the invitation itself: the host's events, the template gallery, a new invitation,
 * any change to the draft (every field the editor has, by its path), another design, publishing.
 * Every write goes through the host API's own functions (saveDraft, publish…) with the same checks.
 */

const L10nInput = z
  .record(z.enum(LOCALES), z.string().max(400))
  .describe('Text per language code, e.g. {"he": "דנה ויואב", "en": "Dana & Yoav"}');

const editorHref = (id: string) => `/app/invitations/${id}/edit`;
const pick = (v: L10n | null | undefined) =>
  v ? (v.he ?? v.en ?? Object.values(v).find(Boolean) ?? '') : '';

// ─── events ──────────────────────────────────────────────────────────────────────────────────────

const listEvents = defineTool({
  name: 'list_events',
  group: 'core',
  label: 'בודק את האירועים שלך',
  description:
    "Lists the host's events (invitations) with their id, names, type, date, status, link and guest/reply counts. Call it first when you don't know which event the host means.",
  risk: 'R0',
  input: z.strictObject({
    includeArchived: z.boolean().optional().describe('Also archived events (default false)'),
  }),
  run: async (ctx, input) => {
    const list = await ctx.deps.db.list(ctx.userId);
    const events = list
      .filter((e) => input.includeArchived || e.status !== 'archived')
      .map((e) => ({
        id: e.id,
        hosts: [pick(e.hosts.primary), pick(e.hosts.secondary ?? null)].filter(Boolean).join(' & '),
        eventType: e.eventType,
        date: e.date,
        status: e.status,
        templateId: e.templateId,
        link: e.status === 'published' ? `${ctx.base}/i/${e.slug}` : null,
        unpublishedChanges: e.unpublishedChanges,
        guests: e.guests,
        sent: e.sent,
        responses: e.responses,
        attending: e.attending,
        current: e.id === ctx.invitationId,
      }));
    return { ok: true, data: { events } };
  },
});

// ─── templates ───────────────────────────────────────────────────────────────────────────────────

/** designs in one row: every fitting one for most event types; birthdays page on */
const PAGE = 24;

const listTemplates = defineTool({
  name: 'list_templates',
  group: 'invitation',
  label: 'מחפש עיצובים',
  description:
    "Shows the host the invitation designs (templates) as a row of pictures in the chat, each a button: a tap sends their pick (the design's name and id) and you then call change_template (or create_invitation). A page holds every fitting design up to 24; when there are more, the row ends with a 'more' tile and the result gives nextOffset: call again with offset=nextOffset (same filters) for the next designs, never the same page twice. nextOffset null: every fitting design was shown. Returns id, name, premium or not, event types, languages and colour presets, and total. Filter by event type (the event's own: only those can be applied) and/or a word from the name; with invitationId the current design is marked and left out of the row.",
  risk: 'R0',
  input: z.strictObject({
    invitationId: z.uuid().optional().describe('The event whose design may change (marks its current one)'),
    eventType: z.enum(EVENT_TYPES).optional().describe('Only designs made for this event type'),
    search: z.string().max(60).optional().describe('A word from the design name (Hebrew or English)'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(63)
      .optional()
      .describe(`Designs per page, default ${PAGE} (6 to ${PAGE})`),
    offset: z
      .number()
      .int()
      .min(0)
      .max(200)
      .optional()
      .describe('Where the page starts: the last result’s nextOffset, for more designs'),
  }),
  run: async (ctx, input) => {
    const q = input.search?.trim().toLowerCase();
    const inv = input.invitationId
      ? await ctx.deps.db.get(input.invitationId, ctx.userId).catch(() => null)
      : null;
    const current = inv?.templateId ?? null;
    // the event's own type when there is an event: change_template takes no other
    const eventType = inv?.draft.eventType ?? input.eventType;
    const env = serverEnv();
    const bases = assetBasesFromEnv({
      supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL,
      templateMediaBaseUrl: env.NEXT_PUBLIC_TEMPLATE_MEDIA_BASE_URL,
    });
    const fitting = [...TEMPLATES.values()]
      .filter((t) => t.manifest.listed || ctx.deps.admin === true)
      .filter((t) => !eventType || t.manifest.categories.includes(eventType))
      .filter((t) => t.manifest.id !== current)
      .filter(
        (t) =>
          !q ||
          Object.values(t.manifest.name).some((n) => n?.toLowerCase().includes(q)) ||
          t.manifest.id.includes(q),
      );
    const total = fitting.length;
    // past the end (a stale offset): from the start again
    const restarted = (input.offset ?? 0) > 0 && (input.offset ?? 0) >= total;
    const offset = restarted ? 0 : (input.offset ?? 0);
    const size = Math.min(PAGE, Math.max(6, input.limit ?? PAGE));
    const page = fitting.slice(offset, offset + size);
    const next = offset + page.length < total ? offset + page.length : null;
    const rows = page.map((t) => ({
      id: t.manifest.id,
      name: t.manifest.name,
      premium: isPremiumTemplate(t.manifest),
      eventTypes: t.manifest.categories,
      languages: t.manifest.supportsLocales,
      palettes: t.manifest.palettePresets.map((p) => ({ id: p.id, name: pick(p.name) })),
      poster: posterImage(t.manifest, bases),
    }));
    const card: Card = {
      title: `${current ? 'עיצובים אחרים להזמנה' : 'עיצובים מתאימים'}${
        total > page.length ? ` · ${offset + 1}–${offset + page.length} מתוך ${total}` : ''
      }`,
      choices: rows.map((r) => {
        const name = pick(r.name) || r.id;
        return {
          label: `${name}${r.premium ? ' · פרימיום' : ''}`,
          reply: `העיצוב "${name}" (${r.id})`,
          template: r.id,
          ...(r.poster ? { image: r.poster } : {}),
          ...(r.premium ? { premium: true } : {}),
        };
      }),
    };
    if (next !== null)
      card.choices!.push({
        label: `עוד ${total - next} עיצובים`,
        reply: `תראה לי עוד עיצובים (offset ${next})`,
        more: true,
      });
    return {
      ok: true,
      data: {
        ...(current ? { current } : {}),
        total,
        offset,
        nextOffset: next,
        templates: rows.map(({ poster: _poster, ...r }) => r),
        note: `${restarted ? 'Every design was already shown; this starts again from the first. ' : ''}${
          next === null
            ? offset > 0
              ? 'The host sees these as pictures to tap. This was the last page: every design for this event type has now been shown.'
              : 'The host sees these as pictures to tap: every design for this event type. Wait for their pick.'
            : `The host sees these as pictures to tap, and a tile for ${total - next} more. Wait for their pick; for more, call list_templates with offset ${next}.`
        }`,
      },
      card,
    };
  },
});

const getTemplateDetails = defineTool({
  name: 'get_template',
  group: 'invitation',
  label: 'קורא את פרטי העיצוב',
  description:
    "One design's details: its colour presets with their palettes, the palette keys a host may change, font pairs, seal colours and languages. Use before changing colours or fonts.",
  risk: 'R0',
  input: z.strictObject({ templateId: z.string().min(1).max(60) }),
  run: async (ctx, { templateId }) => {
    const t = TEMPLATES.get(templateId);
    if (!t || (!t.manifest.listed && ctx.deps.admin !== true))
      return toolError('not_found', 'No such design.');
    const m = t.manifest;
    return {
      ok: true,
      data: {
        id: m.id,
        name: m.name,
        premium: isPremiumTemplate(m),
        eventTypes: m.categories,
        languages: m.supportsLocales,
        palettePresets: m.palettePresets,
        editablePaletteKeys: m.tokens.editablePaletteKeys,
        // by their fonts, so the host hears names they can picture (titles / text, Hebrew and Latin)
        fontPairs: m.fontPairs.map((f) => ({
          id: f.id,
          titles: { he: f.display.hebrew, en: f.display.latin },
          text: { he: f.body.hebrew, en: f.body.latin },
        })),
        sealColors: m.cover.sealColors,
      },
    };
  },
});

// ─── a new invitation ────────────────────────────────────────────────────────────────────────────

const createInvitationTool = defineTool({
  name: 'create_invitation',
  group: 'invitation',
  label: 'יוצר הזמנה חדשה',
  description:
    "Creates a new invitation draft on a design: event type, languages, the hosts' names in every chosen language, date, start time, time zone, and optionally the venue and a personal line. Weddings and other couple events need hosts.secondary. Ask the host for what is missing instead of inventing names or dates. The draft is private until published.",
  risk: 'R1',
  input: z.strictObject({
    templateId: z.string().min(1).max(60).describe('From list_templates'),
    eventType: z.enum(EVENT_TYPES),
    locales: z
      .array(z.enum(LOCALES))
      .min(1)
      .max(LOCALES.length)
      .describe('Languages, e.g. ["he"] or ["he","en"]'),
    defaultLocale: z.enum(LOCALES),
    hosts: z.strictObject({
      primary: L10nInput,
      secondary: L10nInput.optional().describe('The second name (couple events)'),
      parents: L10nInput.optional(),
    }),
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .describe('YYYY-MM-DD'),
    startTime: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .describe('HH:mm'),
    endTime: z
      .string()
      .regex(/^\d{2}:\d{2}$/)
      .optional(),
    timezone: z.string().max(64).optional().describe('IANA time zone, default Asia/Jerusalem'),
    age: z.number().int().min(1).max(120).optional().describe('Birthday: the age shown on the cover'),
    paletteId: z.string().max(60).optional().describe("One of the design's colour presets"),
    venue: z.strictObject({ name: L10nInput, address: L10nInput }).optional(),
    story: L10nInput.optional().describe('A personal line for the story section'),
  }),
  run: async (ctx, input) => {
    const res = await createInvitation(
      ctx.userId,
      { ...input, timezone: input.timezone ?? 'Asia/Jerusalem' },
      ctx.deps,
    );
    return fromApi(res, (body) => {
      const id = String(body.id);
      return {
        data: { id, slug: body.slug, editor: editorHref(id) },
        card: {
          title: 'נוצרה טיוטת הזמנה',
          lines: [
            {
              label: 'עיצוב',
              value: pick(TEMPLATES.get(input.templateId)?.manifest.name) || input.templateId,
            },
            { label: 'תאריך', value: input.date },
          ],
          link: { href: editorHref(id), label: 'פתיחה בעורך' },
        },
        undo: { tool: 'set_archived', input: { invitationId: id, archived: true }, label: 'העברה לארכיון' },
        changed: ['events'],
        // the studio goes on in the new event's own studio (its invitation beside the chat)
        open: { href: studioHref(id), carryOn: false },
      };
    });
  },
});

// ─── reading the draft ───────────────────────────────────────────────────────────────────────────

const getInvitation = defineTool({
  name: 'get_invitation',
  group: 'invitation',
  label: 'קורא את ההזמנה',
  description:
    "Reads an invitation's draft document (the JSON the editor edits): theme (palette, fonts), cover, hosts, event (date, times), locales, and sections — each with its index, id, type, enabled flag and data. Use it before edit_invitation to find the exact paths, e.g. sections.3.data.items.0.name.he. `section` narrows to one section by id to keep it short.",
  risk: 'R0',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    section: z.string().max(60).optional().describe('A section id: return only that section'),
  }),
  run: async (ctx, { invitationId, section }) => {
    const inv = await ctx.deps.db.get(invitationId, ctx.userId);
    if (!inv) return toolError('not_found');
    const doc = inv.draft;
    if (section) {
      const index = doc.sections.findIndex((s) => s.id === section);
      if (index < 0) return toolError('not_found', 'No section with that id.', { sections: outline(doc) });
      return { ok: true, data: { index, path: `sections.${index}`, section: doc.sections[index] } };
    }
    return {
      ok: true,
      data: {
        status: inv.status,
        slug: inv.slug,
        link: inv.status === 'published' ? `${ctx.base}/i/${inv.slug}` : null,
        updatedAt: inv.updatedAt,
        outline: outline(doc),
        document: doc,
      },
    };
  },
});

const outline = (doc: InvitationDocument) =>
  doc.sections.map((s, i) => ({ index: i, id: s.id, type: s.type, enabled: s.enabled }));

// ─── editing the draft ───────────────────────────────────────────────────────────────────────────

const OpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('set'),
    path: z
      .string()
      .min(1)
      .max(200)
      .describe('Dotted path in the document, e.g. "hosts.primary.he" or "sections.2.data.title.en"'),
    value: z.unknown().describe('The new value (any JSON)'),
  }),
  z.strictObject({
    op: z.literal('insert'),
    path: z.string().min(1).max(200).describe('Path of an array, e.g. "sections.4.data.items"'),
    value: z.unknown(),
    index: z.number().int().min(0).optional().describe('Position; default the end'),
  }),
  z.strictObject({
    op: z.literal('remove'),
    path: z
      .string()
      .min(1)
      .max(200)
      .describe('Path of the array item to remove, e.g. "sections.4.data.items.2"'),
  }),
  z.strictObject({
    op: z.literal('move'),
    path: z.string().min(1).max(200).describe('Path of an array'),
    from: z.number().int().min(0),
    to: z.number().int().min(0),
  }),
  z.strictObject({
    op: z.literal('add_section'),
    kind: z
      .enum(CATALOG.map((c) => c.key) as [CatalogKey, ...CatalogKey[]])
      .describe('Which kind of section to add'),
    index: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe('Position among sections; default before the RSVP/footer'),
  }),
]);
type Op = z.infer<typeof OpSchema>;

/** The ops on the document; a locked section (hero, footer) can't be removed or moved. */
export function applyOps(
  doc: InvitationDocument,
  ops: readonly Op[],
): InvitationDocument | { error: string; op: number } {
  let next = doc;
  for (const [i, op] of ops.entries()) {
    if (op.op === 'add_section') {
      const entry = CATALOG.find((c) => c.key === op.kind)!;
      const t = TEMPLATES.get(next.templateId);
      if (!t) return { error: 'template_missing', op: i };
      const section = newSection(entry, next, t.manifest, t.defaults);
      const footer = next.sections.findIndex((s) => s.type === 'footer');
      const end = footer >= 0 ? footer : next.sections.length;
      const at = Math.min(Math.max(op.index ?? end, 1), end);
      next = insertAt(next, 'sections', section, at);
      continue;
    }
    const target = op.op === 'move' || op.op === 'insert' ? getAt(next, op.path) : undefined;
    if ((op.op === 'move' || op.op === 'insert') && !Array.isArray(target))
      return { error: 'not_an_array', op: i };
    const top = /^sections\.(\d+)$/.exec(op.path);
    if (op.op === 'remove' && top) {
      const s = next.sections[Number(top[1])];
      if (s && LOCKED_TYPES.includes(s.type)) return { error: 'locked_section', op: i };
    }
    if (op.op === 'move' && op.path === 'sections') {
      const moving = next.sections[op.from];
      if (!moving || LOCKED_TYPES.includes(moving.type)) return { error: 'locked_section', op: i };
      const last = next.sections.length - 1;
      if (op.to < 1 || (next.sections[last]?.type === 'footer' && op.to >= last))
        return { error: 'locked_section', op: i };
    }
    if (op.op !== 'insert' && op.op !== 'move' && getAt(next, op.path) === undefined && op.op === 'remove')
      return { error: 'no_such_path', op: i };
    try {
      next =
        op.op === 'set'
          ? setAt(withParents(next, op.path), op.path, op.value)
          : op.op === 'insert'
            ? insertAt(next, op.path, op.value, op.index)
            : op.op === 'remove'
              ? removeAt(next, op.path)
              : moveAt(next, op.path, op.from, op.to);
    } catch {
      // a path through something that isn't there (an array item past the end, a value that isn't an object)
      return { error: 'no_such_path', op: i };
    }
  }
  return next;
}

/**
 * The rules a change broke (validate.ts, as the editor shows them: content rules are warnings while
 * editing, errors only those that block): the ones the draft didn't break before, at most 10, so the
 * agent fixes them now instead of the host finding them at publish.
 */
function newProblems(previous: InvitationDocument, next: InvitationDocument) {
  const t = TEMPLATES.get(next.templateId);
  if (!t) return [];
  const key = (i: { path: string; code: string }) => `${i.path}|${i.code}`;
  const check = (d: InvitationDocument) => validateDocument(d, t.manifest, { mode: 'edit' }).errors;
  const before = new Set(check(previous).map(key));
  return check(next)
    .filter((i) => !before.has(key(i)))
    .slice(0, 10)
    .map((i) => ({ path: i.path, code: i.code, ...(i.params ? { params: i.params } : {}) }));
}

/**
 * The objects a `set` goes through, made where they are missing or null — as the editor does when a
 * control first gives a section its own colours (sections.3.themeOverrides.palette.bg with no
 * themeOverrides yet). Only object keys: an array item that isn't there stays an error.
 */
function withParents(doc: InvitationDocument, path: string): InvitationDocument {
  const keys = path.split('.');
  let next = doc;
  for (let i = 1; i < keys.length; i++) {
    const at = keys.slice(0, i).join('.');
    const here = getAt(next, at);
    if (here !== undefined && here !== null) continue;
    if (/^\d+$/.test(keys[i - 1]!) || /^\d+$/.test(keys[i]!)) return next;
    next = setAt(next, at, {});
  }
  return next;
}

/** Saves a new draft over the stored one: once more on a conflict, from the fresh copy. */
export async function saveFrom(
  ctx: ToolContext,
  invitationId: string,
  make: (current: InvitationDocument) => InvitationDocument | { error: string; op?: number },
) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const inv = await ctx.deps.db.get(invitationId, ctx.userId);
    if (!inv) return { error: toolError('not_found') };
    const next = make(inv.draft);
    if ('error' in next) return { error: toolError(next.error, undefined, { op: next.op }) };
    const res = await saveDraft(
      ctx.userId,
      invitationId,
      { draft: next, updatedAt: inv.updatedAt },
      ctx.deps,
    );
    if (res.status === 409 && attempt === 0) continue;
    return { res, previous: inv.draft, next };
  }
  return { error: toolError('conflict') };
}

export const draftSaved = (
  invitationId: string,
  previous: InvitationDocument,
  title: string,
  lines?: Card['lines'],
) => ({
  card: { title, lines, link: { href: editorHref(invitationId), label: 'לכוונון ידני בעורך' } },
  undo: { tool: 'restore_draft', input: { invitationId, draft: previous }, label: 'ביטול השינוי' },
  changed: ['draft' as const],
});

/** The draft's shape problems, each with what the field takes (Zod names the allowed values). */
export function shapeIssues(doc: InvitationDocument): Array<{ path: string; message: string }> {
  const parsed = InvitationDocumentSchema.safeParse(doc);
  if (parsed.success) return [];
  return parsed.error.issues.slice(0, 12).map((i) => ({ path: i.path.join('.'), message: i.message }));
}

const editInvitation = defineTool({
  name: 'edit_invitation',
  group: 'invitation',
  label: 'מעדכן את ההזמנה',
  description:
    "Changes the invitation draft: any field the editor has, by its dotted path. Texts per language (sections.N.data.title.he…), hosts, event (date, startTime, endTime, hebrewDate, hebrewDateLocales, timeFormat, rsvpDeadline), venues, timeline items, FAQ, RSVP options (the rsvp section's data), cover (enabled, monogram, sealColor from get_template, hint, opening), fonts (theme.fontPairId), the invitation's type size/spacing/motion (theme.tokens.typeScale|spacing|motion, 1 = as designed), the scroll scene (theme.scene), a section's layout, motion (sections.N.animation), media (sections.N.media: an image ref already in the document or a YouTube/Vimeo link), its own type size/spacing/corners (sections.N.themeOverrides.typography|spacing|radius), section enabled flags, music, the share card (share.ogTitle…), plus inserting/removing/moving array items and adding a section. For COLOURS use set_section_colors / set_invitation_colors (they keep text readable). Missing objects along a set path are created. Read the document with get_invitation first for exact paths and values; keep every language the invitation has in sync. All ops are applied together and saved once; the result lists rules the draft now breaks (problems), fix them in another call; if fixing one changes the host's words (a text cut to its limit), tell them what you shortened. Changes go to the draft; publishing is separate.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    ops: z.array(OpSchema).min(1).max(40),
    summary: z
      .string()
      .max(200)
      .optional()
      .describe('One line in Hebrew describing the change, for the host'),
  }),
  run: async (ctx, { invitationId, ops, summary }) => {
    // the draft's shape is checked here first, so a value it doesn't take comes back with the values it
    // does (the save itself only names the paths)
    let issues: Array<{ path: string; message: string }> = [];
    const saved = await saveFrom(ctx, invitationId, (doc) => {
      const next = applyOps(doc, ops);
      if ('error' in next) return next;
      issues = shapeIssues(next);
      return issues.length ? { error: 'invalid' } : next;
    });
    if (issues.length)
      return toolError(
        'invalid',
        'Nothing was saved: some values are not allowed. Each issue says what the field takes; fix them and call again.',
        { issues },
      );
    if ('error' in saved) return saved.error!;
    const problems = newProblems(saved.previous, saved.next);
    return fromApi(saved.res, (body) => ({
      data: { updatedAt: body.updatedAt, ops: ops.length, ...(problems.length ? { problems } : {}) },
      ...draftSaved(invitationId, saved.previous, summary || 'ההזמנה עודכנה'),
    }));
  },
});

const restoreDraft = defineTool({
  name: 'restore_draft',
  group: 'invitation',
  label: 'מחזיר את הגרסה הקודמת',
  description: 'Puts back a previous draft (undo of an edit).',
  risk: 'R1',
  event: true,
  hidden: true,
  input: z.strictObject({ invitationId: InvitationIdSchema, draft: z.unknown() }),
  run: async (ctx, { invitationId, draft }) => {
    const saved = await saveFrom(ctx, invitationId, () => draft as InvitationDocument);
    if ('error' in saved) return saved.error!;
    return fromApi(saved.res, () => ({
      data: { restored: true },
      card: { title: 'השינוי בוטל', link: { href: editorHref(invitationId), label: 'לכוונון ידני בעורך' } },
      changed: ['draft'],
    }));
  },
});

const changeTemplate = defineTool({
  name: 'change_template',
  group: 'invitation',
  label: 'מחליף עיצוב',
  description:
    "Moves the invitation to another design. The host's content stays; colours, fonts and the design's own pictures follow the new design. Premium designs need a paid plan to publish.",
  risk: 'R1',
  event: true,
  input: z.strictObject({ invitationId: InvitationIdSchema, templateId: z.string().min(1).max(60) }),
  run: async (ctx, { invitationId, templateId }) => {
    const to = TEMPLATES.get(templateId);
    if (!to || (!to.manifest.listed && ctx.deps.admin !== true))
      return toolError('not_found', 'No such design.');
    const saved = await saveFrom(ctx, invitationId, (doc) => {
      const from = TEMPLATES.get(doc.templateId);
      if (!from) return { error: 'template_missing' };
      if (!to.manifest.categories.includes(doc.eventType)) return { error: 'wrong_event_type' };
      return rethemeDocument(doc, from, to);
    });
    if ('error' in saved) return saved.error!;
    return fromApi(saved.res, () => ({
      data: { templateId, premium: isPremiumTemplate(to.manifest) },
      ...draftSaved(invitationId, saved.previous, 'העיצוב הוחלף', [
        { label: 'עיצוב חדש', value: pick(to.manifest.name) || templateId },
      ]),
    }));
  },
});

// ─── publish, archive, duplicate ─────────────────────────────────────────────────────────────────

const publishTool = defineTool({
  name: 'publish_invitation',
  group: 'invitation',
  label: 'מפרסם את ההזמנה',
  description:
    'Publishes the draft so guests see it at its link (optionally with a new link slug). This only proposes: the host confirms on a card. If the draft has errors, the card lists them instead; fix them with edit_invitation first.',
  risk: 'R2',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    slug: z.string().min(3).max(60).optional().describe('A new link slug (latin letters, digits, dashes)'),
  }),
  preview: async (ctx, { invitationId, slug }) => {
    const inv = await ctx.deps.db.get(invitationId, ctx.userId);
    if (!inv) return { error: 'not_found' };
    const t = TEMPLATES.get(inv.templateId);
    if (!t) return { error: 'template_missing' };
    const finalSlug = slug?.trim() || inv.slug;
    const draft = { ...inv.draft, share: { ...inv.draft.share, slug: finalSlug } };
    const { errors } = validateDocument(draft, t.manifest, { mode: 'publish', now: ctx.now() });
    if (errors.length)
      return {
        error: 'invalid',
        message: `The draft has ${errors.length} issue(s): ${JSON.stringify(errors.slice(0, 8))}`,
      };
    return {
      title: inv.status === 'published' ? 'פרסום השינויים בהזמנה' : 'פרסום ההזמנה',
      lines: [
        { label: 'קישור', value: `${ctx.base}/i/${finalSlug}` },
        { label: 'מה יקרה', value: 'האורחים יראו את הגרסה הנוכחית של הטיוטה' },
      ],
    };
  },
  run: async (ctx, { invitationId, slug }) => {
    const res = await publish(ctx.userId, invitationId, slug ? { slug } : {}, ctx.deps);
    return fromApi(res, (body) => ({
      data: { slug: body.slug, link: `${ctx.base}/i/${String(body.slug)}`, warnings: body.warnings },
      card: {
        title: 'ההזמנה פורסמה',
        lines: [{ label: 'קישור', value: `${ctx.base}/i/${String(body.slug)}` }],
        link: { href: `/i/${String(body.slug)}`, label: 'פתיחת ההזמנה' },
      },
      changed: ['events', 'draft'],
    }));
  },
});

const setArchivedTool = defineTool({
  name: 'set_archived',
  group: 'invitation',
  label: 'מעדכן ארכיון',
  description:
    'Moves an event to the archive or back. Nothing is deleted. Archiving a published invitation takes its page down for the guests (their links stop opening it), so then the host confirms on a card first.',
  risk: 'R1',
  event: true,
  input: z.strictObject({ invitationId: InvitationIdSchema, archived: z.boolean() }),
  // archiving what guests can open is seen by them: the host confirms
  riskFor: async (ctx, { invitationId, archived }) => {
    if (!archived) return 'R1';
    const inv = await ctx.deps.db.get(invitationId, ctx.userId);
    return inv?.status === 'published' ? 'R2' : 'R1';
  },
  preview: async (ctx, { invitationId, archived }) => {
    const inv = await ctx.deps.db.get(invitationId, ctx.userId);
    if (!inv) return { error: 'not_found' };
    return archived
      ? {
          title: 'העברת ההזמנה לארכיון',
          lines: [
            { label: 'מה קורה', value: 'העמוד של ההזמנה יורד: הקישורים שנשלחו לאורחים לא יפתחו אותו' },
            { label: 'מה נשמר', value: 'ההזמנה, המוזמנים והתשובות נשארים; אפשר להחזיר מהארכיון' },
          ],
        }
      : { title: 'החזרת ההזמנה מהארכיון' };
  },
  run: async (ctx, { invitationId, archived }) => {
    const res = await setArchived(ctx.userId, invitationId, { archived }, ctx.deps);
    return fromApi(res, () => ({
      data: { archived },
      card: { title: archived ? 'האירוע הועבר לארכיון' : 'האירוע הוחזר מהארכיון' },
      undo: { tool: 'set_archived', input: { invitationId, archived: !archived }, label: 'ביטול' },
      changed: ['events'],
    }));
  },
});

const duplicateTool = defineTool({
  name: 'duplicate_invitation',
  group: 'invitation',
  label: 'משכפל את ההזמנה',
  description: 'Makes a copy of an invitation as a new draft (the guest list and replies are not copied).',
  risk: 'R1',
  event: true,
  input: z.strictObject({ invitationId: InvitationIdSchema }),
  run: async (ctx, { invitationId }) => {
    const res = await duplicate(ctx.userId, invitationId, ctx.deps);
    return fromApi(res, (body) => {
      const id = String(body.id);
      return {
        data: { id, slug: body.slug },
        card: { title: 'נוצר עותק של ההזמנה', link: { href: editorHref(id), label: 'פתיחת העותק' } },
        undo: {
          tool: 'set_archived',
          input: { invitationId: id, archived: true },
          label: 'העברת העותק לארכיון',
        },
        changed: ['events'],
      };
    });
  },
});

export const invitationTools: ToolDef[] = [
  listEvents,
  listTemplates,
  getTemplateDetails,
  createInvitationTool,
  getInvitation,
  editInvitation,
  restoreDraft,
  changeTemplate,
  publishTool,
  setArchivedTool,
  duplicateTool,
];
