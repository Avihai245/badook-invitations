import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DemoCta } from '../../src/features/invitations/renderer/DemoCta';
import { requireTemplate } from '../../src/features/invitations/templates/registry';
import { seedInvitations } from '../../src/features/invitations/templates/seed-data';
import { isSeedInvitation } from '../../src/features/invitations/templates/seed-id';
import { HERO_DESIGNS, demoSlug } from '../../src/features/site/home/HeroDesigns';

describe('“create one like this” on the site’s demos', () => {
  it('a free design leads to itself after signing up; a premium one to the start, without promising it', () => {
    const free = renderToStaticMarkup(<DemoCta template={requireTemplate('kalanit').manifest} />);
    expect(free).toContain('/signup?next=%2Fapp%2Finvitations%2Fnew%3Ftemplate%3Dkalanit');
    expect(free).toContain('יוצרים הזמנה כזאת בחינם');
    const premium = renderToStaticMarkup(<DemoCta template={requireTemplate('midnight-bloom').manifest} />);
    expect(premium).toContain('href="/signup"');
    expect(premium).not.toContain('כזאת');
  });

  it('is for the site’s own demos only, whatever address a host chose', () => {
    const demo = seedInvitations().find((i) => i.slug === 'demo-kalanit')!;
    expect(isSeedInvitation(demo)).toBe(true);
    expect(isSeedInvitation({ id: crypto.randomUUID(), slug: 'demo-kalanit-2' })).toBe(false);
  });

  it('the home page’s first designs are free, public, and have a demo for their event', () => {
    const slugs = new Set(seedInvitations().map((i) => i.slug));
    for (const { id, type } of HERO_DESIGNS) {
      const { manifest } = requireTemplate(id);
      expect(manifest.tier, id).not.toBe('premium');
      expect(manifest.listed, id).toBe(true);
      expect(slugs.has(demoSlug(id, type)), `${id} ${type}`).toBe(true);
    }
  });
});
