// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Drawer, TOAST_BOTTOM, ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { EditorShell } from '@/features/invitations/editor/EditorShell';
import { EditorProvider, type InvitationMeta } from '@/features/invitations/editor/state/EditorProvider';
import type { HistoryEntry } from '@/features/invitations/lib/versions';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The editor's versions drawer and autosave (council #32): the "unpublished changes" badge follows a
// restore (the live version brought back takes it away, the next edit brings it back), the drawer gives
// the focus back to the button that opened it (the top bar's, or the ⋯ menu's on a phone), the restore
// confirm points at the top bar's undo rather than its own cancel, and on a phone the toasts keep clear
// of the tab bar at the bottom.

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
const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/features/invitations/app/api', () => ({ hostApi: api, loginUrl: () => '/login' }));
// not what is tested here: the help bubbles, the preview, the section list
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));
vi.mock('@/features/invitations/editor/Canvas', () => ({ Canvas: () => null }));
vi.mock('@/features/invitations/editor/Rail', () => ({ Rail: () => null }));
vi.mock('@/features/invitations/editor/SectionsSheet', () => ({ SectionsSheet: () => null }));
vi.mock('@/features/invitations/editor/preview/usePreviewChannel', () => ({
  usePreviewChannel: () => ({
    highlight: () => {},
    replay: () => {},
    play: () => {},
    reveal: () => {},
    revealPin: () => {},
  }),
}));
// the form: one edit, as a keystroke in a field would make it
vi.mock('@/features/invitations/editor/FormPanel', async () => {
  const { useEditor } = await import('@/features/invitations/editor/state/EditorProvider');
  return {
    FormPanel: () => {
      const { apply } = useEditor();
      return (
        <button
          type="button"
          onClick={() =>
            apply((d) => ({
              ...d,
              event: { ...d.event, startTime: d.event.startTime === '20:30' ? '21:00' : '20:30' },
            }))
          }
        >
          edit
        </button>
      );
    },
  };
});

const he = dictFor('he');
const en = dictFor('en');
const ID = '22222222-2222-4222-8222-222222222222';
const UPDATED = '2026-12-13T10:00:00.000001+00:00';
const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(doc().templateId);

/** The live version (publish 1) and an autosave after it. */
const ENTRIES: HistoryEntry[] = [
  {
    id: 8,
    kind: 'save',
    version: null,
    reason: 'autosave',
    templateId: doc().templateId,
    createdAt: UPDATED,
  },
  { id: 7, kind: 'publish', version: 1, reason: null, templateId: doc().templateId, createdAt: UPDATED },
];

let restoreAnswer: Record<string, unknown>;
let saves: number;

function stubBrowser(desktop: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query.includes('min-width: 1024px') ? desktop : false,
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
}

beforeEach(() => {
  saves = 0;
  restoreAnswer = { ok: true, draft: doc(), updatedAt: 'restored', unpublishedChanges: false };
  api.mockReset();
  api.mockImplementation(async (url: string, init: { method?: string } = {}) => {
    const method = init.method ?? 'GET';
    if (url.endsWith('/history'))
      return { status: 200, ok: true, body: { ok: true, entries: ENTRIES, keep: { days: 90, max: 60 } } };
    if (url.endsWith('/restore')) return { status: 200, ok: true, body: restoreAnswer };
    if (method === 'PATCH')
      return { status: 200, ok: true, body: { ok: true, updatedAt: `saved-${++saves}` } };
    // the catch-up on arrival: nothing newer than what the page was opened with
    return { status: 200, ok: true, body: { ok: true, draft: doc(), updatedAt: UPDATED } };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('style');
});

function Providers({ children }: { children: ReactNode }) {
  return (
    <UiProvider locale="he">
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>{children}</HintProvider>
      </ToastProvider>
    </UiProvider>
  );
}

function editor(meta: Partial<InvitationMeta> = {}, { desktop = true } = {}) {
  stubBrowser(desktop);
  const draft = doc();
  // a published invitation whose draft has changed since
  draft.event = { ...draft.event, startTime: '20:30' };
  return render(
    <Providers>
      <EditorProvider
        initialDoc={draft}
        initialMeta={{
          id: ID,
          slug: draft.share.slug,
          status: 'published',
          version: 1,
          publishedAt: UPDATED,
          unpublishedChanges: true,
          ...meta,
        }}
        template={manifest}
        defaults={defaults}
        bases={{ templateMedia: '', uploads: '' }}
        publicBaseUrl="https://badook.test"
        initialLocale="he"
      >
        <EditorShell initialDoc={draft} initialUpdatedAt={UPDATED} />
      </EditorProvider>
    </Providers>,
  );
}

const badge = () => screen.queryByText(he.editor.unpublishedChanges);
const versionsButton = () => screen.getByRole('button', { name: he.editor.versions });

/** Opens the drawer from `opener` as the keyboard would (the button has the focus). */
async function openVersions(opener: HTMLElement) {
  opener.focus();
  fireEvent.click(opener);
  return screen.findByRole('dialog', { name: he.studio.history.title });
}

describe('the unpublished-changes badge after a restore (m32-d0)', () => {
  it('goes when the live version comes back, and comes back with the next edit', async () => {
    editor();
    expect(badge()).not.toBeNull();
    const drawer = await openVersions(versionsButton());
    const rows = await within(drawer).findAllByTestId('history-entry');
    const live = rows.find((r) => r.dataset.kind === 'publish')!;
    fireEvent.click(within(live).getByRole('button', { name: he.studio.history.restore }));
    const confirm = await screen.findByRole('dialog', { name: /לשחזר את/ });
    fireEvent.click(within(confirm).getByRole('button', { name: he.studio.history.restore }));

    await waitFor(() => expect(badge()).toBeNull());
    expect(api).toHaveBeenCalledWith(`/api/invitations/${ID}/history/7/restore`, { method: 'POST' });
    // the restore is the draft's baseline: nothing is saved again on its account
    expect(saves).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'edit' }));
    await waitFor(() => expect(badge()).not.toBeNull(), { timeout: 3000 });
    expect(saves).toBe(1);
  });

  it('comes when another version replaces a draft that was the live one', async () => {
    restoreAnswer = { ...restoreAnswer, unpublishedChanges: true };
    editor({ unpublishedChanges: false });
    expect(badge()).toBeNull();
    const drawer = await openVersions(versionsButton());
    const rows = await within(drawer).findAllByTestId('history-entry');
    const save = rows.find((r) => r.dataset.kind === 'save')!;
    fireEvent.click(within(save).getByRole('button', { name: he.studio.history.restore }));
    const confirm = await screen.findByRole('dialog', { name: /לשחזר את/ });
    fireEvent.click(within(confirm).getByRole('button', { name: he.studio.history.restore }));
    await waitFor(() => expect(badge()).not.toBeNull());
  });

  it('stays as it was when the server could not tell', async () => {
    restoreAnswer = { ok: true, draft: doc(), updatedAt: 'restored' };
    editor();
    const drawer = await openVersions(versionsButton());
    const rows = await within(drawer).findAllByTestId('history-entry');
    fireEvent.click(within(rows[1]!).getByRole('button', { name: he.studio.history.restore }));
    const confirm = await screen.findByRole('dialog', { name: /לשחזר את/ });
    fireEvent.click(within(confirm).getByRole('button', { name: he.studio.history.restore }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: he.studio.history.title })).toBeNull());
    expect(badge()).not.toBeNull();
  });
});

describe('the focus when the versions drawer closes (m32-d1)', () => {
  it('goes back to "versions" after Escape, the X, and a restore', async () => {
    editor();
    const button = versionsButton();

    await openVersions(button);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));

    const drawer = await openVersions(button);
    fireEvent.click(within(drawer).getByRole('button', { name: he.common.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));

    const again = await openVersions(button);
    const rows = await within(again).findAllByTestId('history-entry');
    fireEvent.click(within(rows[1]!).getByRole('button', { name: he.studio.history.restore }));
    const confirm = await screen.findByRole('dialog', { name: /לשחזר את/ });
    fireEvent.click(within(confirm).getByRole('button', { name: he.studio.history.restore }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: he.studio.history.title })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it('a cancelled restore gives it back to the entry’s "restore"', async () => {
    editor();
    const drawer = await openVersions(versionsButton());
    const rows = await within(drawer).findAllByTestId('history-entry');
    const restore = within(rows[0]!).getByRole('button', { name: he.studio.history.restore });
    restore.focus();
    fireEvent.click(restore);
    const confirm = await screen.findByRole('dialog', { name: /לשחזר את/ });
    fireEvent.click(within(confirm).getByRole('button', { name: he.common.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /לשחזר את/ })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(restore));
  });

  it('on a phone: back to the ⋯ menu’s button it was opened from', async () => {
    editor({}, { desktop: false });
    const more = screen.getByRole('button', { name: he.editor.moreActions });
    more.focus();
    fireEvent.keyDown(more, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: he.editor.versions }));
    await screen.findByRole('dialog', { name: he.studio.history.title });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(more));
  });
});

describe('Drawer: returnFocus', () => {
  function Opened({ withReturn }: { withReturn: boolean }) {
    const [open, setOpen] = useState(false);
    const opener = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button ref={opener} type="button" onClick={() => setOpen(true)}>
          open
        </button>
        {open ? (
          <Drawer
            open
            onOpenChange={(o) => !o && setOpen(false)}
            returnFocus={withReturn ? opener : undefined}
            title="Drawer"
            closeLabel="close"
          >
            <button type="button">inside</button>
          </Drawer>
        ) : null}
      </>
    );
  }

  it('a drawer opened from outside gives the focus back to its opener when it closes', async () => {
    render(
      <Providers>
        <Opened withReturn />
      </Providers>,
    );
    const opener = screen.getByRole('button', { name: 'open' });
    opener.focus();
    fireEvent.click(opener);
    const drawer = await screen.findByRole('dialog', { name: 'Drawer' });
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('without it (no trigger either), the focus is lost: what returnFocus is for', async () => {
    render(
      <Providers>
        <Opened withReturn={false} />
      </Providers>,
    );
    const opener = screen.getByRole('button', { name: 'open' });
    opener.focus();
    fireEvent.click(opener);
    await screen.findByRole('dialog', { name: 'Drawer' });
    fireEvent.click(screen.getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).not.toBe(opener);
  });
});

describe('the restore confirm (m32-d2)', () => {
  it('points at the top bar’s undo, not at the dialog’s own "cancel"', () => {
    const body = he.studio.history.restoreBody;
    expect(he.common.cancel).toBe('ביטול');
    // no "cancel right away with 'ביטול'" next to a button called ביטול
    expect(body).not.toMatch(/לבטל מיד עם "ביטול"/);
    expect(body).toContain('אחרי השחזור');
    expect(body).toContain(`"${he.editor.undo}" שבסרגל העליון`);
    expect(en.studio.history.restoreBody).toContain(`“${en.editor.undo}” arrow in the top bar`);
  });
});

describe('toasts and the phone’s tab bar (m32-d3)', () => {
  const offset = () => document.documentElement.style.getPropertyValue(TOAST_BOTTOM);

  it('the viewport sits at the offset the screen sets (none by default)', () => {
    render(<Providers>{null}</Providers>);
    const viewport = document.querySelector('ol')!;
    expect(viewport.className).toContain(`bottom-[var(${TOAST_BOTTOM},0px)]`);
    expect(viewport.className).not.toMatch(/(^|\s)bottom-0(\s|$)/);
  });

  it('the editor lifts the toasts above its tab bar on a phone, and only while it is open', () => {
    const view = editor({}, { desktop: false });
    expect(offset()).toBe('3.5rem');
    view.unmount();
    expect(offset()).toBe('');
  });

  it('a wide screen has no tab bar: the toasts stay at the bottom', () => {
    editor({}, { desktop: true });
    expect(offset()).toBe('');
  });
});
