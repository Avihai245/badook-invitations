// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { L10nField, useFocusRequest } from '@/features/invitations/editor/fields/fields';
import { EditorProvider, useEditor } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { UiProvider } from '@/lib/i18n/provider';

// A click on a text in the preview focuses its field in the form (useFocusRequest), so that typing goes
// there. On an invitation in two languages the field's language tabs come before its box (beside the
// label): the focus landed on the "עברית" tab and the typing went nowhere (council #33, m33-d1).

const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(doc().templateId);

/** A form with the hero's opening line, and a stand-in for the preview's click on that line. */
function Form({ path }: { path: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusRequest(ref);
  const { doc: current, select } = useEditor();
  const hero = current.sections.find((s) => s.type === 'hero')!;
  return (
    <div ref={ref}>
      <L10nField path={path} label="שורת פתיחה" />
      <button type="button" onClick={() => select({ kind: 'section', id: hero.id }, path)}>
        clicked in the preview
      </button>
    </div>
  );
}

function editor(initial: InvitationDocument, form: ReactNode) {
  return render(
    <UiProvider locale="he">
      <EditorProvider
        initialDoc={initial}
        initialMeta={{
          id: '33333333-3333-4333-8333-333333333333',
          slug: initial.share.slug,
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
        {form}
      </EditorProvider>
    </UiProvider>,
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom has no CSS.escape (the field paths are letters, digits and dots)
  if (typeof CSS === 'undefined') vi.stubGlobal('CSS', { escape: (s: string) => s });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe('a text clicked in the preview', () => {
  it('in two languages: the focus is in the text box, not on the language tab beside its label', async () => {
    const d = doc();
    expect(d.locales).toEqual(['he', 'en']);
    const path = `sections.${d.sections.findIndex((s) => s.type === 'hero')}.data.eyebrow`;
    editor(d, <Form path={path} />);
    // the tabs are there, and come first
    const tabs = screen.getAllByRole('radio');
    expect(tabs.length).toBe(2);
    const box = screen.getByRole('textbox');
    expect(tabs[0]!.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'clicked in the preview' }));
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('in one language: the text box too', async () => {
    const d = doc();
    d.locales = ['he'];
    d.defaultLocale = 'he';
    const path = `sections.${d.sections.findIndex((s) => s.type === 'hero')}.data.eyebrow`;
    editor(d, <Form path={path} />);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'clicked in the preview' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox')));
  });
});
