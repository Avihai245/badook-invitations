import { describe, expect, it } from 'vitest';
import { INITIAL_DESIGNS } from '@/features/site/home/designs';
import { FIRST_STEP_MAX, rowsCss } from '@/features/site/home/designs-rows';

describe('the home page’s designs, three rows at a time', () => {
  it('has the whole first step in the page, on the widest grid', () => {
    expect(INITIAL_DESIGNS).toBe(FIRST_STEP_MAX);
  });

  it('hides what comes after the open rows, by the grid’s columns', () => {
    const hiddenFrom = (steps: number) =>
      [...rowsCss(steps, 62).matchAll(/nth-child\(n\+(\d+)\)/g)].map((m) => Number(m[1]));
    expect(hiddenFrom(1)).toEqual([7, 10, 13]);
    expect(hiddenFrom(2)).toEqual([13, 19, 25]);
  });

  it('takes the button away once every design shows', () => {
    // 6 steps: 36 of 62 on a phone, 54 on a tablet, 72 on a desktop
    expect(rowsCss(6, 62).match(/#designs-more\{display:none\}/g)).toHaveLength(1);
    expect(rowsCss(11, 62)).not.toContain('nth-child');
  });
});
