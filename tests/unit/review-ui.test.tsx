// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { EditorProvider } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import type { Pin, ReviewComment, ReviewState } from '@/features/review/model';
import { PIN_CSS, PIN_ROOM, PinLayer, freeSpot, pinBox } from '@/features/review/ui/PinLayer';
import { ReviewScreen, SETTLE_MS } from '@/features/review/ui/ReviewScreen';
import { ReviewDrawer } from '@/features/review/ui/host/ReviewDrawer';
import { ReviewProvider, useReview } from '@/features/review/ui/host/ReviewProvider';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

/**
 * The family's review on screen (council m37): a pin near a side of the page never widens it (d0),
 * what the family typed keeps its own direction (d1), comments placed from the form's list each get a
 * pin of their own (d2), the open comments are counted as plurals (d4), and the editor's card for a
 * review that is off says why and offers only a way back that exists, with no error besides (d5).
 */

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/features/invitations/app/api', () => ({ hostApi: api, loginUrl: () => '/login' }));
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));

const he = dictFor('he');
const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(doc().templateId);
const WIDTH = 390;
/** A pin's box with room (its number up to three digits): what no two pins may share. */
const PIN = { width: 44, height: 36 };

function stubBrowser() {
  vi.stubGlobal('innerWidth', WIDTH);
  vi.stubGlobal('innerHeight', 844);
  Object.defineProperty(document, 'fonts', {
    configurable: true,
    value: { ready: Promise.resolve(), addEventListener: () => {}, removeEventListener: () => {} },
  });
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );
  for (const name of ['ResizeObserver', 'IntersectionObserver'])
    vi.stubGlobal(
      name,
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() {
          return [];
        }
      },
    );
  Element.prototype.scrollIntoView = () => {};
  // the invitation's effects draw on canvases jsdom doesn't have
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  // jsdom has <dialog> without its modal API: what the sheets need of it
  Object.assign(HTMLDialogElement.prototype, {
    showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
    close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'open', {
    configurable: true,
    get(this: HTMLDialogElement) {
      return this.hasAttribute('open');
    },
  });
}

/** The page's boxes as a phone lays them out: the sections one under the other, the "draft" mark on top. */
function stubLayout(sections: number[] = [844, 600, 600]) {
  const tops = sections.map((_, i) => sections.slice(0, i).reduce((a, b) => a + b, 0));
  const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const path = (this as HTMLElement).dataset?.editPath ?? '';
    const m = /^sections\.(\d+)$/.exec(path);
    if (m && sections[Number(m[1])] !== undefined)
      return box(0, tops[Number(m[1])]! - window.scrollY, WIDTH, sections[Number(m[1])]!);
    if (this.classList.contains('rv-banner')) return box(150, 12, 228, 30);
    return box(0, 0, 0, 0);
  });
}

beforeEach(() => {
  api.mockReset();
  stubBrowser();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('dir');
  document.body.innerHTML = '';
});

// ─── m37-d0: a pin near a side ─────────────────────────────────────────────────────────────────

describe('a pin near a side of the page (m37-d0)', () => {
  /** The pin's box on the page as PIN_CSS draws it, at its widest (a three-digit number). */
  const span = (left: number, reach: 'left' | 'right') =>
    reach === 'left' ? [left - PIN.width, left] : [left, left + PIN.width];

  it('turns back the other way, so its whole box stays on the page — both reading directions', () => {
    // Hebrew: x=0.985 from the reading side is 6px from the page's left; English: 384px, near its right
    for (const spot of [
      { left: 6, top: 300, rtl: true },
      { left: 0, top: 300, rtl: true },
      { left: 384, top: 300, rtl: false },
      { left: WIDTH, top: 300, rtl: false },
      { left: 384, top: 300, rtl: true },
      { left: 6, top: 300, rtl: false },
      // a part wider than the page, or a spot off its side
      { left: -30, top: 300, rtl: true },
      { left: 420, top: 300, rtl: false },
    ]) {
      const at = pinBox(spot, WIDTH);
      const [from, to] = span(at.left, at.reach);
      expect(from, JSON.stringify(spot)).toBeGreaterThanOrEqual(0);
      expect(to, JSON.stringify(spot)).toBeLessThanOrEqual(WIDTH);
    }
    // away from the sides it is drawn as always: toward the reading side's end, right at its spot
    expect(pinBox({ left: 200, top: 300, rtl: true }, WIDTH)).toEqual({
      left: 200,
      top: 300,
      reach: 'left',
      below: false,
    });
    expect(pinBox({ left: 200, top: 300, rtl: false }, WIDTH)).toMatchObject({ left: 200, reach: 'right' });
    // at the page's very top it hangs under its spot (above it there is no room)
    expect(pinBox({ left: 200, top: 10, rtl: true }, WIDTH).below).toBe(true);
  });

  it('the layer draws it so, and clips its sides as a backstop: nothing can widen the page', () => {
    stubLayout([844]);
    const hero = document.createElement('section');
    hero.dataset.editPath = 'sections.0';
    hero.style.direction = 'rtl';
    document.body.append(hero);
    const pins: Pin[] = [
      { id: 'a', number: 1, sectionId: 'hero', x: 0.985, y: 0.4, status: 'open' },
      { id: 'b', number: 2, sectionId: 'hero', x: 0.5, y: 0.4, status: 'open' },
    ];
    render(
      <PinLayer
        pins={pins}
        indexOf={() => 0}
        onPin={() => {}}
        label="pins"
        pinLabel={(p) => `${p.number}`}
      />,
    );
    const pin = (n: number) => document.querySelector<HTMLElement>(`.review-pin[data-pin="${n}"]`)!;
    // the saved spot near the left side (Hebrew): it reaches right, into the page
    expect(pin(1).dataset.reach).toBe('right');
    const left = parseFloat(pin(1).style.left);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left + PIN.width).toBeLessThanOrEqual(WIDTH);
    // one in the middle: as before
    expect(pin(2).dataset.reach).toBe('left');
    expect(parseFloat(pin(2).style.left)).toBe(195);
    // the look follows the attribute, not the page's direction; the layer spans the page and clips it
    expect(PIN_CSS).not.toContain('[dir=rtl] .review-pin');
    expect(PIN_CSS).toContain('.review-pin[data-reach=left]{transform:translate(-100%,-100%)');
    expect(PIN_CSS).toMatch(/\.review-pins\{[^}]*width:100%[^}]*overflow-x:clip/);
  });
});

// ─── the family's page ─────────────────────────────────────────────────────────────────────────

function comment(over: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: crypto.randomUUID(),
    number: 1,
    sectionId: doc().sections[0]!.id,
    x: 0.3,
    y: 0.5,
    name: 'Ruth',
    body: 'Can the names be bigger?',
    status: 'open',
    replies: [],
    draftUpdatedAt: null,
    handledAt: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
    ...over,
  };
}

function familyPage(comments: ReviewComment[]) {
  const draft = doc();
  const state: ReviewState = {
    draft,
    templateId: draft.templateId,
    template: manifest,
    updatedAt: '2026-12-10T09:00:00.000Z',
    expiresAt: null,
    comments,
    realtime: null,
    cinematic: false,
  };
  document.documentElement.dir = 'rtl';
  return render(
    <ReviewScreen
      token="abcdefghijklmnopqrstuvwx"
      initial={state}
      lang={null}
      brand="Badook"
      bases={{ templateMedia: '', uploads: '' }}
      publicBaseUrl="https://badook.test"
    />,
  );
}

const g = (await import('@/features/review/text')).reviewText('he');

describe('what the family typed keeps its own direction (m37-d1)', () => {
  it('names, comments and replies are isolated — in the list and in the comment', async () => {
    const first = comment({
      replies: [
        {
          id: crypto.randomUUID(),
          by: 'reviewer',
          name: 'Dan',
          body: 'Yes, please?',
          at: '2026-12-10T11:00:00.000Z',
        },
      ],
    });
    familyPage([first, comment({ number: 2, name: 'דודה רותי', body: 'אפשר גדול יותר?' })]);
    fireEvent.click(screen.getByTestId('review-list-button'));
    const list = await screen.findByTestId('review-list');
    const bodies = [...list.querySelectorAll('.rv-body')];
    expect(bodies.map((b) => b.querySelector('bdi')?.textContent)).toEqual([
      'Can the names be bigger?',
      'אפשר גדול יותר?',
    ]);
    expect([...list.querySelectorAll('.rv-name')].map((n) => [n.tagName, n.textContent])).toEqual([
      ['BDI', 'Ruth'],
      ['BDI', 'דודה רותי'],
    ]);

    fireEvent.click(within(list).getAllByRole('button', { name: /Ruth/ })[0]!);
    const thread = await screen.findByTestId('review-thread');
    expect(thread.querySelector('.rv-name')?.tagName).toBe('BDI');
    const texts = [...thread.querySelectorAll('.rv-body')].map((p) => p.querySelector('bdi')?.textContent);
    expect(texts).toEqual(['Can the names be bigger?', 'Yes, please?']);
    expect(thread.querySelector('.rv-by bdi')?.textContent).toBe('Dan');
  });
});

describe('the open comments, counted for screen readers (m37-d4)', () => {
  it('“2 הערות (2 פתוחות)” — and one is “אחת פתוחה”', () => {
    familyPage([comment(), comment({ number: 2 }), comment({ number: 3, status: 'handled' })]);
    const sr = () => screen.getByTestId('review-list-button').querySelector('.rv-sr')?.textContent;
    expect(sr()).toBe(' (2 פתוחות)');
    cleanup();
    familyPage([comment()]);
    expect(sr()).toBe(' (אחת פתוחה)');
  });
});

describe('comments placed from the form’s list (m37-d2)', () => {
  it('each gets a spot of its own, clear of the others and of the “draft” mark', async () => {
    stubLayout();
    const sent: { x: number; y: number }[] = [];
    let number = 1;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        if (!url.endsWith('/api/review/comment'))
          return new Response(JSON.stringify({ ok: false }), { status: 500 });
        const body = JSON.parse(String(init.body)) as ReviewComment & { x: number; y: number };
        sent.push({ x: body.x, y: body.y });
        const made = comment({ id: body.id, number: ++number, x: body.x, y: body.y, body: body.body });
        return new Response(JSON.stringify({ ok: true, comment: made }), { status: 200 });
      }),
    );
    // one comment already where the first free spot is: 86px down the opening (under the mark's 42px)
    const hero = doc().sections[0]!.id;
    const first = { x: 0.5, y: 0.102 };
    familyPage([comment({ sectionId: hero, ...first })]);

    for (const text of ['ראשונה', 'שנייה', 'שלישית']) {
      fireEvent.click(screen.getByRole('button', { name: g.add }));
      fireEvent.click(await screen.findByRole('button', { name: g.pickingKeyboard }));
      const compose = await screen.findByTestId('review-compose');
      fireEvent.change(within(compose).getByLabelText(g.name), { target: { value: 'דודה רותי' } });
      fireEvent.change(within(compose).getByLabelText(g.body), { target: { value: text } });
      await act(async () => {
        fireEvent.click(within(compose).getByRole('button', { name: g.send }));
      });
      await waitFor(() => expect(sent.length).toBeGreaterThan(['ראשונה', 'שנייה', 'שלישית'].indexOf(text)));
      fireEvent.click(
        within(await screen.findByTestId('review-thread')).getByRole('button', { name: g.close }),
      );
    }

    const all = [first, ...sent];
    for (const [i, a] of all.entries()) {
      // below the "draft" mark (its bottom at 42px): the pin above its spot is 32px tall
      expect(a.y * 844 - 32, `pin ${i + 1}`).toBeGreaterThanOrEqual(42);
      for (const b of all.slice(i + 1))
        expect(
          Math.abs(a.x - b.x) * WIDTH >= PIN.width || Math.abs(a.y - b.y) * 844 >= PIN.height,
          `${JSON.stringify(a)} vs ${JSON.stringify(b)}`,
        ).toBe(true);
    }
  });

  it('freeSpot: down a row, then a column aside; a short part keeps its one row', () => {
    expect(PIN_ROOM).toEqual(PIN);
    expect(freeSpot([], { width: WIDTH, height: 844, top: 0 }, 42 + PIN.height + 8)).toEqual({
      x: 0.5,
      y: 0.102,
    });
    const box = { width: WIDTH, height: 600, top: 1200 };
    const a = freeSpot([], box);
    expect(a).toEqual({ x: 0.5, y: 0.08 });
    const b = freeSpot([a], box);
    expect(b.x).toBe(0.5);
    expect(b.y * 600 - a.y * 600).toBeGreaterThanOrEqual(PIN.height);
    // the top section, under the fixed "draft" mark: clear of it
    expect(freeSpot([], { width: WIDTH, height: 844, top: 0 }, 86).y * 844).toBeGreaterThanOrEqual(86);
    // a full column: the next one aside
    const short = { width: WIDTH, height: 80, top: 900 };
    const s1 = freeSpot([], short);
    const s2 = freeSpot([s1], short);
    expect(Math.abs(s2.x - s1.x) * WIDTH).toBeGreaterThanOrEqual(PIN.width);
    for (const s of [s1, s2]) {
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(1);
    }
  });
});

// ─── r37-n0: a double tap on "send" ────────────────────────────────────────────────────────────

describe('a double tap on “send” on a phone (r37-n0)', () => {
  it('its second tap deletes nothing: the new thread takes no tap at first, and deleting asks first', async () => {
    let clock = Date.parse('2026-12-18T10:00:00.000Z');
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    stubLayout();
    const removes: unknown[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as ReviewComment;
        if (url.endsWith('/api/review/remove')) {
          removes.push(body);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.endsWith('/api/review/comment')) {
          const made = comment({ id: body.id, number: 2, name: body.name, body: body.body });
          return new Response(JSON.stringify({ ok: true, comment: made }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: false }), { status: 500 });
      }),
    );
    familyPage([comment()]);
    fireEvent.click(screen.getByRole('button', { name: g.add }));
    fireEvent.click(await screen.findByRole('button', { name: g.pickingKeyboard }));
    const compose = await screen.findByTestId('review-compose');
    fireEvent.change(within(compose).getByLabelText(g.name), { target: { value: 'דודה רותי' } });
    fireEvent.change(within(compose).getByLabelText(g.body), { target: { value: 'אפשר גדול יותר?' } });
    await act(async () => {
      fireEvent.click(within(compose).getByRole('button', { name: g.send }));
    });
    const thread = await screen.findByTestId('review-thread');
    await within(thread).findByText('אפשר גדול יותר?');

    // the second tap, 150ms on, on whatever the thread put where "send" was: nothing happens
    clock += 150;
    fireEvent.click(within(thread).getByRole('button', { name: g.remove }));
    fireEvent.click(within(thread).getByRole('button', { name: g.replySend }));
    expect(removes).toHaveLength(0);
    expect(within(thread).queryByText(g.removeConfirm)).toBeNull();
    expect(within(thread).queryByText(g.required)).toBeNull();

    // later, on purpose: asked first, the focus on "keep"; a quick second tap on "yes" deletes nothing
    clock += SETTLE_MS;
    const remove = within(thread).getByRole('button', { name: g.remove });
    fireEvent.click(remove);
    expect(within(thread).getByRole('group', { name: g.removeConfirm })).toBeTruthy();
    expect(document.activeElement?.textContent).toBe(g.removeNo);
    clock += 150;
    fireEvent.click(within(thread).getByRole('button', { name: g.removeYes }));
    expect(removes).toHaveLength(0);
    // "keep": still there, the focus back on "delete"
    fireEvent.click(within(thread).getByRole('button', { name: g.removeNo }));
    expect(within(thread).queryByText(g.removeConfirm)).toBeNull();
    expect(document.activeElement).toBe(within(thread).getByRole('button', { name: g.remove }));
    expect(removes).toHaveLength(0);

    // asked again and answered "yes": deleted, the thread closes
    fireEvent.click(within(thread).getByRole('button', { name: g.remove }));
    clock += SETTLE_MS;
    await act(async () => {
      fireEvent.click(within(thread).getByRole('button', { name: g.removeYes }));
    });
    expect(removes).toHaveLength(1);
    await waitFor(() => expect(within(thread).queryByText('אפשר גדול יותר?')).toBeNull());
  });
});

// ─── m37-d5: the editor's card when the review is off ─────────────────────────────────────────

const ID = '22222222-2222-4222-8222-222222222222';

function Open({ children }: { children: ReactNode }) {
  const review = useReview()!;
  return review.drawer ? (
    children
  ) : (
    <button type="button" onClick={() => review.openDrawer()}>
      open
    </button>
  );
}

function editorDrawer() {
  const draft = doc();
  return render(
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>
          <EditorProvider
            initialDoc={draft}
            initialMeta={{
              id: ID,
              slug: draft.share.slug,
              status: 'draft',
              version: 0,
              publishedAt: null,
              unpublishedChanges: false,
            }}
            template={manifest}
            defaults={defaults}
            bases={{ templateMedia: '', uploads: '' }}
            publicBaseUrl="https://badook.test"
            initialLocale="he"
            features={{ removeBranding: true, premiumTemplates: true, draftReview: 'on' }}
          >
            <ReviewProvider>
              <Open>
                <ReviewDrawer onShow={() => {}} />
              </Open>
            </ReviewProvider>
          </EditorProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const R = he.studio.review;
const NO_LINK = { ok: true, link: null, comments: [], updatedAt: '2026-12-10T09:00:00Z', realtime: null };

/** The host's API: the review loads, then "create a link" is refused with `refusal`. */
function answers(refusal: Record<string, unknown>) {
  const calls: [string, string][] = [];
  let on = false;
  api.mockImplementation(async (url: string, init: { method?: string } = {}) => {
    const method = init.method ?? 'GET';
    calls.push([method, url]);
    if (url.endsWith('/features')) {
      on = true;
      return { status: 200, ok: true, body: { ok: true } };
    }
    if (method === 'POST' && !on) return { status: 403, ok: false, body: refusal };
    return { status: 200, ok: true, body: NO_LINK };
  });
  return calls;
}

async function refuseCreate() {
  fireEvent.click(screen.getByRole('button', { name: 'open' }));
  fireEvent.click(await screen.findByTestId('review-create'));
  return screen.findByTestId('review-off');
}

describe('the editor’s card when the review is off (m37-d5)', () => {
  it('switched off for the event: says so, turns it back on — no settings, no plans, no error', async () => {
    const calls = answers({
      ok: false,
      code: 'feature_off',
      feature: 'draft_review',
      reason: 'switched_off',
      package: 'basic',
    });
    editorDrawer();
    const card = await refuseCreate();
    expect(card.dataset.reason).toBe('switched_off');
    expect(card.textContent).toContain(R.offTitle);
    expect(card.textContent).not.toMatch(/הגדרות|חבילה|תוכנית/);
    expect(within(card).queryByRole('link')).toBeNull();
    // an expected answer, not a failure: no "something went wrong"
    expect(screen.queryByText(he.common.error)).toBeNull();

    fireEvent.click(within(card).getByRole('button', { name: R.turnOn }));
    await screen.findByTestId('review-drawer');
    expect(calls).toContainEqual(['PATCH', `/api/invitations/${ID}/features`]);
    expect(api).toHaveBeenCalledWith(`/api/invitations/${ID}/features`, {
      method: 'PATCH',
      body: { feature: 'draft_review', off: false },
    });
    expect(screen.queryByText(he.common.error)).toBeNull();
  });

  it('not offered right now: says it isn’t available, with no switch and no plans to point at', async () => {
    answers({ ok: false, code: 'feature_off', feature: 'draft_review', reason: 'unavailable' });
    editorDrawer();
    const card = await refuseCreate();
    expect(card.dataset.reason).toBe('unavailable');
    expect(card.textContent).toContain(R.unavailableTitle);
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).queryByRole('link')).toBeNull();
    expect(screen.queryByText(he.common.error)).toBeNull();
  });

  it('not in the plan: names the plan as the billing page does, with the way to it', async () => {
    answers({ ok: false, code: 'feature_off', feature: 'draft_review', reason: 'plan', package: 'premium' });
    editorDrawer();
    const card = await refuseCreate();
    expect(card.textContent).toContain('עיון המשפחה כלול בתוכנית Pro');
    expect(card.textContent).not.toMatch(/premium|basic|vip/i);
    expect(within(card).getByRole('link').getAttribute('href')).toBe('/app/billing?plan=pro');
    expect(screen.queryByText(he.common.error)).toBeNull();
  });

  it('a real failure still says something went wrong', async () => {
    api.mockImplementation(async (_url: string, init: { method?: string } = {}) =>
      (init.method ?? 'GET') === 'POST'
        ? { status: 0, ok: false, body: null }
        : { status: 200, ok: true, body: NO_LINK },
    );
    editorDrawer();
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    fireEvent.click(await screen.findByTestId('review-create'));
    expect(await screen.findByText(he.common.error)).toBeTruthy();
    expect(screen.queryByTestId('review-off')).toBeNull();
  });
});
