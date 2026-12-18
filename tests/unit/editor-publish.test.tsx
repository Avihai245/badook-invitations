// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/app';
import { HintProvider } from '@/components/app/Hint';
import type { EventType, InvitationDocument } from '@/features/invitations/contracts/types';
import { validateDocument } from '@/features/invitations/contracts/validate';
import { EditorShell } from '@/features/invitations/editor/EditorShell';
import { typedSlug } from '@/features/invitations/editor/PublishDialog';
import { fieldLabel, issueText, useFocusRequest } from '@/features/invitations/editor/fields/fields';
import {
  EditorProvider,
  useEditor,
  type InvitationMeta,
} from '@/features/invitations/editor/state/EditorProvider';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { dictFor } from '@/lib/i18n/dict';
import { UiProvider } from '@/lib/i18n/provider';

// Publishing from the editor (council #34): on a phone, a row of the publish window opened from the
// preview tab brings up the form with its field (m34-d0); one Escape closes "the invitation is live!"
// (m34-d2); a phone shows that the live invitation is behind the draft (m34-d3); the address and the
// published link are readable on a phone (m34-d4); a couple's first name is "שם 1" in the issues as in
// the form (m34-d5). The real EditorShell, FormPanel and PublishDialog; stand-ins for the preview.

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
const en = dictFor('en');
const p = he.editor.publishDialog;
const ID = '34343434-3434-4343-8343-343434343434';
const UPDATED = '2026-12-13T10:00:00.000001+00:00';
const fixture = () => structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
const { manifest, defaults } = requireTemplate(fixture().templateId);

/** The wedding with its venue's name emptied: publishing is blocked on "שם המקום". */
function withoutVenueName(): InvitationDocument {
  const d = fixture();
  const venues = d.sections.find((s) => s.type === 'venues')!;
  const items = (venues.data as { items: { name: Record<string, string> }[] }).items;
  items[0]!.name = { he: '', en: '' };
  return d;
}

let published: number;
/** what the publish call answers instead of success (a refused address) */
let publishRefusal: { status: number; body: Record<string, unknown> } | null;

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
  // a phone's stylesheet: what is `max-lg:hidden` (the form while the preview shows) isn't rendered
  Element.prototype.checkVisibility = function (this: Element) {
    return desktop || !this.closest('.max-lg\\:hidden');
  };
}

beforeEach(() => {
  published = 0;
  publishRefusal = null;
  Element.prototype.scrollIntoView = vi.fn();
  // jsdom lays nothing out: the form's "back to the top" on another section
  Element.prototype.scrollTo = vi.fn() as unknown as Element['scrollTo'];
  if (typeof CSS === 'undefined' || !CSS.escape)
    vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[:.]/g, '\\$&') });
  api.mockReset();
  api.mockImplementation(async (url: string, init: { method?: string } = {}) => {
    const method = init.method ?? 'GET';
    if (url.startsWith('/api/invitations/slug?'))
      return { status: 200, ok: true, body: { ok: true, valid: true, available: true } };
    if (url.endsWith('/publish') && method === 'POST' && publishRefusal)
      return { ...publishRefusal, ok: false };
    if (url.endsWith('/publish') && method === 'POST')
      return {
        status: 200,
        ok: true,
        body: {
          ok: true,
          slug: fixture().share.slug,
          version: 2 + published++,
          publishedAt: UPDATED,
          updatedAt: 'published',
          warnings: [],
        },
      };
    if (method === 'PATCH') return { status: 200, ok: true, body: { ok: true, updatedAt: 'saved' } };
    // the catch-up on arrival: nothing newer than what the page was opened with
    return { status: 200, ok: true, body: { ok: true, draft: fixture(), updatedAt: UPDATED } };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
  document.documentElement.removeAttribute('style');
  sessionStorage.clear();
});

function Providers({ children, ui = 'he' }: { children: ReactNode; ui?: 'he' | 'en' }) {
  return (
    <UiProvider locale={ui}>
      <ToastProvider label="t" viewportLabel="t" closeLabel="x">
        <HintProvider>{children}</HintProvider>
      </ToastProvider>
    </UiProvider>
  );
}

function editor(
  draft: InvitationDocument,
  meta: Partial<InvitationMeta> = {},
  { desktop = true }: { desktop?: boolean } = {},
) {
  stubBrowser(desktop);
  return render(
    <Providers>
      <EditorProvider
        initialDoc={draft}
        initialMeta={{
          id: ID,
          slug: draft.share.slug,
          status: 'draft',
          version: 0,
          publishedAt: null,
          unpublishedChanges: false,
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

const tabs = () => screen.getByRole('navigation', { name: he.editor.mobileTabs.label });
const tab = (name: string) => within(tabs()).getByRole('button', { name });
const form = () => screen.getByTestId('form-panel');
const toasts = () => document.querySelectorAll('ol > li');
/** The top bar's "publish" (the tab bar has one too, for phones). */
const topbarPublish = (name: string) => within(screen.getByRole('banner')).getByRole('button', { name });

describe('a row of the publish window on a phone, from the preview tab (m34-d0)', () => {
  it('shows the form, with the field in view and focused', async () => {
    editor(withoutVenueName(), {}, { desktop: false });
    fireEvent.click(tab(he.editor.mobileTabs.preview));
    expect(tab(he.editor.mobileTabs.preview).getAttribute('aria-current')).toBe('true');
    expect(form().className).toContain('max-lg:hidden');

    fireEvent.click(tab(he.editor.mobileTabs.publish));
    const dialog = await screen.findByRole('dialog', { name: p.title });
    fireEvent.click(within(dialog).getByRole('button', { name: /צריך למלא את "שם המקום"/ }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // the form is the one showing, not the preview
    expect(tab(he.editor.mobileTabs.edit).getAttribute('aria-current')).toBe('true');
    expect(tab(he.editor.mobileTabs.preview).getAttribute('aria-current')).toBeNull();
    expect(form().className).not.toContain('max-lg:hidden');
    // the venue's name field: scrolled to and in hand
    await waitFor(() =>
      expect(document.activeElement).toBe(within(form()).getByRole('textbox', { name: 'שם המקום' })),
    );
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
  });

  it('from the edit tab: the same field, as before', async () => {
    editor(withoutVenueName(), {}, { desktop: false });
    fireEvent.click(tab(he.editor.mobileTabs.publish));
    const dialog = await screen.findByRole('dialog', { name: p.title });
    fireEvent.click(within(dialog).getByRole('button', { name: /צריך למלא את "שם המקום"/ }));
    await waitFor(() =>
      expect(document.activeElement).toBe(within(form()).getByRole('textbox', { name: 'שם המקום' })),
    );
    expect(tab(he.editor.mobileTabs.edit).getAttribute('aria-current')).toBe('true');
  });
});

describe('a missing translation in the publish window (m13-d0, m99-d6)', () => {
  /** the venue's name in Hebrew only: "missing the English translation of the venue's name" */
  function hebrewOnly(): InvitationDocument {
    const d = fixture();
    const venues = d.sections.find((s) => s.type === 'venues')!;
    const items = (venues.data as { items: { name: Record<string, string> }[] }).items;
    items[0]!.name = { he: 'אחוזת הגפן', en: '' };
    return d;
  }

  it.each([true, false])(
    'opens the field in that language and keeps it in hand (desktop: %s)',
    async (desktop) => {
      editor(hebrewOnly(), {}, { desktop });
      fireEvent.click(desktop ? topbarPublish(he.editor.publish) : tab(he.editor.mobileTabs.publish));
      const dialog = await screen.findByRole('dialog', { name: p.title });
      fireEvent.click(within(dialog).getByRole('button', { name: /חסר תרגום לאנגלית ב"שם המקום"/ }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      const field = () => within(form()).getByRole('textbox', { name: 'שם המקום' }) as HTMLInputElement;
      // the English text box, empty — not the Hebrew one, whose text typing would overwrite
      await waitFor(() => expect(document.activeElement).toBe(field()));
      expect(field().getAttribute('lang')).toBe('en');
      expect(field().value).toBe('');
      // the window's opener doesn't take the focus back a moment later
      await act(() => new Promise((r) => setTimeout(r, 100)));
      expect(document.activeElement).toBe(field());
    },
  );
});

describe('useFocusRequest: a field asked for while the form is hidden (m34-d0)', () => {
  function Panel() {
    const ref = useRef<HTMLDivElement>(null);
    useFocusRequest(ref);
    const { select, doc } = useEditor();
    const hero = doc.sections.find((s) => s.type === 'hero')!;
    return (
      <>
        <div ref={ref} className="max-lg:hidden" data-testid="panel">
          <div data-field-path="hosts.primary">
            <input aria-label="name" />
          </div>
        </div>
        <button type="button" onClick={() => select({ kind: 'section', id: hero.id }, 'hosts.primary')}>
          ask
        </button>
      </>
    );
  }

  it('is focused once the form shows, not lost', async () => {
    stubBrowser(false);
    let shown: ResizeObserverCallback | null = null;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          shown = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const draft = fixture();
    render(
      <Providers>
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
          <Panel />
        </EditorProvider>
      </Providers>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'ask' }));
    // hidden: it waits for the form (a focus now would go nowhere)
    await waitFor(() => expect(shown).not.toBeNull());
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: 'name' }));
    // the form shows
    screen.getByTestId('panel').className = '';
    act(() => shown!([], {} as ResizeObserver));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'name' })));
  });
});

describe('the "live!" window (m34-d2, m34-d4)', () => {
  it('raises no toast of its own, and one Escape closes it', async () => {
    editor(fixture(), { status: 'published', version: 1, publishedAt: UPDATED, unpublishedChanges: true });
    fireEvent.click(topbarPublish(he.editor.publishChanges));
    const review = await screen.findByRole('dialog', { name: p.titleUpdate });
    fireEvent.click(within(review).getByRole('button', { name: p.publish }));

    const done = await screen.findByRole('dialog', { name: p.doneTitle });
    expect(published).toBe(1);
    expect(toasts()).toHaveLength(0);

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(done.isConnected).toBe(false);
  });

  it('shows the whole link, on more lines when it needs them, with "copy" beside or under it', async () => {
    editor(fixture());
    fireEvent.click(topbarPublish(he.editor.publish));
    const review = await screen.findByRole('dialog', { name: p.title });
    fireEvent.click(within(review).getByRole('button', { name: p.publish }));
    const done = await screen.findByRole('dialog', { name: p.doneTitle });

    const link = within(done).getByRole('textbox', { name: p.link });
    // a box that wraps (a one-line input showed only the domain on a phone)
    expect(link.tagName).toBe('TEXTAREA');
    expect((link as HTMLTextAreaElement).value).toBe(`https://badook.test/i/${fixture().share.slug}`);
    expect(link.hasAttribute('readonly')).toBe(true);
    expect(link.className).toContain('[overflow-wrap:anywhere]');
    expect(link.closest('[dir]')?.getAttribute('dir')).toBe('ltr');
    // the row wraps: "copy" goes under the link when the two don't fit side by side
    const row = within(done).getByRole('button', { name: p.copy }).parentElement!;
    expect(row.className).toContain('flex-wrap');
    expect(link.parentElement!.className).toContain('flex-[1_1_16rem]');
  });
});

describe('the address row of the publish window (m34-d4)', () => {
  it('wraps: the address keeps its room, the badge goes under it on a phone', async () => {
    editor(fixture());
    fireEvent.click(topbarPublish(he.editor.publish));
    const dialog = await screen.findByRole('dialog', { name: p.title });
    const slug = within(dialog).getByRole('textbox', { name: p.slug });
    expect(slug.className).toContain('flex-[1_1_10rem]');
    expect(slug.className).toContain('min-w-0');
    const row = slug.parentElement!;
    expect(row.getAttribute('dir')).toBe('ltr');
    expect(row.className).toContain('flex-wrap');
    const badge = within(row).getByText(p.current).closest('span')!;
    expect(badge.className).toContain('max-sm:basis-full');
  });
});

describe('a phone shows that there are unpublished changes (m34-d3)', () => {
  it('the publish tab says "publish the changes", with a dot, until they are published', async () => {
    editor(
      fixture(),
      { status: 'published', version: 1, publishedAt: UPDATED, unpublishedChanges: true },
      {
        desktop: false,
      },
    );
    const publish = tab(he.editor.publishChanges);
    expect(within(publish).getByTestId('unpublished-dot')).toBeTruthy();

    fireEvent.click(publish);
    const review = await screen.findByRole('dialog', { name: p.titleUpdate });
    fireEvent.click(within(review).getByRole('button', { name: p.publish }));
    const done = await screen.findByRole('dialog', { name: p.doneTitle });
    fireEvent.click(within(done).getByRole('button', { name: he.common.close }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const after = tab(he.editor.mobileTabs.publish);
    expect(within(after).queryByTestId('unpublished-dot')).toBeNull();
    expect(within(tabs()).queryByRole('button', { name: he.editor.publishChanges })).toBeNull();
  });

  it('a draft, or a live invitation as published: "publish", no dot', () => {
    const view = editor(fixture(), {}, { desktop: false });
    expect(tab(he.editor.mobileTabs.publish)).toBeTruthy();
    expect(screen.queryByTestId('unpublished-dot')).toBeNull();
    view.unmount();
    editor(fixture(), { status: 'published', version: 1, publishedAt: UPDATED }, { desktop: false });
    expect(tab(he.editor.mobileTabs.publish)).toBeTruthy();
    expect(screen.queryByTestId('unpublished-dot')).toBeNull();
  });
});

describe('the first name in the issues of a couple (m34-d5)', () => {
  const withoutHebrewName = (type: EventType) => {
    const d = fixture();
    d.eventType = type;
    if (type !== 'wedding') {
      d.hosts = { ...d.hosts, secondary: null };
    }
    d.hosts.primary = { ...d.hosts.primary, he: '' };
    return d;
  };
  const nameIssue = (d: InvitationDocument) =>
    validateDocument(d, manifest, { mode: 'publish' }).errors.find((i) => i.field === 'hosts.primary')!;

  it('is the form’s label: "שם 1" for a couple, "שם" otherwise, in both languages', () => {
    expect(fieldLabel('hosts.primary', he.editor, 'wedding')).toBe(he.editor.f.hosts.primaryCouple);
    expect(fieldLabel('hosts.primary', he.editor, 'wedding')).toBe('שם 1');
    expect(fieldLabel('hosts.primary', en.editor, 'engagement')).toBe('Name 1');
    expect(fieldLabel('hosts.primary', he.editor, 'bar_mitzvah')).toBe('שם');
    expect(fieldLabel('hosts.primary', en.editor, 'birthday')).toBe('Name');
    expect(fieldLabel('hosts.secondary', he.editor, 'wedding')).toBe('שם 2');

    const wedding = nameIssue(withoutHebrewName('wedding'));
    expect(issueText(wedding, he.editor, undefined, undefined, 'wedding')).toContain('"שם 1"');
    expect(issueText(wedding, en.editor, undefined, undefined, 'wedding')).toContain('“Name 1”');
    const birthday = nameIssue(withoutHebrewName('birthday'));
    expect(issueText(birthday, he.editor, undefined, undefined, 'birthday')).toContain('"שם"');
  });

  it('the publish window says "שם 1", as the field it goes to', async () => {
    editor(withoutHebrewName('wedding'));
    fireEvent.click(topbarPublish(he.editor.publish));
    const dialog = await screen.findByRole('dialog', { name: p.title });
    expect(within(dialog).getByText(/"שם 1"/)).toBeTruthy();
    expect(within(dialog).queryByText(/"שם"/)).toBeNull();
  });
});

// ─── council #36 ─────────────────────────────────────────────────────────────────────────────────

const slugChecks = () =>
  api.mock.calls
    .map(([url]) => url as string)
    .filter((url) => url.startsWith('/api/invitations/slug?'))
    .map((url) => new URLSearchParams(url.split('?')[1]).get('slug'));

async function openPublish(meta: Partial<InvitationMeta> = {}) {
  editor(fixture(), meta);
  fireEvent.click(topbarPublish(meta.status === 'published' ? he.editor.publishChanges : he.editor.publish));
  const dialog = await screen.findByRole('dialog', {
    name: meta.status === 'published' ? p.titleUpdate : p.title,
  });
  return { dialog, address: within(dialog).getByRole('textbox', { name: p.slug }) as HTMLInputElement };
}

describe('the address field: hyphens (m36-d4)', () => {
  it('typing keeps single hyphens, never one first, never hyphens alone', () => {
    expect(typedSlug('My Slug שלום')).toBe('my-slug-');
    expect(typedSlug('noa  &  itay')).toBe('noa-itay');
    expect(typedSlug('a--b---c')).toBe('a-b-c');
    expect(typedSlug('---')).toBe('');
    expect(typedSlug('-abc')).toBe('abc');
    expect(typedSlug('שלום')).toBe('');
    // a hyphen at the end stays while typing: the next word follows it
    expect(typedSlug('noa-')).toBe('noa-');
    expect(typedSlug('x'.repeat(80))).toHaveLength(60);
  });

  it('a hyphen left at the end is not part of the address checked, published, or kept on blur', async () => {
    const { dialog, address } = await openPublish();
    fireEvent.change(address, { target: { value: 'My Slug שלום' } });
    expect(address.value).toBe('my-slug-');
    await within(dialog).findByText(p.available);
    expect(slugChecks()).toEqual(['my-slug']);
    fireEvent.blur(address);
    expect(address.value).toBe('my-slug');

    fireEvent.click(within(dialog).getByRole('button', { name: p.publish }));
    await screen.findByRole('dialog', { name: p.doneTitle });
    const call = api.mock.calls.find(([url]) => (url as string).endsWith('/publish'))!;
    expect(call[1]).toMatchObject({ method: 'POST', body: { slug: 'my-slug' } });
  });

  it('hyphens alone are refused with the rule, and nothing is checked', async () => {
    const { dialog, address } = await openPublish();
    fireEvent.change(address, { target: { value: '---' } });
    expect(address.value).toBe('');
    expect(within(dialog).getByText(p.invalid)).toBeTruthy();
    expect(address.getAttribute('aria-invalid')).toBe('true');
    expect(within(dialog).getByRole('button', { name: p.publish })).toHaveProperty('disabled', true);
    await new Promise((r) => setTimeout(r, 350));
    expect(slugChecks()).toEqual([]);
  });

  it('an address the server refuses as malformed shows the rule, not "taken"', async () => {
    publishRefusal = { status: 422, body: { ok: false, code: 'slug_invalid' } };
    const { dialog, address } = await openPublish();
    fireEvent.change(address, { target: { value: 'noa-itay-2027' } });
    await within(dialog).findByText(p.available);
    fireEvent.click(within(dialog).getByRole('button', { name: p.publish }));
    await within(dialog).findByText(p.invalid);
    expect(within(dialog).queryByText(p.taken)).toBeNull();
  });

  it('says what the address may be made of, in both languages', () => {
    expect(p.invalid).toMatch(/לא בהתחלה ולא בסוף/);
    expect(en.editor.publishDialog.invalid).toMatch(/not at the start or end/);
  });
});

describe('another address for a live invitation (m36-d5)', () => {
  it('the help turns into a warning that the old links stop working, while the address differs', async () => {
    const { dialog, address } = await openPublish({
      status: 'published',
      version: 1,
      publishedAt: UPDATED,
      unpublishedChanges: true,
    });
    expect(within(dialog).getByText(p.slugHelp)).toBeTruthy();
    expect(within(dialog).queryByText(p.relink)).toBeNull();

    fireEvent.change(address, { target: { value: 'noa-itay-2027' } });
    const warning = within(dialog).getByTestId('relink');
    expect(warning.textContent).toBe(p.relink);
    expect(within(dialog).queryByText(p.slugHelp)).toBeNull();
    // read with the field
    const help = warning.closest('p')!;
    expect(address.getAttribute('aria-describedby')?.split(' ')).toContain(help.id);

    // back to the current address (a hyphen at the end doesn't count): the plain help again
    fireEvent.change(address, { target: { value: `${fixture().share.slug}-` } });
    expect(within(dialog).queryByTestId('relink')).toBeNull();
    expect(within(dialog).getByText(p.slugHelp)).toBeTruthy();
  });

  it('not for an invitation that isn’t live yet (nothing was sent)', async () => {
    const { dialog, address } = await openPublish();
    fireEvent.change(address, { target: { value: 'noa-itay-2027' } });
    expect(within(dialog).queryByTestId('relink')).toBeNull();
    expect(within(dialog).getByText(p.slugHelp)).toBeTruthy();
  });

  it('says so in both languages, to the hosts (plural)', () => {
    expect(p.relink).toContain('שלחתם');
    expect(en.editor.publishDialog.relink).toMatch(/old link.*already sent.*stop working/);
  });
});
