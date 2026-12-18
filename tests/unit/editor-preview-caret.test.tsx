// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InvitationDocument } from '@/features/invitations/contracts/types';
import { L10nField, useFocusRequest } from '@/features/invitations/editor/fields/fields';
import { PreviewFrame } from '@/features/invitations/editor/preview/PreviewFrame.client';
import {
  caretAt,
  caretInField,
  PREVIEW_CHANNEL,
  type PreviewCaret,
} from '@/features/invitations/editor/preview/protocol';
import { usePreviewChannel } from '@/features/invitations/editor/preview/usePreviewChannel';
import { EditorProvider, useEditor } from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { UiProvider } from '@/lib/i18n/provider';

// A click on a text in the preview focuses its box in the form; the caret lands where the click was,
// as in any text box (council #33, r33-n0). It landed at the start of a multi-line text — typing went
// in before the text, Delete took its first letters.

const doc = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(doc().templateId);
const STORY = `sections.${doc().sections.findIndex((s) => s.id === 'story')}.data.body`;
const BODY = doc().sections.find((s) => s.id === 'story')!.data as { body: { he: string } };
const STORY_HE = BODY.body.he;

/** A form with one text, and a stand-in for the preview's click on it. */
function Form({ path, multiline, caret }: { path: string; multiline?: boolean; caret?: PreviewCaret }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusRequest(ref);
  const { doc: current, select } = useEditor();
  const hero = current.sections.find((s) => s.type === 'hero')!;
  return (
    <div ref={ref}>
      <L10nField path={path} label="טקסט" multiline={multiline} />
      <button type="button" onClick={() => select({ kind: 'section', id: hero.id }, path, caret)}>
        clicked in the preview
      </button>
    </div>
  );
}

function editor(form: ReactNode) {
  const initial = doc();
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

async function clickInPreview() {
  const box = screen.getByRole('textbox') as HTMLTextAreaElement | HTMLInputElement;
  fireEvent.click(screen.getByRole('button', { name: 'clicked in the preview' }));
  await waitFor(() => expect(document.activeElement).toBe(box));
  return box;
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom has no CSS.escape (the field paths are letters, digits and dots)
  if (typeof CSS === 'undefined') vi.stubGlobal('CSS', { escape: (s: string) => s });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
  delete (document as { caretRangeFromPoint?: unknown }).caretRangeFromPoint;
});

describe('the form’s box, after a click on its text in the preview', () => {
  it('a text of several lines: the caret where the click was, not at its start', async () => {
    const at = STORY_HE.indexOf('שני כלבים');
    editor(<Form path={STORY} multiline caret={{ offset: at, text: STORY_HE }} />);
    const box = await clickInPreview();
    expect(box.tagName).toBe('TEXTAREA');
    expect([box.selectionStart, box.selectionEnd]).toEqual([at, at]);
  });

  it('the page lays out the lines its own way: still the same letter', async () => {
    // the preview's text without the line breaks (a <br> has no character of its own)
    const shown = STORY_HE.replace(/\n/g, '');
    const at = shown.indexOf('הגיע הזמן');
    editor(<Form path={STORY} multiline caret={{ offset: at, text: shown }} />);
    const box = await clickInPreview();
    // right before "הגיע", after the line break the box has there
    expect(box.selectionStart).toBe(STORY_HE.indexOf('הגיע הזמן'));
  });

  it('a text the preview shows otherwise (a {date} filled in, another language): the end', async () => {
    editor(<Form path={STORY} multiline caret={{ offset: 4, text: 'ב־17 ביוני 2027' }} />);
    const box = await clickInPreview();
    expect(box.selectionStart).toBe(STORY_HE.length);
  });

  it('no place to go by (a jump from the publish list): the end of the text', async () => {
    editor(<Form path={STORY} multiline />);
    const box = await clickInPreview();
    expect([box.selectionStart, box.selectionEnd]).toEqual([STORY_HE.length, STORY_HE.length]);
  });

  it('a one-line text too', async () => {
    const hero = `sections.${doc().sections.findIndex((s) => s.type === 'hero')}.data.eyebrow`;
    const value = (doc().sections[0]!.data as { eyebrow: { he: string } }).eyebrow.he;
    editor(<Form path={hero} caret={{ offset: 2, text: value }} />);
    const box = await clickInPreview();
    expect(box.tagName).toBe('INPUT');
    expect(box.selectionStart).toBe(2);
  });
});

describe('caretInField', () => {
  it('the same text: the same place', () => {
    expect(caretInField('מחכים לראותכם', 'מחכים לראותכם', 6)).toBe(6);
    expect(caretInField('מחכים לראותכם', 'מחכים לראותכם', 0)).toBe(0);
    expect(caretInField('מחכים לראותכם', 'מחכים לראותכם', 13)).toBe(13);
  });

  it('spaces and line breaks laid out otherwise: the same letter', () => {
    // before the space / after it
    expect(caretInField('a\nb', 'a b', 1)).toBe(1);
    expect(caretInField('a\nb', 'a b', 2)).toBe(2);
    expect(caretInField('a\n\nb c', 'ab c', 1)).toBe(3);
    expect(caretInField('  a b', 'a b', 0)).toBe(2);
  });

  it('a text that reads otherwise, or a nonsense offset: the end', () => {
    expect(caretInField('{date} בערב', '17.6 בערב', 3)).toBe('{date} בערב'.length);
    expect(caretInField('abc', 'abc', Number.NaN)).toBe(3);
    expect(caretInField('abc', 'abc', 99)).toBe(3);
    expect(caretInField('', '', 0)).toBe(0);
  });
});

describe('caretAt (in the preview)', () => {
  function line() {
    const p = document.createElement('p');
    p.setAttribute('data-edit-path', 'sections.10.data.closingLine');
    p.append('מחכים ', Object.assign(document.createElement('b'), { textContent: 'ל' }), 'ראותכם');
    document.body.append(p);
    return p;
  }

  it('the offset of the click in the element’s text', () => {
    const p = line();
    const last = p.lastChild!;
    document.caretPositionFromPoint = () => ({ offsetNode: last, offset: 2 }) as unknown as CaretPosition;
    expect(caretAt(p, 10, 10)).toEqual({ offset: 9, text: 'מחכים לראותכם' });
    p.remove();
  });

  it('browsers with only caretRangeFromPoint', () => {
    const p = line();
    document.caretRangeFromPoint = () => {
      const r = document.createRange();
      r.setStart(p.firstChild!, 3);
      return r;
    };
    expect(caretAt(p, 10, 10)).toEqual({ offset: 3, text: 'מחכים לראותכם' });
    p.remove();
  });

  it('off the element’s text, or no way to tell: nothing', () => {
    const p = line();
    const other = document.createTextNode('else');
    document.body.append(other);
    document.caretPositionFromPoint = () => ({ offsetNode: other, offset: 1 }) as unknown as CaretPosition;
    expect(caretAt(p, 10, 10)).toBeNull();
    delete (document as { caretPositionFromPoint?: unknown }).caretPositionFromPoint;
    expect(caretAt(p, 10, 10)).toBeNull();
    p.remove();
    other.remove();
  });
});

describe('the click travels from the preview to the editor', () => {
  it('the frame sends where in the text the click was', () => {
    const post = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    render(
      <>
        <PreviewFrame
          template={manifest}
          brand="Badook"
          bases={{ templateMedia: '', uploads: '' }}
          publicBaseUrl="https://badook.test"
        />
        <p data-edit-path="sections.10.data.closingLine">מחכים לראותכם</p>
      </>,
    );
    const p = screen.getByText('מחכים לראותכם');
    document.caretPositionFromPoint = () =>
      ({ offsetNode: p.firstChild!, offset: 6 }) as unknown as CaretPosition;
    fireEvent.click(p, { clientX: 20, clientY: 20 });
    expect(post).toHaveBeenLastCalledWith(
      {
        type: 'select',
        path: 'sections.10.data.closingLine',
        caret: { offset: 6, text: 'מחכים לראותכם' },
        channel: PREVIEW_CHANNEL,
      },
      window.location.origin,
    );
  });

  it('the editor hands it on with the selection', () => {
    const onSelect = vi.fn();
    const frame = document.createElement('iframe');
    document.body.append(frame);
    function Channel() {
      const ref = useRef<HTMLIFrameElement | null>(frame);
      usePreviewChannel(ref, { doc: null, locale: 'he', onSelect });
      return null;
    }
    render(<Channel />);
    const send = (data: unknown) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', { data, origin: window.location.origin, source: frame.contentWindow }),
        );
      });
    send({ channel: PREVIEW_CHANNEL, type: 'select', path: 'p', caret: { offset: 3, text: 'abcd' } });
    expect(onSelect).toHaveBeenLastCalledWith('p', false, { offset: 3, text: 'abcd' });
    // anything else in its place is left out
    send({ channel: PREVIEW_CHANNEL, type: 'select', path: 'p', caret: { offset: '3' } });
    expect(onSelect).toHaveBeenLastCalledWith('p', false, undefined);
    frame.remove();
  });
});
