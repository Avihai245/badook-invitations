// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import { isPremiumTemplate } from '@/features/invitations/templates/tier';
import { INITIAL_DESIGNS, listedDesigns, SPECIAL_DESIGNS } from '@/features/site/home/designs';
import { FIRST_STEP_MAX, LEAD, rowsCss } from '@/features/site/home/designs-rows';

/** The cards (0-based) a grid of `columns` shows, in the order it shows them. */
function shown(columns: 2 | 3 | 4, steps: number, total: number): number[] {
  document.body.innerHTML = `<ul id="designs-grid">${'<li></li>'.repeat(total)}</ul>`;
  const css = rowsCss(steps, total).split('@media ').slice(1)[columns - 2]!;
  const rules = [...css.slice(css.indexOf('{') + 1, -1).matchAll(/([^{}]+)\{(\w+):(\w+)\}/g)];
  const value = (li: Element, prop: string) =>
    rules.filter(([, selector, p]) => p === prop && li.matches(selector!)).at(-1)?.[3];
  return [...document.querySelectorAll('li')]
    .map((li, i) => ({ i, order: Number(value(li, 'order') ?? 0), hidden: value(li, 'display') === 'none' }))
    .filter((c) => !c.hidden)
    .sort((a, b) => a.order - b.order)
    .map((c) => c.i);
}

describe('the home page’s designs, three rows at a time', () => {
  it('has the whole first step in the page, on the widest grid', () => {
    expect(INITIAL_DESIGNS).toBe(FIRST_STEP_MAX);
    expect(SPECIAL_DESIGNS).toHaveLength(FIRST_STEP_MAX - LEAD);
  });

  it('keeps the first row, then the special (premium) designs; every public design once', () => {
    const designs = listedDesigns();
    const pack = [...TEMPLATES.values()].map((t) => t.manifest).filter((m) => m.listed);
    expect(designs.slice(0, LEAD)).toEqual(pack.slice(0, LEAD));
    const special = designs.slice(LEAD, FIRST_STEP_MAX);
    expect(special.map((m) => m.id)).toEqual(SPECIAL_DESIGNS);
    expect(special.every((m) => m.listed && isPremiumTemplate(m))).toBe(true);
    expect(designs).toHaveLength(pack.length);
    expect(new Set(designs)).toEqual(new Set(pack));
  });

  it('starts the special designs on the second row at every width', () => {
    expect(shown(4, 1, 62)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(shown(3, 1, 62)).toEqual([0, 1, 2, 4, 5, 6, 7, 8, 9]);
    expect(shown(2, 1, 62)).toEqual([0, 1, 4, 5, 6, 7]);
  });

  it('opens three more rows after the ones on screen, which stay where they are', () => {
    expect(shown(2, 2, 62)).toEqual([0, 1, 4, 5, 6, 7, 8, 9, 10, 11, 2, 3]);
    for (const columns of [2, 3, 4] as const)
      for (let steps = 1; steps < 12; steps++) {
        const now = shown(columns, steps, 62);
        expect(now).toHaveLength(Math.min(62, steps * 3 * columns));
        expect(shown(columns, steps + 1, 62).slice(0, now.length)).toEqual(now);
      }
  });

  it('takes the button away once every design shows', () => {
    // 6 steps: 36 of 62 on a phone, 54 on a tablet, 72 on a desktop
    expect(rowsCss(6, 62).match(/#designs-more\{display:none\}/g)).toHaveLength(1);
    expect(rowsCss(11, 62)).not.toContain('li:nth-child(n+63)');
  });
});
