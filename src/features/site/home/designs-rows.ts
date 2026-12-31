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

/** The first row's cards on the widest grid; the special designs (designs.ts) come right after them. */
export const LEAD = Math.max(...GRIDS.map((g) => g.columns));

const card = (nth: string) => `#designs-grid>li:nth-child(${nth})`;

/**
 * A narrower grid's first row takes fewer of the first cards: the ones it has no room for go after the
 * special designs, so those start on the second row at every width (and stay put as more rows open).
 */
function leftoverCss(columns: number): string {
  const over = LEAD - columns;
  if (over === 0) return '';
  return `${card(`n+${columns + 1}`)}:nth-child(-n+${LEAD}){order:1}${card(`n+${FIRST_STEP_MAX + 1}`)}{order:2}`;
}

/** The rules that show `steps` steps of `total` cards, and take the button away once all are shown. */
export function rowsCss(steps: number, total: number): string {
  return GRIDS.map(({ columns, media }) => {
    const shown = steps * ROWS_PER_STEP * columns;
    let rule = '#designs-more{display:none}';
    if (shown < FIRST_STEP_MAX) {
      // the first row's leftovers wait after the special designs, so as many more of those show
      const over = LEAD - columns;
      rule = `${card(`n+${columns + 1}`)}:nth-child(-n+${LEAD}),${card(`n+${shown + over + 1}`)}{display:none}`;
    } else if (shown < total) rule = `${card(`n+${shown + 1}`)}{display:none}`;
    return `@media ${media}{${leftoverCss(columns)}${rule}}`;
  }).join('');
}
