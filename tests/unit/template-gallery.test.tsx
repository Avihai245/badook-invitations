// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HintProvider, ToastProvider } from '@/components/app';
import { CAPS } from '@/features/invitations/contracts/validate';
import { TEMPLATES } from '@/features/invitations/templates/registry';
import { plural } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// whole history flows rendered in jsdom (open, Back, Forward, X): up to ~2.5s alone, more on a busy machine
vi.setConfig({ testTimeout: 15_000 });

// The design gallery (/app/invitations/new without the start wizard): a preview opened from a card is a
// step of the browser's history (a phone's Back closes it and keeps the gallery as it was), one opened
// from a link (?template=) leaves the address once closed, the focus comes back to the card, the
// chosen filter's chip is in sight, the preview's choices stay at the bottom of the screen, and the
// quick AI questionnaire doesn't keep a whole sentence as a name.

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('@/features/analytics/track', () => ({ track: vi.fn() }));

const { TemplateGallery, previewClosedHref, revealPressed, PREVIEW_STEP, WIZARD_STEP } =
  await import('@/features/invitations/app/gallery/TemplateGallery');
const { AssistantWizard, typedName } = await import('@/features/invitations/app/gallery/AssistantWizard');

const t = dictFor('he');
const BASES = { templateMedia: '', uploads: '' };

beforeAll(() => {
  // what jsdom lacks and the gallery's posters and previews ask for
  window.matchMedia ??= ((query: string) =>
    ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia;
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  } as unknown as typeof IntersectionObserver;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const fetchMock = vi.fn();
beforeEach(() => {
  window.history.replaceState(null, '', '/app/invitations/new?gallery=1');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function wrap(children: ReactNode) {
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>{children}</HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

function gallery(props: Partial<Parameters<typeof TemplateGallery>[0]> = {}) {
  return wrap(<TemplateGallery bases={BASES} fonts={{ css: '' }} {...props} />);
}

const cards = () => screen.getAllByRole('button', { name: /^הצגת התצוגה המקדימה של / });
const preview = () => screen.queryByRole('dialog');
const closeButton = () => within(screen.getByRole('dialog')).getByRole('button', { name: t.common.close });

describe('a preview opened from a card is a step of the browser’s history', () => {
  it('Back closes it, and the gallery stays filtered as it was', async () => {
    window.history.replaceState(null, '', '/app/invitations/new?gallery=1&type=brit');
    gallery({ initialType: 'brit' });
    const steps = window.history.length;
    const card = cards()[0]!;
    card.focus();
    fireEvent.click(card);
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(window.history.length).toBe(steps + 1);
    expect(typeof window.history.state?.[PREVIEW_STEP]).toBe('string');

    window.history.back();
    await waitFor(() => expect(preview()).toBeNull());
    expect(window.location.search).toBe('?gallery=1&type=brit');
    expect(document.querySelector('[data-filter="brit"]')?.getAttribute('aria-pressed')).toBe('true');
    // and the focus is back on the card it was opened from
    await waitFor(() => expect(document.activeElement).toBe(card));
  });

  it('closing it with X takes that step back, and the focus returns to the card', async () => {
    gallery();
    const card = cards()[2]!;
    // (a click that doesn't focus the button, as Safari's: the card is still the one to return to)
    fireEvent.click(card);
    await waitFor(() => expect(preview()).not.toBeNull());
    fireEvent.click(closeButton());
    await waitFor(() => expect(preview()).toBeNull());
    await waitFor(() => expect(window.history.state?.[PREVIEW_STEP]).toBeUndefined());
    await waitFor(() => expect(document.activeElement).toBe(card));
    // no Back press is left that would only close what is closed already
    expect(window.location.search).toBe('?gallery=1');
  });

  it('a reload on that step opens the same preview again', async () => {
    window.history.replaceState({ [PREVIEW_STEP]: 'sahar-bordeaux' }, '');
    gallery();
    await waitFor(() => expect(preview()?.textContent).toContain('סהר בורדו'));
    window.history.pushState(null, '', '/app/invitations/new?gallery=1');
    window.history.back();
    await waitFor(() => expect(window.history.state?.[PREVIEW_STEP]).toBe('sahar-bordeaux'));
  });
});

describe('Back and Forward around a preview and its wizard (r19-n0, r19-n1)', () => {
  /** the dialog on screen, by its title */
  const shown = () => screen.queryByRole('dialog')?.querySelector('h2')?.textContent ?? null;
  const manual = () => t.wizard.title.replace('{template}', 'סהר בורדו');
  const ai = () => t.assistant.title.replace('{template}', 'סהר בורדו');
  const sahar = () => screen.getByRole('button', { name: /^הצגת התצוגה המקדימה של סהר בורדו/ });

  it('Forward after Back closed the preview opens it again; the next Back closes it again', async () => {
    gallery();
    fireEvent.click(sahar());
    await waitFor(() => expect(shown()).toBe('סהר בורדו'));
    const steps = window.history.length;
    window.history.back();
    await waitFor(() => expect(preview()).toBeNull());
    window.history.forward();
    await waitFor(() => expect(shown()).toBe('סהר בורדו'));
    window.history.back();
    await waitFor(() => expect(preview()).toBeNull());
    // no entry was added on the way
    expect(window.history.length).toBe(steps);
  });

  for (const [how, button, title] of [
    ['by hand', () => t.gallery.preview.useManual, manual],
    ['with AI', () => t.gallery.preview.useAi, ai],
  ] as const)
    it(`Back with the wizard open (${how}) closes it and keeps the gallery as it was; Forward opens it again`, async () => {
      window.history.replaceState(null, '', '/app/invitations/new?gallery=1&type=wedding');
      gallery({ initialType: 'wedding' });
      fireEvent.click(sahar());
      await waitFor(() => expect(shown()).toBe('סהר בורדו'));
      const steps = window.history.length;
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: button() }));
      await waitFor(() => expect(shown()).toBe(title()));
      // the preview's step became the wizard's
      expect(window.history.length).toBe(steps);
      expect(window.history.state?.[WIZARD_STEP]).toBe(true);

      window.history.back();
      await waitFor(() => expect(preview()).toBeNull());
      expect(window.location.search).toBe('?gallery=1&type=wedding');
      expect(document.querySelector('[data-filter="wedding"]')?.getAttribute('aria-pressed')).toBe('true');

      window.history.forward();
      await waitFor(() => expect(shown()).toBe(title()));
      // closed with its X: the step is taken back, nothing is left for a Back to close
      fireEvent.click(closeButton());
      await waitFor(() => expect(preview()).toBeNull());
      await waitFor(() => expect(window.history.state?.[PREVIEW_STEP]).toBeUndefined());
      expect(window.location.search).toBe('?gallery=1&type=wedding');
    });

  it('a wizard from a link’s preview (?template=) gets a step of its own: Back closes it, in the gallery', async () => {
    window.history.replaceState(null, '', '/app/invitations/new?template=sahar-bordeaux');
    gallery({ initialTemplateId: 'sahar-bordeaux' });
    await waitFor(() => expect(shown()).toBe('סהר בורדו'));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: t.gallery.preview.useManual }),
    );
    await waitFor(() => expect(shown()).toBe(manual()));
    expect(window.history.state?.[WIZARD_STEP]).toBe(true);
    window.history.back();
    await waitFor(() => expect(preview()).toBeNull());
    // the link's parameter is off the address: still the gallery, which a reload shows
    expect(window.location.search).toBe('?gallery=1');
  });

  it('back on a wizard’s step this page no longer has (Back from the editor, a reload): its design’s preview', async () => {
    window.history.replaceState({ [PREVIEW_STEP]: 'sahar-bordeaux', [WIZARD_STEP]: true }, '');
    gallery();
    await waitFor(() => expect(shown()).toBe('סהר בורדו'));
  });
});

describe('a preview opened from a link (?template=)', () => {
  it('closing it takes the parameter off the address: a reload shows the gallery, not the preview', async () => {
    window.history.replaceState(null, '', '/app/invitations/new?template=celestial');
    const steps = window.history.length;
    gallery({ initialTemplateId: 'celestial' });
    await waitFor(() => expect(preview()).not.toBeNull());
    fireEvent.click(closeButton());
    await waitFor(() => expect(preview()).toBeNull());
    expect(window.location.search).toBe('?gallery=1');
    expect(window.history.length).toBe(steps);
  });

  it('the address left behind is still the gallery’s (not the start wizard’s), its other parameters kept', () => {
    expect(previewClosedHref('http://x/app/invitations/new?template=celestial')).toBe(
      '/app/invitations/new?gallery=1',
    );
    expect(previewClosedHref('http://x/app/invitations/new?template=celestial&type=birthday')).toBe(
      '/app/invitations/new?type=birthday',
    );
    expect(previewClosedHref('http://x/app/invitations/new?gallery=1&template=klaf#top')).toBe(
      '/app/invitations/new?gallery=1#top',
    );
    expect(previewClosedHref('http://x/app/invitations/new?gallery=1')).toBeNull();
  });
});

describe('the filter chips', () => {
  it('the gallery opened on a kind of event scrolls its chip into sight, not a row of unselected ones', () => {
    // a phone's row: wider than the screen, the birthday chip far off it (jsdom has no layout)
    const scrolled = new WeakMap<Element, number>();
    const proto = HTMLElement.prototype;
    const saved = ['scrollWidth', 'clientWidth', 'scrollLeft', 'getBoundingClientRect'].map(
      (key) => [key, Object.getOwnPropertyDescriptor(proto, key)] as const,
    );
    const isRow = (el: Element) => el.getAttribute('role') === 'group';
    Object.defineProperties(proto, {
      scrollWidth: { configurable: true, get: () => 1400 },
      clientWidth: { configurable: true, get: () => 390 },
      scrollLeft: {
        configurable: true,
        get(this: Element) {
          return scrolled.get(this) ?? 0;
        },
        set(this: Element, v: number) {
          scrolled.set(this, v);
        },
      },
      getBoundingClientRect: {
        configurable: true,
        value(this: Element) {
          const left = isRow(this) ? 0 : this.getAttribute('data-filter') === 'birthday' ? -839 : 0;
          const width = isRow(this) ? 390 : 128;
          return { left, width, right: left + width, top: 0, bottom: 36, height: 36 } as DOMRect;
        },
      },
    });
    try {
      gallery({ initialType: 'birthday' });
      const row = screen.getByRole('group', { name: t.gallery.filterLabel });
      expect(row.querySelector('[aria-pressed="true"]')?.getAttribute('data-filter')).toBe('birthday');
      expect(row.scrollLeft).toBe(-839 + 64 - 195);
    } finally {
      for (const [key, descriptor] of saved)
        if (descriptor) Object.defineProperty(proto, key, descriptor);
        else delete (proto as unknown as Record<string, unknown>)[key];
    }
  });

  it('a row that scrolls sideways brings the pressed chip to its middle (right to left too)', () => {
    const row = document.createElement('div');
    row.innerHTML = '<button aria-pressed="false"></button><button aria-pressed="true"></button>';
    document.body.append(row);
    const chip = row.querySelector<HTMLElement>('[aria-pressed="true"]')!;
    let scrollLeft = 0;
    let scrollWidth = 1400;
    Object.defineProperties(row, {
      scrollWidth: { get: () => scrollWidth },
      clientWidth: { value: 390 },
      scrollLeft: { get: () => scrollLeft, set: (v: number) => (scrollLeft = v) },
    });
    const rect = (left: number, width: number) => ({ left, width, right: left + width }) as DOMRect;
    row.getBoundingClientRect = () => rect(0, 390);
    // off the screen to the left, as in a right-to-left row on a phone
    chip.getBoundingClientRect = () => rect(-839, 128);
    revealPressed(row);
    expect(scrollLeft).toBe(-839 + 64 - 195);
    // a row that fits: nothing moves
    scrollLeft = 0;
    scrollWidth = 390;
    revealPressed(row);
    expect(scrollLeft).toBe(0);
    row.remove();
  });
});

describe('the preview’s choices', () => {
  it('stay at the bottom of the screen while the font library scrolls by', async () => {
    gallery({ initialTemplateId: 'sahar-bordeaux' });
    await waitFor(() => expect(preview()).not.toBeNull());
    const dialog = screen.getByRole('dialog');
    for (const name of [t.gallery.preview.useAi, t.gallery.preview.useManual]) {
      const bar = within(dialog).getByRole('button', { name }).closest('[data-preview-choices]');
      expect(bar?.className).toMatch(/(^| )sticky( |$)/);
      // (past the overlay's padding: flush with the screen's edge)
      expect(bar?.className).toMatch(/(^| )-bottom-4( |$)/);
    }
    // the live demo is not one of them (the two choices fit in one row on a phone)
    const demo = within(dialog).getByRole('link', { name: t.gallery.preview.liveDemo });
    expect(demo.closest('[data-preview-choices]')).toBeNull();
  });

  it('the main one is the AI’s, or filling in by hand where the plan locks the AI', async () => {
    const main = () =>
      [...document.querySelectorAll('[data-preview-choices] [data-variant="primary"]')].map(
        (b) => b.textContent,
      );
    gallery({ initialTemplateId: 'sahar-bordeaux' });
    await waitFor(() => expect(main()).toEqual([t.gallery.preview.useAi]));
    cleanup();
    gallery({ initialTemplateId: 'sahar-bordeaux', aiLocked: true });
    await waitFor(() => expect(main()).toEqual([t.gallery.preview.useManual]));
    expect(screen.getByRole('button', { name: t.gallery.preview.useAi })).toBeTruthy();
    cleanup();
    // nothing published yet: one way on, and the AI isn't mentioned
    gallery({ initialTemplateId: 'sahar-bordeaux', aiLocked: true, aiHidden: true });
    await waitFor(() => expect(main()).toEqual([t.gallery.preview.use]));
    expect(screen.queryByRole('button', { name: t.gallery.preview.useAi })).toBeNull();
  });

  it('a premium design says so where the plan does not publish it, and stands after the others', async () => {
    const premium = [...TEMPLATES.values()].find((x) => x.manifest.listed && x.manifest.tier === 'premium')!;
    const note = () => document.querySelector('[data-preview-premium]');
    gallery({ initialTemplateId: premium.manifest.id, premiumLocked: true });
    await waitFor(() => expect(note()?.textContent).toBe(t.gallery.premiumNote));
    const groups = [...document.querySelectorAll('[data-gallery-group]')];
    expect(groups.map((g) => g.getAttribute('data-gallery-group'))).toEqual(['plan', 'premium']);
    expect(groups[0]!.querySelector('[data-premium]')).toBeNull();
    cleanup();
    gallery({ initialTemplateId: premium.manifest.id });
    await waitFor(() => expect(preview()).not.toBeNull());
    expect(note()).toBeNull();
    expect(document.querySelectorAll('[data-gallery-group]')).toHaveLength(1);
  });
});

describe('quick create with AI: a name typed without the AI', () => {
  const birthday = [...TEMPLATES.values()].find(
    ({ manifest }) =>
      manifest.listed && manifest.categories.includes('birthday') && manifest.supportsLocales.includes('he'),
  )!.manifest.id;
  const sentence = 'יום ההולדת של דנה, 30, ב-12.3.2027 בשעה 20:00 בגני הדר, ראשון לציון';
  const failed = (draft: object) =>
    new Response(
      JSON.stringify({
        ok: true,
        source: 'script',
        reason: 'error',
        draft,
        skipped: [],
        next: 'primary',
        reply: null,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );

  it('is a name only when it can be one', () => {
    expect(typedName('  דנה ')).toBe('דנה');
    expect(typedName('נועה ואיתי')).toBe('נועה ואיתי');
    expect(typedName('א'.repeat(CAPS.hostName))).toBe('א'.repeat(CAPS.hostName));
    expect(typedName('א'.repeat(CAPS.hostName + 1))).toBeNull();
    expect(typedName(sentence)).toBeNull();
    expect(typedName('דנה 12.3.2027')).toBeNull();
    expect(typedName('דנה ב-20:00')).toBeNull();
    expect(typedName('   ')).toBeNull();
  });

  it('a whole message the AI failed to read is not kept as the name: the name is asked again, saying why', async () => {
    wrap(
      <AssistantWizard
        seed={{ templateId: birthday, paletteId: null, fontPairId: null, eventType: 'birthday' }}
        onClose={() => {}}
        onManual={() => {}}
      />,
    );
    const log = await screen.findByRole('log');
    const box = within(screen.getByRole('dialog')).getByRole('textbox');
    fetchMock.mockResolvedValueOnce(failed({ eventType: 'birthday' }));
    fireEvent.change(box, { target: { value: sentence } });
    fireEvent.submit(box.closest('form')!);
    const again = plural('he', t.assistant.nameOnly, CAPS.hostName, { n: CAPS.hostName });
    await waitFor(() => expect(log.lastElementChild?.textContent).toBe(again));
    expect(log.textContent).not.toContain(t.assistant.questions.age);

    // a name, then: taken, and on to the next question
    fetchMock.mockResolvedValueOnce(failed({ eventType: 'birthday' }));
    fireEvent.change(box, { target: { value: 'דנה' } });
    fireEvent.submit(box.closest('form')!);
    await waitFor(() => expect(log.lastElementChild?.textContent).not.toBe(again));
    expect(log.lastElementChild?.textContent).toBe(t.assistant.questions.age);
  });
});
