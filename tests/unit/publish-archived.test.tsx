// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

// An invitation in the archive, in the editor (council #22): the top bar says "archived", not "not
// published yet"; the publish window says publishing brings it back; and at the plan's limit it says
// why and offers a bigger plan — not "publishing failed, try again" (the server answered a 500 before).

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

const he = dictFor('he');
const p = he.editor.publishDialog;
const ID = '22222222-2222-4222-8222-222222222222';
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
  api.mockImplementation(async (url: string, init: { method?: string } = {}) => {
    const method = init.method ?? 'GET';
    // the plan is full: publishing would make it one more active invitation
    if (url.endsWith('/publish') && method === 'POST')
      return { status: 402, ok: false, body: { ok: false, code: 'plan_limit', limit: 1 } };
    if (method === 'PATCH') return { status: 200, ok: true, body: { ok: true, updatedAt: 'saved' } };
    return { status: 200, ok: true, body: { ok: true, draft: fixture(), updatedAt: UPDATED } };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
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
              status: 'archived',
              version: 1,
              publishedAt: UPDATED,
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

describe('an archived invitation in the editor', () => {
  it('the top bar says it is in the archive, not "not published yet"', () => {
    editor();
    const bar = screen.getByRole('banner');
    expect(within(bar).getByText(he.status.archived)).toBeTruthy();
    expect(within(bar).queryByText(he.status.draft)).toBeNull();
  });

  it('publishing says it brings it back, and at the plan’s limit says why (not "try again")', async () => {
    editor();
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: he.editor.publish }));
    const dialog = await screen.findByRole('dialog', { name: p.title });
    expect(within(dialog).getByTestId('publish-archived').textContent).toBe(p.fromArchive);
    fireEvent.click(within(dialog).getByRole('button', { name: p.publish }));
    const refused = await within(dialog).findByTestId('premium-needed');
    expect(refused.textContent).toContain(he.billing.upgrade.planLimitTitle);
    expect(refused.textContent).toContain('בחבילה שלכם אפשר הזמנה פעילה אחת בו־זמנית');
    expect(within(refused).getByRole('link', { name: he.billing.upgrade.cta }).getAttribute('href')).toBe(
      '/app/billing',
    );
    await waitFor(() => expect(within(dialog).queryByText(p.failed)).toBeNull());
  });
});
