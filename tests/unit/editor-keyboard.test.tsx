// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { EditorShell } from '@/features/invitations/editor/EditorShell';
import { EditorProvider } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The editor with a keyboard (m99-d2): the form is the page's main landmark, named by the section it
// shows, with a skip link to it; a section chosen in the rail with Enter takes the keyboard to its form
// (before, some 37 Tab presses away). And `?publish=1` leaves the address for good (null history state).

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
vi.mock('@/features/invitations/app/HelpFor', () => ({ HelpFor: () => null }));
vi.mock('@/features/invitations/editor/Canvas', () => ({ Canvas: () => null }));
vi.mock('@/features/invitations/editor/preview/usePreviewChannel', () => ({
  usePreviewChannel: () => ({
    highlight: () => {},
    replay: () => {},
    play: () => {},
    reveal: () => {},
    revealPin: () => {},
  }),
}));

const he = dictFor('he');
const ID = '99999999-9999-4999-8999-999999999999';
const UPDATED = '2026-12-13T10:00:00.000001+00:00';
const fixture = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(fixture().templateId);

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: query.includes('min-width: 1024px'),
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
  api.mockReset();
  api.mockImplementation(async (url: string) =>
    url.startsWith('/api/invitations/slug?')
      ? { status: 200, ok: true, body: { ok: true, valid: true, available: true } }
      : { status: 200, ok: true, body: { ok: true, draft: fixture(), updatedAt: UPDATED } },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function editor() {
  const draft = fixture();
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
          >
            <EditorShell initialDoc={draft} initialUpdatedAt={UPDATED} />
          </EditorProvider>
        </HintProvider>
      </ToastProvider>
    </UiProvider>,
  );
}

const frame = () => act(() => new Promise((r) => requestAnimationFrame(() => r(undefined))));

describe('the editor with a keyboard', () => {
  it('the form is the main landmark, named by its section, and the skip link leads to it', () => {
    editor();
    const main = screen.getByRole('main');
    expect(main.getAttribute('aria-labelledby')).toBeTruthy();
    expect(document.getElementById(main.getAttribute('aria-labelledby')!)!.tagName).toBe('H2');
    const skip = screen.getByRole('link', { name: he.shell.skipToContent });
    expect(skip.getAttribute('href')).toBe(`#${main.id}`);
    expect(main.tabIndex).toBe(-1);
  });

  it('a rail row chosen with Enter (no pointer) takes the keyboard to that section’s form', async () => {
    editor();
    const rail = screen.getByRole('complementary', { name: he.editor.rail.label });
    const row = within(rail).getByRole('button', { name: he.editor.names.cover });
    row.focus();
    // a button pressed with Enter or Space: a click with no pointer (detail 0)
    fireEvent.click(row, { detail: 0 });
    await frame();
    const main = screen.getByRole('main', { name: he.editor.names.cover });
    expect(document.activeElement).toBe(main);
  });

  it('a row clicked with the mouse leaves the focus on the row', async () => {
    editor();
    const rail = screen.getByRole('complementary', { name: he.editor.rail.label });
    const row = within(rail).getByRole('button', { name: he.editor.names.cover });
    row.focus();
    fireEvent.click(row, { detail: 1 });
    await frame();
    expect(document.activeElement).toBe(row);
  });
});

describe('?publish=1 (the list’s and the event home’s "publish")', () => {
  it('opens the publish window and leaves the address with a null history state', async () => {
    window.history.replaceState({ __NA: true, keep: 1 }, '', `/app/invitations/${ID}/edit?publish=1`);
    const replace = vi.spyOn(window.history, 'replaceState');
    editor();
    expect(await screen.findByRole('dialog', { name: he.editor.publishDialog.title })).toBeTruthy();
    expect(replace).toHaveBeenCalledWith(null, '', `/app/invitations/${ID}/edit`);
    replace.mockRestore();
  });
});
