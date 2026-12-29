import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// The scroll scene (renderer/scene): the invitation as one film. The design made as one ("celestial":
// a wax-sealed gatefold, then a gate among the clouds → up above them → down to the venue) and any
// design turned into one in the editor. On a phone the page scrolls; on a computer the invitation is a
// phone frame that scrolls itself. With reduced motion only the pictures' cross-fade remains.

const demo = (template: string, query = '') =>
  `/dev/invitations/render/${template}/he/demo${query ? `?${query}` : ''}`;

async function open(page: Page, url: string) {
  const res = await page.goto(url);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
  return res;
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 600;

/** Scrolls what scrolls the scene — the page on a phone, the frame on a computer — to `y`. */
const scrollTo = (page: Page, y: number) =>
  page.evaluate(async (y) => {
    const frame = document.querySelector<HTMLElement>('.sc-scroll')!;
    const o = getComputedStyle(frame).overflowY;
    const el = o !== 'visible' && o !== 'clip' ? frame : document.scrollingElement!;
    (el as HTMLElement).style.scrollBehavior = 'auto';
    el.scrollTo(0, y);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, y);

/** A section's top in the scene's own coordinates, and the screen's (or the frame's) height. */
const geometry = (page: Page, type: string) =>
  page.evaluate((type) => {
    const track = document.querySelector('.sc-track')!.getBoundingClientRect().top;
    const sec = document.querySelector(`.sc-sec[data-type="${type}"]`)!.getBoundingClientRect().top;
    const frame = document.querySelector<HTMLElement>('.sc-scroll')!;
    const o = getComputedStyle(frame).overflowY;
    const height = o !== 'visible' && o !== 'clip' ? frame.clientHeight : window.innerHeight;
    return { top: sec - track, height };
  }, type);

const layerOpacity = (page: Page, i: number) =>
  page.locator(`.sc-layer[data-i="${i}"]`).evaluate((el) => Number(getComputedStyle(el).opacity));

test('the gate: embossed paper sealed with wax — the seal breaks, the halves open, the film begins', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page, demo('celestial'));
  const cover = page.locator('.cover.co[data-opening="gatefold"]');
  await expect(cover).toBeVisible();
  await expect(cover.locator('.co-seal')).toBeVisible();
  await expect(cover.locator('.co-leaf')).toHaveCount(2);
  // everything under the cover waits for it
  await expect(page.locator('.sc-frame')).toHaveJSProperty('inert', true);
  const tap = page.getByRole('button', { name: 'הקישו לפתיחה' });
  await tap.click();
  await expect(cover).toHaveClass(/opening/);
  // ~1.2 s: the seal, the halves, then the invitation
  await expect(page.locator('html')).toHaveAttribute('data-opened', '1', { timeout: 2_500 });
  await expect(cover).toBeHidden({ timeout: 3_000 });
  await expect(page.locator('.sc-frame')).toHaveJSProperty('inert', false);
  await expect(page.locator('.hero h1.names')).toContainText('נועה');
  expect(errors).toEqual([]);
});

test('the backdrop stays pinned and cross-fades from picture to picture as the sections pass', async ({
  page,
}) => {
  const errors = collectErrors(page);
  await open(page, demo('celestial', 'open=1'));
  await expect(page.locator('.sc-layer')).toHaveCount(8);
  // the first picture only is loaded with the page, preloaded; the others wait
  await expect(page.locator('.sc-layer[data-i="0"] img')).toHaveJSProperty('complete', true, {
    timeout: 15_000,
  });
  await expect(page.locator('link[rel="preload"][as="image"]')).toHaveCount(1);
  expect(await page.locator('.sc-layer[data-i="7"] img').getAttribute('src')).toBeNull();
  expect(await layerOpacity(page, 1)).toBe(0);
  // the browser plays it from the scroll itself (scroll-driven animations): the driver only measured
  await expect(page.locator('.sc-frame')).toHaveAttribute('data-scene-css', '');
  const names = page.locator('.hero .hero-inner');
  expect(await names.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(1);

  // the intro's top crossing the middle of the screen: its picture comes in over the gate…
  const intro = await geometry(page, 'custom');
  await scrollTo(page, intro.top - intro.height * 0.5);
  await expect.poll(() => layerOpacity(page, 1)).toBeGreaterThan(0.2);
  expect(await layerOpacity(page, 1)).toBeLessThan(0.8);
  // …while the names lift away
  expect(await names.evaluate((el) => Number(getComputedStyle(el).opacity))).toBeLessThan(0.9);
  await scrollTo(page, intro.top - intro.height * 0.3);
  await expect.poll(() => layerOpacity(page, 1)).toBe(1);
  // …the backdrop is still where it was: pinned, the texts scroll over it
  const pinned = await page.evaluate(() => {
    const back = document.querySelector('.sc-back')!.getBoundingClientRect();
    const frame = document.querySelector('.sc-frame')!.getBoundingClientRect();
    return Math.round(back.top - Math.max(0, frame.top));
  });
  expect(Math.abs(pinned)).toBeLessThanOrEqual(1);

  // down to the garden: the pictures on the way have loaded, and each one zooms in slowly
  const rsvp = await geometry(page, 'rsvp');
  await scrollTo(page, rsvp.top - rsvp.height * 0.2);
  await expect.poll(() => layerOpacity(page, 6)).toBe(1);
  await expect(page.locator('.sc-layer[data-i="6"] img')).toHaveJSProperty('complete', true, {
    timeout: 15_000,
  });
  const scale = await page
    .locator('.sc-layer[data-i="6"] .sc-pic')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  expect(scale).toBeGreaterThan(1);
  expect(scale).toBeLessThanOrEqual(1.21);
  // pictures fully covered by the one above them are out of the way
  await expect(page.locator('.sc-layer[data-i="1"]')).toHaveCSS('visibility', 'hidden');
  // the particles drift over it all (one canvas)
  await expect(page.locator('canvas.sc-dust')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('where the browser can’t play the scroll itself, the driver plays the same film', async ({ page }) => {
  // (no scroll-driven animations: Firefox, older Safari)
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
    CSS.supports = ((...args: string[]) =>
      args.join(':').includes('animation-timeline') ? false : supports(...args)) as typeof CSS.supports;
  });
  const errors = collectErrors(page);
  await open(page, demo('celestial', 'open=1'));
  await expect(page.locator('.sc-frame')).toHaveAttribute('data-scene-ready', '');
  await expect(page.locator('.sc-frame')).not.toHaveAttribute('data-scene-css', '');
  const intro = await geometry(page, 'custom');
  await scrollTo(page, intro.top - intro.height * 0.5);
  await expect.poll(() => layerOpacity(page, 1)).toBeGreaterThan(0.2);
  expect(await layerOpacity(page, 1)).toBeLessThan(0.8);
  // written by the driver, frame by frame
  expect(await page.locator('.sc-layer[data-i="1"]').evaluate((el) => el.style.opacity)).not.toBe('');
  const rsvp = await geometry(page, 'rsvp');
  await scrollTo(page, rsvp.top - rsvp.height * 0.2);
  await expect.poll(() => layerOpacity(page, 6)).toBe(1);
  const scale = await page
    .locator('.sc-layer[data-i="6"] .sc-pic')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  expect(scale).toBeGreaterThan(1);
  expect(scale).toBeLessThanOrEqual(1.21);
  await expect(page.locator('.sc-layer[data-i="1"]')).toHaveCSS('visibility', 'hidden');
  expect(errors).toEqual([]);
});

test('each text rises in once, the countdown pins itself in glass, "RSVP" follows after the first screen', async ({
  page,
}) => {
  await open(page, demo('celestial', 'open=1&now=2027-01-01T10:00:00Z'));
  const cta = page.locator('a.sc-cta');
  await expect(cta).toBeAttached();
  await expect(cta).not.toHaveAttribute('data-shown', '');

  // the parents' title, far below: not in yet
  const title = page.locator('.sc-sec[data-type="parents"] .sec-title');
  await expect(title).not.toHaveClass(/\bin\b/);
  const parents = await geometry(page, 'parents');
  await scrollTo(page, parents.top - parents.height * 0.3);
  await expect(title).toHaveClass(/\bin\b/);
  await expect.poll(() => title.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  // past the first screen: "RSVP" is there
  await expect(cta).toHaveAttribute('data-shown', '');
  // back up: the title stays in
  await scrollTo(page, 0);
  await expect(title).toHaveClass(/\bin\b/);

  // the date: its countdown stays at the top of the screen, in frosted glass, while the date scrolls
  const when = await geometry(page, 'when');
  const cd = page.locator('.sc-sec[data-type="when"] .cd');
  await expect(cd).toHaveCSS('position', 'sticky');
  expect(await cd.evaluate((el) => getComputedStyle(el).backdropFilter)).toContain('blur');
  const pinnedAt = () =>
    cd.evaluate((el) => {
      const frame = document.querySelector('.sc-frame')!.getBoundingClientRect();
      return Math.round(el.getBoundingClientRect().top - Math.max(0, frame.top));
    });
  await scrollTo(page, when.top + when.height * 0.3);
  const first = await pinnedAt();
  await scrollTo(page, when.top + when.height * 0.5);
  // the same place on the screen while the page moves: near the top, under the language button
  expect(await pinnedAt()).toBe(first);
  expect(first).toBeGreaterThanOrEqual(8);
  expect(first).toBeLessThanOrEqual(80);

  // "RSVP" takes the guest to the form, and steps aside there
  await cta.click();
  await expect
    .poll(() => page.locator('#rsvp').evaluate((el) => Math.round(el.getBoundingClientRect().top)), {
      timeout: 8_000,
    })
    .toBeLessThan(200);
  await expect(cta).not.toHaveAttribute('data-shown', '');
});

test('with reduced motion: every text at once, no particles, no zoom — the pictures only cross-fade', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const errors = collectErrors(page);
  await open(page, demo('celestial'));
  await page.getByRole('button', { name: 'הקישו לפתיחה' }).click();
  await expect(page.locator('.cover')).toBeHidden({ timeout: 2_000 });
  // a text far down the page is already there
  const title = page.locator('.sc-sec[data-type="timeline"] .sec-title');
  expect(await title.evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  await expect(page.locator('canvas.sc-dust')).toHaveCount(0);
  const venue = await geometry(page, 'timeline');
  await scrollTo(page, venue.top);
  await expect.poll(() => layerOpacity(page, 5)).toBe(1);
  expect(
    await page.locator('.sc-layer[data-i="5"] .sc-pic').evaluate((el) => getComputedStyle(el).transform),
  ).toBe('none');
  expect(errors).toEqual([]);
});

test('any design becomes a film: its own art behind the whole invitation', async ({ page }) => {
  const errors = collectErrors(page);
  await open(page, demo('sahar-bordeaux', 'open=1&scene=1'));
  await expect(page.locator('.inv[data-film]')).toBeAttached();
  await expect(page.locator('.sc-layer')).toHaveCount(1);
  await expect(page.locator('.sc-layer .sc-art')).toBeAttached();
  // the hero's own picture is the backdrop's now, not the hero's
  await expect(page.locator('.hero .hero-media')).toHaveCount(0);
  // …and as a page it is as it was
  await open(page, demo('sahar-bordeaux', 'open=1'));
  await expect(page.locator('.inv[data-film]')).toHaveCount(0);
  await expect(page.locator('.hero .hero-media')).toHaveCount(1);
  expect(errors).toEqual([]);
});

/** The scene's whole scroll: the page's on a phone, the frame's on a computer. */
const scrollMax = (page: Page) =>
  page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.sc-scroll')!;
    const o = getComputedStyle(frame).overflowY;
    const el = o !== 'visible' && o !== 'clip' ? frame : document.scrollingElement!;
    return el.scrollHeight - el.clientHeight;
  });

/** The prop's mover (its centre) and its target (its box), in shares of the backdrop's box. */
const propGeometry = (page: Page) =>
  page.evaluate(() => {
    const back = document.querySelector('.sc-back')!.getBoundingClientRect();
    const rel = (r: DOMRect) => ({
      x: (r.left + r.width / 2 - back.left) / back.width,
      y: (r.top + r.height / 2 - back.top) / back.height,
      left: (r.left - back.left) / back.width,
      right: (r.right - back.left) / back.width,
      top: (r.top - back.top) / back.height,
      bottom: (r.bottom - back.top) / back.height,
    });
    const target = document.querySelector('.sc-target')!;
    return {
      mover: rel(document.querySelector('.sc-mover')!.getBoundingClientRect()),
      target: rel(target.getBoundingClientRect()),
      shown: Number(getComputedStyle(target).opacity),
    };
  });

test.describe('a prop that travels the whole film', () => {
  test('the basketball: one long shot — at the very end it drops through the hoop, and plays again', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page, demo('buzzer-beater', 'open=1'));
    const prop = page.locator('.sc-prop[data-prop="basketball"]');
    await expect(prop).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('.sc-frame')).toHaveAttribute('data-scene-css', '');
    // the shot starts low on the left; the hoop isn't there yet
    let g = await propGeometry(page);
    expect(g.mover.x).toBeLessThan(0.3);
    expect(g.mover.y).toBeGreaterThan(0.7);
    expect(g.shown).toBeLessThan(0.05);
    // halfway: high in the air
    const max = await scrollMax(page);
    await scrollTo(page, max / 2);
    await expect.poll(async () => (await propGeometry(page)).mover.y).toBeLessThan(0.4);
    // the end: the hoop in the upper right, the ball in it — it scores
    await scrollTo(page, max);
    await expect.poll(async () => (await propGeometry(page)).shown).toBe(1);
    g = await propGeometry(page);
    expect(g.target.left).toBeGreaterThan(0.45);
    expect(g.target.bottom).toBeLessThan(0.55);
    expect(g.mover.x).toBeGreaterThan(g.target.left);
    expect(g.mover.x).toBeLessThan(g.target.right);
    expect(g.mover.y).toBeGreaterThan(g.target.top);
    expect(g.mover.y).toBeLessThan(g.target.bottom);
    await expect(prop).toHaveAttribute('data-scored', '');
    // back up the page it resets, to score again
    await scrollTo(page, max / 3);
    await expect(prop).not.toHaveAttribute('data-scored', '');
    expect(errors).toEqual([]);
  });

  test('where the browser can’t play the scroll, the driver flies the football into the net', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
      CSS.supports = ((...args: string[]) =>
        args.join(':').includes('animation-timeline') ? false : supports(...args)) as typeof CSS.supports;
    });
    const errors = collectErrors(page);
    await open(page, demo('golden-goal', 'open=1'));
    await expect(page.locator('.sc-frame')).toHaveAttribute('data-scene-ready', '');
    const prop = page.locator('.sc-prop[data-prop="football"]');
    const max = await scrollMax(page);
    await scrollTo(page, max);
    await expect.poll(async () => (await propGeometry(page)).shown).toBe(1);
    const g = await propGeometry(page);
    // in the top right corner of the goal, which stands in the upper middle
    expect(g.mover.x).toBeGreaterThan((g.target.left + g.target.right) / 2);
    expect(g.mover.x).toBeLessThan(g.target.right);
    expect(g.mover.y).toBeGreaterThan(g.target.top);
    expect(g.mover.y).toBeLessThan((g.target.top + g.target.bottom) / 2);
    // written by the driver
    expect(await page.locator('.sc-mover').evaluate((el) => el.style.translate)).not.toBe('');
    await expect(prop).toHaveAttribute('data-scored', '');
    expect(errors).toEqual([]);
  });

  test('with reduced motion the rocket rests on the moon from the start', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = collectErrors(page);
    await open(page, demo('moonshot', 'open=1'));
    const g = await propGeometry(page);
    expect(g.shown).toBe(1);
    expect(g.mover.x).toBeGreaterThan(g.target.left);
    expect(g.mover.x).toBeLessThan(g.target.right);
    expect(g.mover.y).toBeLessThan(0.45);
    expect(errors).toEqual([]);
  });
});

test.describe('the car', () => {
  test('keeps to the road under the first screen, and on the last one drives through the party’s gate', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page, demo('night-mission', 'open=1'));
    const prop = page.locator('.sc-prop[data-prop="car"]');
    await expect(page.locator('.sc-frame')).toHaveAttribute('data-scene-css', '');
    // the start: low in the middle of the road, no gate yet
    let g = await propGeometry(page);
    expect(g.shown).toBe(0);
    expect(g.mover.x).toBeCloseTo(0.5, 1);
    expect(g.mover.y).toBeGreaterThan(0.7);
    // the end: between the gate's posts, over the last picture (still there on the finale's stage)
    await scrollTo(page, await scrollMax(page));
    await expect.poll(async () => (await propGeometry(page)).shown).toBe(1);
    g = await propGeometry(page);
    expect(g.mover.x).toBeGreaterThan(g.target.left);
    expect(g.mover.x).toBeLessThan(g.target.right);
    expect(g.mover.y).toBeGreaterThan(g.target.top);
    expect(g.mover.y).toBeLessThan(g.target.bottom);
    await expect(page.locator('.sc-layer').last()).toBeVisible();
    await expect(prop).toHaveAttribute('data-scored', '');
    expect(errors).toEqual([]);
  });
});

/** The tefillin's parts: where each is (shares of the backdrop's box) and how far it shows. */
const tefillin = (page: Page) =>
  page.evaluate(() => {
    const back = document.querySelector('.sc-back')!;
    const b = back.getBoundingClientRect();
    const at = (sel: string) => {
      const el = document.querySelector(sel)!;
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        x: (r.left + r.width / 2 - b.left) / b.width,
        y: (r.top + r.height / 2 - b.top) / b.height,
        top: (r.top - b.top) / b.height,
        bottom: (r.bottom - b.top) / b.height,
        left: (r.left - b.left) / b.width,
        right: (r.right - b.left) / b.width,
        shown: style.visibility === 'hidden' ? 0 : Number(style.opacity),
      };
    };
    return {
      screen: back.clientHeight,
      mover: at('.sc-mover'),
      boy: at('.sc-target-back'),
      bag: at('.sc-origin'),
      strap: at('.sc-trail-in').shown * at('.sc-trail').shown,
      straps: Number(
        getComputedStyle(document.querySelector('.sc-strap')!).strokeDashoffset.replace('px', ''),
      ),
      cta: document.querySelector('.sc-cta')?.hasAttribute('data-shown') ?? false,
    };
  });

test.describe('the head tefillin', () => {
  test('out of their velvet bag at the start; on the last screen they come down onto the boy’s head', async ({
    page,
  }) => {
    const errors = collectErrors(page);
    await open(page, demo('first-tefillin', 'open=1'));
    const prop = page.locator('.sc-prop[data-prop="tefillin"]');
    await expect(prop).toHaveAttribute('data-rest', 'end');
    await expect(page.locator('.sc-frame')).toHaveAttribute('data-scene-css', '');
    // the start: the box in its bag at the lower left, its strap still inside, no boy yet
    let g = await tefillin(page);
    expect(g.bag.shown).toBe(1);
    expect(g.bag.right).toBeLessThan(0.5);
    expect(g.bag.bottom).toBeGreaterThan(0.85);
    expect(g.mover.x).toBeGreaterThan(g.bag.left);
    expect(g.mover.x).toBeLessThan(g.bag.right);
    expect(g.strap).toBe(0);
    expect(g.boy.shown).toBe(0);
    // half a screen on: out of the bag, the strap hanging from it, the bag gone
    await scrollTo(page, 0.5 * g.screen);
    await expect.poll(async () => (await tefillin(page)).bag.shown).toBe(0);
    g = await tefillin(page);
    expect(g.strap).toBe(1);
    expect(g.mover.y).toBeLessThan(0.8);
    // the film's own last screen, after the last text: nothing over it, and no RSVP button
    const stage = page.locator('.sc-track > .sc-stage');
    await expect(stage).toHaveCount(1);
    expect(await stage.evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(g.screen, 0);
    const max = await scrollMax(page);
    await scrollTo(page, max - 0.5 * g.screen);
    await expect.poll(async () => (await tefillin(page)).cta).toBe(false);
    // the end: the boy in the light, the box on his head — its base on his hairline — and the straps on
    await scrollTo(page, max);
    await expect.poll(async () => (await tefillin(page)).boy.shown).toBe(1);
    g = await tefillin(page);
    expect(g.strap).toBe(0);
    expect(g.boy.bottom).toBeCloseTo(1, 1);
    const hairline = g.boy.top + (144 / 600) * (g.boy.bottom - g.boy.top);
    const face = g.boy.left + (226 / 400) * (g.boy.right - g.boy.left);
    // (the art's centre: 8 of its 100 left of the base's front edge, 2 below it)
    expect(Math.abs(g.mover.x - face)).toBeLessThan(0.03);
    expect(Math.abs(g.mover.y - hairline)).toBeLessThan(0.01);
    await expect(prop).toHaveAttribute('data-scored', '');
    await expect.poll(async () => (await tefillin(page)).straps).toBeLessThan(0.01);
    // back up the page the finale resets
    await scrollTo(page, max / 2);
    await expect(prop).not.toHaveAttribute('data-scored', '');
    expect(errors).toEqual([]);
  });

  test('with reduced motion they come in with the boy at the end, on his head', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const errors = collectErrors(page);
    await open(page, demo('first-tefillin', 'open=1'));
    let g = await tefillin(page);
    expect(g.bag.shown).toBe(0);
    expect(g.mover.shown).toBe(0);
    expect(g.boy.shown).toBe(0);
    await scrollTo(page, await scrollMax(page));
    await expect.poll(async () => (await tefillin(page)).mover.shown).toBe(1);
    g = await tefillin(page);
    expect(g.boy.shown).toBe(1);
    expect(g.mover.y).toBeGreaterThan(g.boy.top);
    expect(g.mover.y).toBeLessThan(g.boy.top + 0.3 * (g.boy.bottom - g.boy.top));
    expect(g.straps).toBe(0);
    expect(errors).toEqual([]);
  });
});

test('reads for everyone: no WCAG 2.1 AA violations in the film', async ({ page }) => {
  await open(page, demo('celestial', 'open=1'));
  // every text in (the reveal is decoration: a text in its first state is not what a guest reads)
  await page.evaluate(() => document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in')));
  await page.waitForTimeout(900);
  const results = await new AxeBuilder({ page })
    .options({ resultTypes: ['violations'] })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
});

test.describe('on a computer', () => {
  test('a phone frame in the middle of the screen: it scrolls itself, its controls are inside it', async ({
    page,
  }) => {
    test.skip(isPhone(page), 'the frame is a computer’s');
    const errors = collectErrors(page);
    await open(page, demo('celestial'));
    const vw = page.viewportSize()!.width;
    const frame = (await page.locator('.sc-frame').boundingBox())!;
    expect(Math.round(frame.width)).toBe(480);
    expect(Math.abs(frame.x + frame.width / 2 - vw / 2)).toBeLessThanOrEqual(1);
    // the gate opens inside the frame
    const cover = (await page.locator('.cover').boundingBox())!;
    expect(Math.round(cover.width)).toBe(480);
    await page.getByRole('button', { name: 'הקישו לפתיחה' }).click();
    await expect(page.locator('.cover')).toBeHidden({ timeout: 3_000 });
    // a wheel over the frame scrolls the frame, never the page
    await page.mouse.move(vw / 2, 450);
    await page.mouse.wheel(0, 900);
    await expect
      .poll(() => page.locator('.sc-scroll').evaluate((el) => el.scrollTop), { timeout: 5_000 })
      .toBeGreaterThan(300);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    // …and so does a wheel beside it
    const before = await page.locator('.sc-scroll').evaluate((el) => el.scrollTop);
    await page.mouse.move(120, 450);
    await page.mouse.wheel(0, 600);
    await expect
      .poll(() => page.locator('.sc-scroll').evaluate((el) => el.scrollTop), { timeout: 5_000 })
      .toBeGreaterThan(before + 200);
    // the language switch and "pause the animations" sit in the frame's corners
    const fab = (await page.locator('.fab').first().boundingBox())!;
    expect(fab.x).toBeGreaterThanOrEqual(frame.x);
    expect(fab.x + fab.width).toBeLessThanOrEqual(frame.x + frame.width);
    expect(errors).toEqual([]);
  });

  test('"Add to calendar" at the end of "where": its menu lies over the next section — every item takes the mouse', async ({
    page,
  }) => {
    test.skip(isPhone(page), 'the frame is a computer’s');
    await open(page, demo('celestial', 'open=1'));
    const menu = page.locator('.sc-sec[data-type="where"] .dd');
    const button = menu.locator('button');
    await button.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(menu.locator('xpath=..')).toHaveClass(/\bin\b/);
    await button.click();
    // what a click at each item's centre would land on: the item, not the section after it
    const covered = await menu.locator('.dd-menu a').evaluateAll((els) =>
      els
        .filter((a) => {
          const r = a.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return !top || !a.contains(top);
        })
        .map((a) => a.textContent?.trim()),
    );
    expect(covered).toEqual([]);
    const [tab] = await Promise.all([
      page.context().waitForEvent('page'),
      menu.locator('.dd-menu a').last().click(),
    ]);
    await tab.close();
  });
});

// ─── the editor: "Animated invitation" on any design ────────────────────────────────────────────

async function signUp(page: Page) {
  await open(page, '/signup');
  await page.fill(
    'input[name=email]',
    `scene-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`,
  );
  await page.fill('input[name=password]', 'a-good-password');
  await page.click('form:has(input[name=password]) button[type=submit]');
  await page.waitForURL(/\/app\/invitations$/);
  await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
}

/** Any valid document: sent against an old version, the answer is the stored draft (409). */
const PROBE = JSON.parse(readFileSync('docs/invitations/fixtures/example-wedding-he-en.json', 'utf8'));

test('the editor: "Animated invitation" turns a design into a film — in the preview and in the draft', async ({
  page,
}) => {
  test.setTimeout(180_000);
  const phone = isPhone(page);
  await signUp(page);
  const id = await page.evaluate(async () => {
    const res = await fetch('/api/invitations', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        templateId: 'sahar-bordeaux',
        eventType: 'wedding',
        locales: ['he', 'en'],
        defaultLocale: 'he',
        hosts: { primary: { he: 'נועה', en: 'Noa' }, secondary: { he: 'איתי', en: 'Itay' } },
        date: '2027-06-17',
        startTime: '19:30',
        timezone: 'Asia/Jerusalem',
      }),
    });
    return ((await res.json()) as { id: string }).id;
  });
  await open(page, `/app/invitations/${id}/edit`);
  const frame = page.frameLocator('iframe[title="תצוגה מקדימה של ההזמנה"]');
  await expect(frame.locator('h1.names')).toContainText('נועה', { timeout: 30_000 });
  await expect(frame.locator('.inv[data-film]')).toHaveCount(0);

  const tabs = page.getByRole('navigation', { name: 'מצב העורך' });
  if (phone) {
    await tabs.getByRole('button', { name: 'עיצוב' }).click();
    await page
      .getByRole('dialog', { name: 'כל הסקשנים' })
      .getByRole('button', { name: 'סגנון ותנועה', exact: true })
      .click();
  } else {
    await page.getByRole('tab', { name: 'עיצוב' }).click();
    await page.getByRole('button', { name: 'סגנון ותנועה', exact: true }).click();
  }
  await expect(page.getByRole('heading', { level: 2, name: 'סגנון ותנועה' })).toBeVisible();
  await page.getByRole('switch', { name: 'הרקע זז עם הגלילה' }).click();
  // a phone shows the form or the page: the page gets the change when it is the one shown
  if (phone) await tabs.getByRole('button', { name: 'תצוגה' }).click();
  await expect(frame.locator('.inv[data-film]')).toBeAttached({ timeout: 15_000 });
  await expect(frame.locator('.sc-layer')).toHaveCount(1);
  if (phone) {
    await tabs.getByRole('button', { name: 'עיצוב' }).click();
    await page
      .getByRole('dialog', { name: 'כל הסקשנים' })
      .getByRole('button', { name: 'סגנון ותנועה', exact: true })
      .click();
  }
  await page
    .getByRole('radiogroup', { name: 'מה מרחף מעל הרקע' })
    .getByRole('radio', { name: 'פרפרים' })
    .click();
  await expect(page.locator('[role=status]', { hasText: 'כל השינויים נשמרו' }).first()).toBeAttached({
    timeout: 20_000,
  });
  const stored = await page.evaluate(
    async ({ id, probe }) => {
      const res = await fetch(`/api/invitations/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ draft: probe, updatedAt: '2000-01-01T00:00:00.000Z' }),
      });
      return (await res.json()) as { draft: { theme: { scene?: unknown } } };
    },
    { id, probe: PROBE },
  );
  expect(stored.draft.theme.scene).toEqual({ enabled: true, particles: 'butterflies' });
});
