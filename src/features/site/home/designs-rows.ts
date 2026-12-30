/**
 * The home page's designs are shown three rows at a time: how many cards that is depends on the grid's
 * columns, which the stylesheet decides (2 on a phone, 3 from `sm`, 4 from `lg` — the same steps as the
 * grid's classes in HomePage). So the hiding is CSS too: right in the server's HTML, before any script,
 * and still whole rows when the window changes its size.
 */
export const ROWS_PER_STEP = 3;

const GRIDS = [
  { columns: 2, media: '(max-width:39.98rem)' },
  { columns: 3, media: '(min-width:40rem) and (max-width:63.98rem)' },
  { columns: 4, media: '(min-width:64rem)' },
] as const;

/** The most cards the first step shows: these are in the page's HTML (designs.ts INITIAL_DESIGNS). */
export const FIRST_STEP_MAX = ROWS_PER_STEP * Math.max(...GRIDS.map((g) => g.columns));

/** The rules that show `steps` steps of `total` cards, and take the button away once all are shown. */
export function rowsCss(steps: number, total: number): string {
  return GRIDS.map(({ columns, media }) => {
    const shown = steps * ROWS_PER_STEP * columns;
    const rule =
      shown < total
        ? `#designs-grid>li:nth-child(n+${shown + 1}){display:none}`
        : '#designs-more{display:none}';
    return `@media ${media}{${rule}}`;
  }).join('');
}
