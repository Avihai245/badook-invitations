import type { TemplateManifest } from '@/features/invitations/contracts/types';
import { requireTemplate, TEMPLATES } from '@/features/invitations/templates/registry';

/**
 * How many designs the home page's HTML carries: the first three rows on the widest grid (designs-rows.ts
 * FIRST_STEP_MAX — a number here, as this file is part of the pre-rendered cards' version). The rest come
 * as one pre-rendered fragment (DesignsMore).
 */
export const INITIAL_DESIGNS = 12;

/** The first row on the widest grid: the gallery's own first designs, as they come (designs-rows.ts LEAD). */
const LEAD = 4;

/**
 * The second and third rows: special designs — premium ones whose poster is a drawing of its own, for
 * different events. The first four are what a phone shows of them before "more", so they go first.
 */
export const SPECIAL_DESIGNS: readonly string[] = [
  'midnight-bloom',
  'neon-night',
  'marrakech',
  'unicorn-dream',
  'deco-gatsby',
  'klaf',
  'ballet-rose',
  'vineyard-harvest',
];

/**
 * The public designs in the home page's order: the first row, the special ones, and the others in the
 * gallery's order (an unlisted one — manifest `listed: false` — isn't offered on the home page).
 */
export function listedDesigns(): TemplateManifest[] {
  const special = SPECIAL_DESIGNS.map((id) => requireTemplate(id).manifest);
  const others = [...TEMPLATES.values()]
    .map(({ manifest }) => manifest)
    .filter((m) => m.listed && !special.includes(m));
  return [...others.slice(0, LEAD), ...special, ...others.slice(LEAD)];
}
