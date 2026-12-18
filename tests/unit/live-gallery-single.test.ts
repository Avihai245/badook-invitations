import { describe, expect, it, vi } from 'vitest';
import { migrateDocument, safeMigrateDocument } from '@/features/invitations/contracts/migrate';
import type { InvitationDocument, Section } from '@/features/invitations/contracts/types';
import { saveDraft, type HostDeps } from '@/features/invitations/server/host-api';
import type { HostDb } from '@/features/invitations/server/host-db';
import { FIXTURES } from '@/features/invitations/templates/demo';
import { getTemplate } from '@/features/invitations/templates/registry';

// The guests' gallery card is once-only (council m73, r73-n0): the editor offers no second one, but a
// stale tab, an old version or a direct API call saved and published two, and guests saw two cards.
// A document with more than one keeps the first one guests see and drops the others — on a save, on
// opening it (the editor, the publish check) and on the guests' page — so an old document with two
// still opens and publishes, with one card; the rows stored stay as they are.

const gallery = (id: string, enabled = true): Section =>
  ({
    id,
    type: 'live_gallery',
    enabled,
    data: {
      title: { he: 'הגלריה שלנו', en: 'Our gallery' },
      body: { he: 'העלו תמונות', en: 'Upload photos' },
      afterTitle: null,
      afterBody: null,
      showQr: true,
    },
  }) as Section;

/** The demo wedding with these gallery sections before its footer. */
function withGalleries(...galleries: Section[]): InvitationDocument {
  const doc = structuredClone(FIXTURES['wedding-he-en']) as InvitationDocument;
  doc.sections.splice(doc.sections.length - 1, 0, ...galleries);
  return doc;
}
const galleriesOf = (doc: InvitationDocument) =>
  doc.sections.filter((s) => s.type === 'live_gallery').map((s) => s.id);

describe('two gallery cards in a document', () => {
  it('reading it keeps the first one (the editor, the publish check, the guests’ page)', () => {
    const doc = withGalleries(gallery('live-gallery'), gallery('live-gallery-2'));
    const read = migrateDocument(doc);
    expect(galleriesOf(read)).toEqual(['live-gallery']);
    // everything else as it was, the footer still last
    expect(read.sections.map((s) => s.id)).toEqual(
      doc.sections.filter((s) => s.id !== 'live-gallery-2').map((s) => s.id),
    );
    const safe = safeMigrateDocument(doc);
    expect(safe.success && galleriesOf(safe.data)).toEqual(['live-gallery']);
    // the input untouched
    expect(galleriesOf(doc)).toEqual(['live-gallery', 'live-gallery-2']);
  });

  it('the first one guests see stays when the first is hidden', () => {
    const doc = withGalleries(gallery('live-gallery', false), gallery('live-gallery-2'));
    expect(galleriesOf(migrateDocument(doc))).toEqual(['live-gallery-2']);
    const hidden = withGalleries(gallery('a', false), gallery('b', false));
    expect(galleriesOf(migrateDocument(hidden))).toEqual(['a']);
  });

  it('one card, or none: the document as it is', () => {
    const one = withGalleries(gallery('live-gallery'));
    expect(migrateDocument(one)).toEqual(one);
    const none = structuredClone(FIXTURES['wedding-he-en']);
    expect(migrateDocument(none)).toEqual(none);
  });

  it('an autosave of a draft with two stores it with one (and still succeeds)', async () => {
    const save = vi.fn(async () => ({ ok: true as const, updatedAt: 'new' }));
    const deps = {
      db: { saveDraft: save, get: vi.fn() } as unknown as HostDb,
      template: getTemplate,
      revalidate: vi.fn(),
      now: () => Date.parse('2026-09-23T10:00:00Z'),
    } satisfies HostDeps;
    const draft = withGalleries(gallery('live-gallery'), gallery('live-gallery-2'));
    const r = await saveDraft('11111111-1111-4111-8111-111111111111', 'id', { draft, updatedAt: 'a' }, deps);
    expect(r.status).toBe(200);
    const stored = (save.mock.calls[0] as unknown[])[2] as InvitationDocument;
    expect(galleriesOf(stored)).toEqual(['live-gallery']);
  });
});
