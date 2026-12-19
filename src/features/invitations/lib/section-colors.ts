/**
 * A section's own colours (v2 `themeOverrides.palette`): the ready bands offered for it — dark, soft and
 * accent, each made from the invitation's colours and repaired to readable (WCAG AA) — and the change to
 * store for a target palette. Pure: the editor's colours card and the agent chat (features/agent-exec)
 * share it, so a section the host colours in the chat looks as it would from the editor.
 */
import type { Palette } from '../contracts/types';
import { mixHex, relativeLuminance } from './contrast';
import { repairPalette } from './photo-palette';

export const SECTION_PALETTE_KEYS: readonly (keyof Palette)[] = [
  'bg',
  'surface',
  'ink',
  'inkMuted',
  'accent',
  'accentInk',
  'line',
  'heroText',
];
export const EDIT_ALL: ReadonlySet<keyof Palette> = new Set(SECTION_PALETTE_KEYS);

export const SECTION_BANDS = ['dark', 'soft', 'accent'] as const;
export type SectionBand = (typeof SECTION_BANDS)[number];

/** The ready bands, from the invitation's own colors, each readable (repaired to AA). */
export function bandsOf(p: Palette): Record<SectionBand, Palette> {
  const darkBg =
    relativeLuminance(p.bg) < 0.2
      ? mixHex(p.bg, '#000000', 0.45)
      : relativeLuminance(p.ink) < 0.03
        ? p.ink
        : mixHex(p.ink, '#000000', 0.35);
  const lightInk = relativeLuminance(p.bg) > 0.6 ? p.bg : '#FAF7F2';
  const dark = repairPalette(
    {
      ...p,
      bg: darkBg,
      surface: mixHex(darkBg, lightInk, 0.08),
      ink: lightInk,
      inkMuted: mixHex(lightInk, darkBg, 0.28),
      accent: relativeLuminance(p.accent) < 0.25 ? mixHex(p.accent, '#FFFFFF', 0.45) : p.accent,
      accentInk: darkBg,
      line: mixHex(lightInk, darkBg, 0.72),
    },
    EDIT_ALL,
  );
  const softBg = relativeLuminance(p.bg) < 0.2 ? mixHex(p.bg, p.accent, 0.14) : mixHex(p.bg, p.accent, 0.09);
  const soft = repairPalette({ ...p, bg: softBg, surface: mixHex(softBg, p.bg, 0.5) }, EDIT_ALL);
  const accent = repairPalette(
    {
      ...p,
      bg: p.accent,
      surface: mixHex(p.accent, p.accentInk, 0.1),
      ink: p.accentInk,
      inkMuted: mixHex(p.accentInk, p.accent, 0.22),
      accent: p.accentInk,
      accentInk: p.accent,
      line: mixHex(p.accentInk, p.accent, 0.6),
    },
    EDIT_ALL,
  );
  return { dark, soft, accent };
}

export const sameHex = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * A section palette as the change to store: the colors that differ from the invitation's, and null
 * for the others (a color the section had of its own and no longer needs goes).
 */
export function paletteDiff(base: Palette, target: Palette): Partial<Record<keyof Palette, string | null>> {
  return Object.fromEntries(
    SECTION_PALETTE_KEYS.map((k) => [k, sameHex(base[k], target[k]) ? null : target[k]]),
  );
}

/**
 * The section's palette with the colours the host asked for kept exactly and the rest made readable on
 * them: a background they chose stays, and its text, muted text, lines and buttons follow (AA).
 */
export function readableWith(effective: Palette, wanted: Partial<Palette>): Palette {
  const fixed = new Set(Object.keys(wanted) as (keyof Palette)[]);
  const free = new Set(SECTION_PALETTE_KEYS.filter((k) => !fixed.has(k)));
  const next = { ...effective, ...wanted };
  // a new background: the cards follow it unless asked for too
  if (wanted.bg && !wanted.surface) next.surface = mixHex(wanted.bg, next.ink, 0.04);
  return repairPalette(next, free);
}
