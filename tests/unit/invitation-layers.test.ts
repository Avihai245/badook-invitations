import { readFileSync } from 'node:fs';
import postcss, { type Rule } from 'postcss';
import { describe, expect, it } from 'vitest';

/**
 * The invitation's layers (src/features/invitations/ui/invitation.css): an open "Add to calendar" menu
 * must paint over, and take the clicks from, whatever follows it — the next block, the "edit my reply"
 * link under the thank-you, the next section. Each section is a stacking context of its own, so the
 * menu's own z-index can't do it alone.
 */
const root = postcss.parse(readFileSync('src/features/invitations/ui/invitation.css', 'utf8'));

/** Every declaration of `prop` in rules whose selector list includes exactly `selector`. */
function decls(selector: string, prop: string): string[] {
  const out: string[] = [];
  root.walkRules((rule: Rule) => {
    if (!rule.selectors.includes(selector)) return;
    rule.walkDecls(prop, (d) => {
      out.push(d.value);
    });
  });
  return out;
}

describe('an open calendar menu is on top', () => {
  it('its section and its cinematic band rise above the other sections (z-index 2)', () => {
    const base = Number(decls('.sec', 'z-index')[0]);
    expect(base).toBe(2);
    expect(Number(decls('.sec:has(.dd.open)', 'z-index')[0])).toBeGreaterThan(base);
    expect(Number(decls('.cine:has(.dd.open)', 'z-index')[0])).toBeGreaterThan(base);
  });

  it('its row rises above the blocks after it (a row playing an entrance is a layer of its own)', () => {
    expect(decls('.actions:has(> .dd.open)', 'position')).toEqual(['relative']);
    expect(Number(decls('.actions:has(> .dd.open)', 'z-index')[0])).toBeGreaterThan(0);
  });

  it('a band over media, clipped to its picture, lets the menu out', () => {
    expect(decls('.cine[data-on-media]', 'overflow')).toContain('clip');
    expect(decls('.cine[data-on-media]:has(.dd.open)', 'overflow')).toEqual(['visible']);
  });

  it('the thank-you’s entrance leaves no transform behind (no forwards fill on its blocks)', () => {
    const fills = [
      ...decls('.success[data-fresh] h3', 'animation'),
      ...decls('.success[data-fresh] > :nth-child(n + 3)', 'animation'),
    ];
    expect(fills.length).toBe(2);
    for (const value of fills) {
      expect(value).toMatch(/\bbackwards\b/);
      expect(value).not.toMatch(/\b(both|forwards)\b/);
    }
  });
});

describe('on a touch screen', () => {
  it('the menu can open upward (CalendarMenu measures; no room below a button low on the screen)', () => {
    expect(decls('.dd.up .dd-menu', 'top')).toEqual(['auto']);
    expect(decls('.dd.up .dd-menu', 'bottom')).toEqual(['calc(100% + 6px)']);
  });

  it('an outline button’s hover tint is for a mouse only (it would stick to the last button tapped)', () => {
    const media: string[] = [];
    root.walkRules((rule: Rule) => {
      if (!rule.selectors.includes('.btn-outline:hover')) return;
      if (!rule.nodes.some((n) => n.type === 'decl' && n.prop === 'background')) return;
      const parent = rule.parent;
      media.push(parent?.type === 'atrule' ? (parent as { params: string }).params : '');
    });
    expect(media).toEqual(['(hover: hover)']);
  });
});

// A required yes/no question's "*" sits in a <span class="req"> inside the chip's span (RsvpForm): the
// chip's pill — border, round corners, padding, the ticked colour — is the label's own span, not every
// span in it, or the star became a second, unticked pill inside the chip (council r27-n0).
describe('a chip of the RSVP form', () => {
  it('draws its pill on the label’s own span only', () => {
    const descendant: string[] = [];
    root.walkRules((rule: Rule) => {
      for (const s of rule.selectors) if (/\.chip(:[\w-]+)?\s+span\b/.test(s)) descendant.push(s);
    });
    expect(descendant).toEqual([]);
    expect(decls('.chip > span', 'border-radius')).toEqual(['999px']);
    expect(decls('.chip > span', 'padding')).toEqual(['4px 12px']);
  });
});
