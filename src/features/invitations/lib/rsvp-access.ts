import type { InvitationDocument } from '../contracts/types';

/**
 * The replies' lock (feature `rsvp`, features/flags): an event whose plan doesn't include them keeps its
 * RSVP section in the document, as the host designed it — and is shown, checked and answered as if the
 * host had turned the section off. An upgrade brings the form back with nothing to redo.
 */
export function withoutRsvp(doc: InvitationDocument): InvitationDocument {
  if (!doc.sections.some((s) => s.type === 'rsvp' && s.enabled)) return doc;
  return { ...doc, sections: doc.sections.map((s) => (s.type === 'rsvp' ? { ...s, enabled: false } : s)) };
}
