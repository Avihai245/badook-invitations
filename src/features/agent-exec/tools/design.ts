import 'server-only';
import { z } from 'zod';
import { setSectionColors } from '@/features/invitations/editor/presentation';
import type { InvitationDocument, Palette, SectionAnimation } from '@/features/invitations/contracts/types';
import { contrastRatio } from '@/features/invitations/lib/contrast';
import { repairPalette } from '@/features/invitations/lib/photo-palette';
import {
  SECTION_BANDS,
  SECTION_PALETTE_KEYS,
  bandsOf,
  paletteDiff,
  readableWith,
  sameHex,
} from '@/features/invitations/lib/section-colors';
import { sceneOn } from '@/features/invitations/renderer/scene/model';
import { resolvePalette } from '@/features/invitations/renderer/theme';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import { defineTool, fromApi, InvitationIdSchema, toolError, type ToolDef } from '../server/registry';
import { draftSaved, saveFrom } from './invitation';

/**
 * Colours in the chat (docs/chat-agent/ANALYSIS-2.md): the agent reads the invitation's colours and the
 * ready, readable options, offers them (offer_choices) and applies the pick, for the whole invitation or
 * one section, without sending the host to the editor. The same helpers as the editor's colours card
 * (lib/section-colors), so the result is what the editor would make: readable text on any background.
 */

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour as #rrggbb');
const PaletteInput = z
  .strictObject(
    Object.fromEntries(SECTION_PALETTE_KEYS.map((k) => [k, Hex.optional()])) as Record<
      keyof Palette,
      z.ZodOptional<typeof Hex>
    >,
  )
  .describe(
    'Colours by role: bg (background), surface (cards on it), ink (text), inkMuted (secondary text), accent (titles, buttons), accentInk (text on buttons), line (dividers), heroText (text over the cover photo)',
  );

const KEY_ROLES =
  'bg = background, surface = cards and boxes, ink = text, inkMuted = secondary text, accent = titles/buttons/ornaments, accentInk = text on accent buttons, line = dividers, heroText = text over the cover photo';

/** Text on its background below WCAG AA (4.5:1): the pairs, with their ratio. */
const PAIRS: readonly [keyof Palette, keyof Palette][] = [
  ['ink', 'bg'],
  ['inkMuted', 'bg'],
  ['ink', 'surface'],
  ['accentInk', 'accent'],
];
function lowContrast(p: Palette) {
  return PAIRS.map(([fg, bg]) => ({
    pair: `${fg}/${bg}`,
    ratio: Math.round(contrastRatio(p[fg], p[bg]) * 10) / 10,
  })).filter((x) => x.ratio < 4.5);
}

/** The five colours that show a palette best, as swatches. */
const swatchesOf = (p: Palette) => [p.bg, p.surface, p.ink, p.accent, p.accentInk];

type Loaded = { doc: InvitationDocument; base: Palette; editable: ReadonlySet<keyof Palette> };

async function load(
  ctx: Parameters<ToolDef['run']>[0],
  invitationId: string,
): Promise<Loaded | { error: ReturnType<typeof toolError> }> {
  const inv = await ctx.deps.db.get(invitationId, ctx.userId);
  if (!inv) return { error: toolError('not_found') };
  const t = TEMPLATES.get(inv.draft.templateId);
  if (!t) return { error: toolError('template_missing', 'The invitation’s design is not available.') };
  return {
    doc: inv.draft,
    base: resolvePalette(t.manifest, inv.draft),
    editable: new Set(t.manifest.tokens.editablePaletteKeys),
  };
}

const sectionIndex = (doc: InvitationDocument, id: string) => doc.sections.findIndex((s) => s.id === id);

const getColors = defineTool({
  name: 'get_colors',
  group: 'invitation',
  label: 'בודק את הצבעים',
  description: `The invitation's colours: its palette (${KEY_ROLES}) — note: many designs let the host change only some keys for the whole invitation (editableKeys), while a section's own colours take any key — the keys the host may change for the whole invitation, the design's ready colour presets, and every section's own colours. With \`section\` (an id from get_invitation's outline): that section's colours now and three ready readable bands for it (dark, soft, accent) — good options to offer with offer_choices. Use before suggesting or changing colours.`,
  risk: 'R0',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    section: z.string().min(1).max(60).optional().describe('A section id: its colours and ready bands'),
  }),
  run: async (ctx, { invitationId, section }) => {
    const l = await load(ctx, invitationId);
    if ('error' in l) return l.error;
    const t = TEMPLATES.get(l.doc.templateId)!;
    const scene = sceneOn(l.doc, t.manifest, true);
    const data: Record<string, unknown> = {
      ...(scene
        ? {
            scrollScene:
              "On: the invitation plays as one scene, so sections can't take their own colours. Offer turning the scene off (edit_invitation theme.scene.enabled false) or the whole invitation's colours.",
          }
        : {}),
      palette: l.base,
      editableKeys: [...l.editable],
      presets: t.manifest.palettePresets.map((p) => ({
        id: p.id,
        name: p.name.he ?? p.name.en,
        palette: { ...t.manifest.tokens.palette, ...p.palette },
      })),
      sections: l.doc.sections.map((s, index) => ({
        index,
        id: s.id,
        type: s.type,
        enabled: s.enabled,
        ownColors: s.themeOverrides?.palette ?? null,
      })),
    };
    if (section) {
      const index = sectionIndex(l.doc, section);
      if (index < 0) return toolError('not_found', 'No section with that id.');
      const own = l.doc.sections[index]!.themeOverrides?.palette ?? {};
      data.section = {
        id: section,
        index,
        colors: { ...l.base, ...own },
        bands: bandsOf(l.base),
      };
    }
    return { ok: true, data };
  },
});

const setSectionColorsTool = defineTool({
  name: 'set_section_colors',
  group: 'invitation',
  label: 'צובע את האזור',
  description:
    "Gives ONE section its own colours (the rest of the invitation stays): a ready band (dark, soft or accent, from get_colors), your own colours (e.g. only bg; the text, buttons and lines then follow to stay readable, the colours you name are kept as they are), or reset (back to the invitation's colours). The section is its id from get_invitation's outline. Saved to the draft at once, with undo.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    section: z.string().min(1).max(60),
    band: z.enum([...SECTION_BANDS, 'reset']).optional(),
    colors: PaletteInput.optional(),
    summary: z
      .string()
      .max(200)
      .optional()
      .describe('One line in Hebrew for the host, e.g. "לוח הזמנים ברקע ורוד עתיק"'),
  }),
  run: async (ctx, { invitationId, section, band, colors, summary }) => {
    const wanted = Object.fromEntries(
      Object.entries(colors ?? {}).filter(([, v]) => !!v),
    ) as Partial<Palette>;
    if (!band === !Object.keys(wanted).length)
      return toolError('invalid', 'Give either a band or colours (one of them).');
    let applied: Palette | null = null;
    const saved = await saveFrom(ctx, invitationId, (doc) => {
      const t = TEMPLATES.get(doc.templateId);
      if (!t) return { error: 'template_missing' };
      const index = sectionIndex(doc, section);
      if (index < 0) return { error: 'not_found' };
      // one scroll scene: one light for the whole film, a section's own colours don't show
      if (band !== 'reset' && sceneOn(doc, t.manifest, true)) return { error: 'scene_on' };
      const base = resolvePalette(t.manifest, doc);
      if (band === 'reset') return setSectionColors(doc, index, null);
      const effective = { ...base, ...(doc.sections[index]!.themeOverrides?.palette ?? {}) };
      applied = band ? bandsOf(base)[band] : readableWith(effective, wanted);
      return setSectionColors(doc, index, paletteDiff(base, applied));
    });
    if ('error' in saved) {
      const e = saved.error!;
      return !e.ok && e.error === 'scene_on'
        ? toolError(
            'scene_on',
            "The invitation plays as one scroll scene (theme.scene): every section takes the invitation's colours. Offer to turn the scene off (edit_invitation: theme.scene.enabled false) or to change the whole invitation's colours.",
          )
        : e;
    }
    const result = applied as Palette | null;
    const low = result ? lowContrast(result) : [];
    return fromApi(saved.res, (body) => {
      const done = draftSaved(
        invitationId,
        saved.previous,
        summary || (result ? 'צבעי האזור עודכנו' : 'האזור חזר לצבעי ההזמנה'),
      );
      return {
        data: {
          updatedAt: body.updatedAt,
          colors: result,
          // pairs the host's own colours left hard to read (both of a pair named): offer a band
          ...(low.length ? { lowContrast: low } : {}),
        },
        ...done,
        card: { ...done.card, ...(result ? { swatches: swatchesOf(result) } : {}) },
      };
    });
  },
});

const setInvitationColors = defineTool({
  name: 'set_invitation_colors',
  group: 'invitation',
  label: 'משנה את צבעי ההזמנה',
  description:
    "Changes the colours of the WHOLE invitation: one of the design's ready presets (its id, from get_colors), your own colours (only the design's editable keys count; colours you name are kept and the others follow to stay readable), or reset (the design's own colours). For one section only use set_section_colors. Saved to the draft at once, with undo.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    preset: z.string().min(1).max(60).optional(),
    colors: PaletteInput.optional(),
    reset: z.boolean().optional(),
    summary: z.string().max(200).optional(),
  }),
  run: async (ctx, { invitationId, preset, colors, reset, summary }) => {
    const wanted = Object.fromEntries(
      Object.entries(colors ?? {}).filter(([, v]) => !!v),
    ) as Partial<Palette>;
    if ([!!preset, Object.keys(wanted).length > 0, !!reset].filter(Boolean).length !== 1)
      return toolError('invalid', 'Give exactly one of preset, colours or reset.');
    let applied: Palette | null = null;
    let ignored: string[] = [];
    const saved = await saveFrom(ctx, invitationId, (doc) => {
      const t = TEMPLATES.get(doc.templateId);
      if (!t) return { error: 'template_missing' };
      const m = t.manifest;
      const editable = new Set(m.tokens.editablePaletteKeys);
      if (reset) return { ...doc, theme: { ...doc.theme, palette: null } };
      let next: Palette;
      if (preset) {
        const p = m.palettePresets.find((x) => x.id === preset);
        if (!p) return { error: 'not_found' };
        next = { ...m.tokens.palette, ...p.palette };
      } else {
        ignored = Object.keys(wanted).filter((k) => !editable.has(k as keyof Palette));
        // only what this design lets the host change counts — repairing against a colour that is
        // never stored would make the page unreadable where it really shows
        const usable = Object.fromEntries(
          Object.entries(wanted).filter(([k]) => editable.has(k as keyof Palette)),
        ) as Partial<Palette>;
        if (!Object.keys(usable).length) return { error: 'not_editable' };
        const free = new Set([...editable].filter((k) => !(k in usable)));
        next = repairPalette({ ...resolvePalette(m, doc), ...usable }, free);
      }
      const own = Object.fromEntries(
        [...editable].filter((k) => !sameHex(next[k], m.tokens.palette[k])).map((k) => [k, next[k]]),
      );
      const out = { ...doc, theme: { ...doc.theme, palette: Object.keys(own).length ? own : null } };
      // what the page really shows: the design's colours with the stored ones
      applied = resolvePalette(m, out);
      return out;
    });
    if ('error' in saved) {
      const e = saved.error!;
      return !e.ok && e.error === 'not_editable'
        ? toolError(
            'not_editable',
            'This design keeps those colours of the whole invitation fixed (get_colors editableKeys lists what it lets the host change). Offer instead: one of its presets, giving the sections their own colours one by one with set_section_colors (e.g. the dark band), or another design (change_template).',
          )
        : e;
    }
    const result = applied as Palette | null;
    return fromApi(saved.res, (body) => {
      const done = draftSaved(invitationId, saved.previous, summary || 'צבעי ההזמנה עודכנו');
      return {
        data: {
          updatedAt: body.updatedAt,
          colors: result,
          ...(ignored.length ? { notEditableInThisDesign: ignored } : {}),
        },
        ...done,
        card: { ...done.card, ...(result ? { swatches: swatchesOf(result) } : {}) },
      };
    });
  },
});

/**
 * Motion by style: each a whole, valid section animation (contracts SectionAnimation), so the model never
 * writes the fields by guess (docs/chat-agent/ANALYSIS-3.md: "slow_zoom" and "fade" were refused).
 */
export const MOTION_STYLES = {
  none: {
    enter: { preset: 'none', duration: 600, delay: 0, distance: 0, easing: 'smooth' },
    scroll: 'none',
    text: 'none',
    stagger: 0,
    intensity: 1,
  },
  gentle: {
    enter: { preset: 'fade', duration: 900, delay: 0, distance: 16, easing: 'gentle' },
    scroll: 'none',
    text: 'none',
    stagger: 80,
    intensity: 0.7,
  },
  lively: {
    enter: { preset: 'rise', duration: 700, delay: 0, distance: 48, easing: 'spring' },
    scroll: 'parallax',
    text: 'words',
    stagger: 90,
    intensity: 1,
  },
  dramatic: {
    enter: { preset: 'rise_blur', duration: 1200, delay: 0, distance: 80, easing: 'smooth' },
    scroll: 'ken_burns',
    text: 'letters',
    stagger: 60,
    intensity: 1.4,
  },
  zoom: {
    enter: { preset: 'zoom', duration: 900, delay: 0, distance: 40, easing: 'smooth' },
    scroll: 'ken_burns',
    text: 'none',
    stagger: 80,
    intensity: 1,
  },
} as const satisfies Record<string, SectionAnimation>;
type MotionStyle = keyof typeof MOTION_STYLES | 'design';
const STYLE_NAMES: Record<MotionStyle, string> = {
  none: 'בלי תנועה',
  gentle: 'תנועה עדינה',
  lively: 'תנועה חיה',
  dramatic: 'תנועה דרמטית',
  zoom: 'זום',
  design: 'התנועה של העיצוב',
};

const setMotion = defineTool({
  name: 'set_motion',
  group: 'invitation',
  label: 'משנה את התנועה',
  description:
    "Sets how sections move as guests scroll, by style: none (still), gentle (a soft fade), lively (rise with a little bounce, words appear one by one, pictures drift), dramatic (blur-in rise, letters appear, pictures slowly zoom), zoom (sections zoom in, pictures slowly zoom), or design (back to the design's own motion). For every section (sections omitted) or the ones named by id (get_invitation's outline). Saved to the draft at once, with undo.",
  risk: 'R1',
  event: true,
  input: z.strictObject({
    invitationId: InvitationIdSchema,
    style: z.enum(['none', 'gentle', 'lively', 'dramatic', 'zoom', 'design']),
    sections: z
      .array(z.string().min(1).max(60))
      .min(1)
      .max(40)
      .optional()
      .describe('Section ids; omitted: all'),
  }),
  run: async (ctx, { invitationId, style, sections }) => {
    const wanted = sections ? new Set(sections) : null;
    let count = 0;
    const saved = await saveFrom(ctx, invitationId, (doc) => {
      if (wanted && !doc.sections.some((s) => wanted.has(s.id))) return { error: 'not_found' };
      count = 0;
      return {
        ...doc,
        sections: doc.sections.map((s) => {
          if (wanted && !wanted.has(s.id)) return s;
          count++;
          return {
            ...s,
            animation: style === 'design' ? null : structuredClone(MOTION_STYLES[style] as SectionAnimation),
          };
        }),
      } as InvitationDocument;
    });
    if ('error' in saved) {
      const e = saved.error!;
      return !e.ok && e.error === 'not_found'
        ? toolError('not_found', 'No section with these ids.', {
            sections: (await ctx.deps.db.get(invitationId, ctx.userId))?.draft.sections.map((s) => s.id),
          })
        : e;
    }
    return fromApi(saved.res, (body) => ({
      data: { updatedAt: body.updatedAt, style, sections: count },
      ...draftSaved(
        invitationId,
        saved.previous,
        `${STYLE_NAMES[style]}${wanted ? ` ב־${count} אזורים` : ' בכל ההזמנה'}`,
      ),
    }));
  },
});

export const designTools: ToolDef[] = [getColors, setSectionColorsTool, setInvitationColors, setMotion];
