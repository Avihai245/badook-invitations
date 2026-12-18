// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { CATALOG, newSection, placeOf, restoreSection } from '@/features/invitations/editor/catalog';
import { EditorShell } from '@/features/invitations/editor/EditorShell';
import { Rail, restrictToList } from '@/features/invitations/editor/Rail';
import { EditorProvider } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { dictFor } from '@/lib/i18n/dict';
import { fmt } from '@/lib/i18n/app';
import { UiProvider } from '@/lib/i18n/provider';

// The editor's section list and menu (council #23, #24, #73):
// - a deleted section's toast "undo" brings back that section, into the document as it is by now — not
//   an undo of whatever happened last (a switch flipped since, another section deleted after it);
// - the RSVP and the guests' gallery (once-only sections) can't be duplicated;
// - the 64px rail (1024–1279px) shows a hidden section;
// - a phone that chose a section while on the form shows it when it switches to the preview;
// - Escape during a keyboard move inside the phone's sheet cancels the move, not the sheet;
// - a row dragged near the list's end stays inside the list (no endless auto-scroll into empty space).

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/app/invitations',
}));
const { api, reveal } = vi.hoisted(() => ({ api: vi.fn(), reveal: vi.fn() }));
vi.mock('@/features/invitations/app/api', () => ({ hostApi: api, loginUrl: () => '/login' }));
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));
vi.mock('@/features/invitations/editor/Canvas', () => ({ Canvas: () => null }));
vi.mock('@/features/invitations/editor/preview/usePreviewChannel', () => ({
  usePreviewChannel: () => ({
    highlight: () => {},
    replay: () => {},
    play: () => {},
    reveal,
    revealPin: () => {},
  }),
}));

const he = dictFor('he');
const e = he.editor;
const ID = '23232323-2323-4232-8232-232323232323';
const UPDATED = '2026-12-13T10:00:00.000001+00:00';
const fixture = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(fixture().templateId);

let wide = true;
beforeEach(() => {
  wide = true;
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query.includes('min-width: 1024px') ? wide : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
      }) as unknown as MediaQueryList,
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo'];
  reveal.mockReset();
  api.mockReset();
  api.mockImplementation(async () => ({
    status: 200,
    ok: true,
    body: { ok: true, draft: fixture(), updatedAt: UPDATED },
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

function providers(draft: InvitationDocument, children: ReactNode) {
  return (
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
          >
            {children}
          </EditorProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>
  );
}

const shell = (draft = fixture()) =>
  render(providers(draft, <EditorShell initialDoc={draft} initialUpdatedAt={UPDATED} />));

const rail = () => screen.getByRole('complementary', { name: e.rail.label });
const row = (name: string, root: HTMLElement = rail()) => within(root).getByRole('button', { name });
const rowNames = (root: HTMLElement = rail()) =>
  within(root)
    .getAllByRole('button', { name: /^גרירה לשינוי הסדר: / })
    .map((b) => b.getAttribute('aria-label')!.replace('גרירה לשינוי הסדר: ', ''));
const switchOf = (name: string) => within(rail()).getByRole('switch', { name: fmt(e.rail.toggle, { name }) });

async function menuItem(label: string) {
  const more = within(screen.getByRole('main')).getByRole('button', { name: e.sectionMenu.label });
  fireEvent.pointerDown(more, { button: 0 });
  return screen.findByRole('menuitem', { name: label });
}

async function deleteSelected() {
  const item = await menuItem(e.sectionMenu.delete);
  fireEvent.click(item);
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
}

const toastUndo = (name: string) => {
  const toast = screen.getByText(fmt(e.sectionMenu.deleted, { name })).closest('li')!;
  return within(toast).getByRole('button', { name: e.undo });
};

describe('a deleted section’s toast "undo"', () => {
  it('brings back that section, keeping a switch flipped since (not an undo of the last change)', async () => {
    shell();
    const dress = e.names.dress_code;
    fireEvent.click(row(dress));
    await deleteSelected();
    expect(rowNames()).not.toContain(dress);
    // after the delete, another change: the FAQ switched off
    fireEvent.click(switchOf(e.names.faq));
    expect(switchOf(e.names.faq).getAttribute('aria-checked')).toBe('false');

    fireEvent.click(toastUndo(dress));
    await waitFor(() => expect(rowNames()).toContain(dress));
    // where it was (after "transport"), and the FAQ stays off
    const names = rowNames();
    expect(names.indexOf(dress)).toBe(names.indexOf(e.names.transport) + 1);
    expect(switchOf(e.names.faq).getAttribute('aria-checked')).toBe('false');
    // and it is the one in hand
    expect(screen.getByRole('main', { name: dress })).toBeTruthy();
  });

  it('of the first of two deletions brings back the first one, not the second', async () => {
    shell();
    const before = rowNames();
    const story = e.names.story;
    const timeline = e.names.timeline;
    fireEvent.click(row(story));
    await deleteSelected();
    fireEvent.click(row(timeline));
    await deleteSelected();
    expect(rowNames()).not.toContain(story);
    expect(rowNames()).not.toContain(timeline);

    fireEvent.click(toastUndo(story));
    await waitFor(() => expect(rowNames()).toContain(story));
    expect(rowNames()).not.toContain(timeline);
    // the second toast still brings back its own
    fireEvent.click(toastUndo(timeline));
    await waitFor(() => expect(rowNames()).toContain(timeline));
    expect(rowNames()).toEqual(before);
  });
});

describe('restoreSection', () => {
  it('puts a section back after its old neighbour, refuses a second once-only one, keeps one already back', () => {
    const doc = fixture();
    const rsvp = doc.sections.find((s) => s.type === 'rsvp')!;
    const place = placeOf(doc, rsvp.id);
    const without = { ...doc, sections: doc.sections.filter((s) => s !== rsvp) };
    expect(restoreSection(without, rsvp, place)!.sections.map((s) => s.id)).toEqual(
      doc.sections.map((s) => s.id),
    );
    // already back (the top bar's undo): nothing to do
    expect(restoreSection(doc, rsvp, place)).toBe(doc);
    // another RSVP added since: it can't come back
    const other = { ...rsvp, id: 'rsvp-2' };
    const added = { ...without, sections: [...without.sections.slice(0, -1), other, doc.sections.at(-1)!] };
    expect(restoreSection(added, rsvp, place)).toBeNull();
    // its neighbours gone too: at its old index, never after the footer
    const story = doc.sections.find((s) => s.id === 'story')!;
    const lone = { ...doc, sections: [doc.sections[0]!, doc.sections.at(-1)!] };
    const back = restoreSection(lone, story, placeOf(doc, 'story'))!;
    expect(back.sections.map((s) => s.id)).toEqual(['hero', 'story', 'footer']);
  });
});

describe('the section menu', () => {
  it('offers no copy of a once-only section (the guests’ gallery, the RSVP), but of others', async () => {
    const draft = fixture();
    const entry = CATALOG.find((c) => c.type === 'live_gallery')!;
    const gallery = newSection(entry, draft, manifest, defaults);
    draft.sections.splice(draft.sections.length - 1, 0, gallery);
    shell(draft);

    fireEvent.click(row(e.names.live_gallery));
    expect(await menuItem(e.sectionMenu.delete)).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: e.sectionMenu.duplicate })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.click(row(e.names.rsvp));
    expect(await menuItem(e.sectionMenu.delete)).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: e.sectionMenu.duplicate })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.click(row(e.names.faq));
    expect(await menuItem(e.sectionMenu.duplicate)).toBeTruthy();
  });
});

describe('a hidden section in the rail', () => {
  it('is marked (dimmed icon, a crossed eye for the 64px rail) and its tooltip says so', () => {
    const draft = fixture();
    draft.sections.find((s) => s.type === 'faq')!.enabled = false;
    render(providers(draft, <Rail />));
    const faq = row(e.names.faq);
    expect(faq.getAttribute('title')).toBe(`${e.names.faq} · ${e.rail.hidden}`);
    expect(within(faq).getByTestId('rail-hidden-mark')).toBeTruthy();
    const gifts = row(e.names.gifts);
    expect(gifts.getAttribute('title')).toBe(e.names.gifts);
    expect(within(gifts).queryByTestId('rail-hidden-mark')).toBeNull();
  });
});

describe('a phone', () => {
  it('shows the section chosen on the form when it switches to the preview', async () => {
    wide = false;
    shell();
    const tabs = screen.getByRole('navigation', { name: e.mobileTabs.label });
    fireEvent.click(within(tabs).getByRole('button', { name: e.mobileTabs.edit }));
    const sheet = await screen.findByRole('dialog', { name: e.sectionsSheet });
    fireEvent.click(within(sheet).getByRole('button', { name: e.names.rsvp }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: e.sectionsSheet })).toBeNull());
    reveal.mockClear();

    fireEvent.click(within(tabs).getByRole('button', { name: e.mobileTabs.preview }));
    const index = fixture().sections.findIndex((s) => s.type === 'rsvp');
    await waitFor(() => expect(reveal).toHaveBeenCalledWith(`sections.${index}`));

    // back and forth with nothing new chosen: the preview stays where the host left it
    reveal.mockClear();
    fireEvent.click(within(tabs).getByRole('button', { name: e.mobileTabs.edit }));
    fireEvent.keyDown(await screen.findByRole('dialog', { name: e.sectionsSheet }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: e.sectionsSheet })).toBeNull());
    fireEvent.click(within(tabs).getByRole('button', { name: e.mobileTabs.preview }));
    await act(async () => {});
    expect(reveal).not.toHaveBeenCalled();
  });

  it('Escape during a keyboard move in the sheet cancels the move and leaves the sheet open', async () => {
    wide = false;
    shell();
    const tabs = screen.getByRole('navigation', { name: e.mobileTabs.label });
    fireEvent.click(within(tabs).getByRole('button', { name: e.mobileTabs.edit }));
    const sheet = await screen.findByRole('dialog', { name: e.sectionsSheet });
    const grip = within(sheet).getByRole('button', {
      name: fmt(e.rail.drag, { name: e.names.countdown }),
    });
    grip.focus();
    fireEvent.keyDown(grip, { key: ' ', code: 'Space' });
    await waitFor(() => expect(grip.getAttribute('aria-pressed')).toBe('true'));
    // (the keyboard sensor listens from the next tick on)
    await act(() => new Promise((r) => setTimeout(r, 0)));
    fireEvent.keyDown(grip, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(grip.getAttribute('aria-pressed')).toBeNull());
    expect(screen.getByRole('dialog', { name: e.sectionsSheet })).toBeTruthy();

    // no move going on: Escape closes the sheet as before
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', code: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: e.sectionsSheet })).toBeNull());
  });

  // council r99-n1: the sheet opens from the bar without a Radix trigger, and gave the focus to <body>
  it.each(['escape', 'close'] as const)(
    'the sheet gives the focus back to the bar’s button that opened it (%s)',
    async (how) => {
      wide = false;
      shell();
      const tabs = screen.getByRole('navigation', { name: e.mobileTabs.label });
      const design = within(tabs).getByRole('button', { name: e.mobileTabs.design });
      design.focus();
      fireEvent.click(design);
      const sheet = await screen.findByRole('dialog', { name: e.sectionsSheet });
      await act(() => new Promise((r) => setTimeout(r, 0)));
      if (how === 'escape') fireEvent.keyDown(document.activeElement ?? sheet, { key: 'Escape' });
      else fireEvent.click(within(sheet).getByRole('button', { name: he.common.close }));
      await waitFor(() => expect(screen.queryByRole('dialog', { name: e.sectionsSheet })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(design));
    },
  );

  it('a section chosen in the sheet with the keyboard takes the focus on to its form', async () => {
    wide = false;
    shell();
    const tabs = screen.getByRole('navigation', { name: e.mobileTabs.label });
    const edit = within(tabs).getByRole('button', { name: e.mobileTabs.edit });
    edit.focus();
    fireEvent.click(edit);
    const sheet = await screen.findByRole('dialog', { name: e.sectionsSheet });
    await act(() => new Promise((r) => setTimeout(r, 0)));
    // Enter on the row: a click with no pointer (detail 0)
    fireEvent.click(within(sheet).getByRole('button', { name: e.names.rsvp }), { detail: 0 });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: e.sectionsSheet })).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe('editor-form'));
    // and stays there (the sheet, closing, doesn't take it back to the bar)
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(document.activeElement?.id).toBe('editor-form');
  });

  it('the top bar names the draft in one word (the long badge text only from 640px)', () => {
    wide = false;
    shell();
    const bar = screen.getByRole('banner');
    expect(within(bar).getByText(he.editor.statusShort.draft).className).toContain('sm:hidden');
    expect(within(bar).getByText(he.status.draft).className).toContain('max-sm:hidden');
  });
});

describe('a row dragged in the list', () => {
  const rect = (top: number, height: number) => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 100,
    width: 100,
  });
  const args = (y: number) =>
    ({
      transform: { x: 30, y, scaleX: 1, scaleY: 1 },
      draggingNodeRect: rect(100, 44),
      scrollableAncestorRects: [rect(50, 463)],
    }) as unknown as Parameters<typeof restrictToList>[0];

  it('moves up and down only, and stays inside the visible list (its offset can’t grow the scroll area)', () => {
    expect(restrictToList(args(200))).toMatchObject({ x: 0, y: 200 });
    // held below the list's bottom edge (513): its bottom stays at the edge
    expect(restrictToList(args(450))).toMatchObject({ x: 0, y: 513 - 144 });
    // and above its top
    expect(restrictToList(args(-90))).toMatchObject({ x: 0, y: -50 });
  });
});
