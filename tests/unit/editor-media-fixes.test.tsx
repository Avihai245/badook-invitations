// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { HeroMediaField } from '@/features/invitations/editor/fields/media';
import { EditorProvider } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// The main screen's background (council #25): Enter in the video-link window checks the link as "Save"
// does (the app's message; a link without https is taken), and the design's background names are in
// the UI's language, not the invitation's.

vi.mock('@/features/invitations/app/api', () => ({ hostApi: vi.fn(), loginUrl: () => '/login' }));

const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(doc().templateId);
const heroPath = () => `sections.${doc().sections.findIndex((s) => s.type === 'hero')}.data.media`;

function field(ui: 'he' | 'en') {
  const d = doc();
  return render(
    <UiProvider locale={ui}>
      <EditorProvider
        initialDoc={d}
        initialMeta={{
          id: '25252525-2525-4252-8252-252525252525',
          slug: d.share.slug,
          status: 'draft',
          version: 0,
          publishedAt: null,
          unpublishedChanges: false,
        }}
        template={manifest}
        defaults={defaults}
        bases={{ templateMedia: '', uploads: '' }}
        publicBaseUrl="https://badook.test"
        // the invitation is edited in Hebrew
        initialLocale="he"
      >
        <HeroMediaField path={heroPath()} label="רקע" />
      </EditorProvider>
    </UiProvider>,
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  if (typeof CSS === 'undefined') vi.stubGlobal('CSS', { escape: (s: string) => s });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('the video-link window', () => {
  const u = dictFor('he').editor.upload;
  async function open() {
    field('he');
    fireEvent.click(screen.getByRole('button', { name: u.videoLink }));
    const dialog = await screen.findByRole('dialog', { name: u.videoLinkTitle });
    const input = within(dialog).getByRole('textbox', { name: u.videoLinkLabel });
    const enter = (value: string) => {
      fireEvent.change(input, { target: { value } });
      // Enter (a phone's "Go"): the form's own submission, with whatever checks it runs
      input.closest('form')!.requestSubmit();
    };
    return { dialog, enter };
  }

  it('Enter on something that isn’t a link shows the app’s message (not the browser’s)', async () => {
    const { dialog, enter } = await open();
    enter('not a url');
    expect(await within(dialog).findByText(u.videoLinkInvalid)).toBeTruthy();
  });

  it('Enter takes a YouTube link without https, as "Save" does', async () => {
    const { dialog, enter } = await open();
    enter('youtube.com/watch?v=dQw4w9WgXcQ');
    // saving: the button waits for the video's still
    await waitFor(() =>
      expect(
        within(dialog)
          .getByRole('button', { name: dictFor('he').common.save })
          .hasAttribute('disabled'),
      ).toBe(true),
    );
    expect(within(dialog).queryByText(u.videoLinkInvalid)).toBeNull();
  });
});

describe('the design’s backgrounds', () => {
  it('are named in the UI’s language (English UI, invitation edited in Hebrew)', () => {
    const option = manifest.hero.options[0]!;
    expect(option.name.he && option.name.en && option.name.he !== option.name.en).toBeTruthy();
    field('en');
    expect(screen.getByRole('button', { name: option.name.en })).toBeTruthy();
    expect(screen.queryByRole('button', { name: option.name.he })).toBeNull();
  });
});
