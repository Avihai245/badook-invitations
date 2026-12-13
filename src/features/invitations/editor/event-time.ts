import type { InvitationDocument, Venue } from '../contracts/types';

type EventTimeKey = 'startTime' | 'endTime';

/**
 * The event's start or end time, changed in the event panel — and carried into the places that said
 * the same. Every place is seeded with the event's times, so a venue (or the `where` place) on the
 * event's day at the event's time is the event itself: it moves along, and guests never see one time
 * at the top and another at the venue (or in their calendar). A place with a time of its own, or on
 * another day, keeps it; its end follows only while its start is the event's too.
 */
export function setEventTime<K extends EventTimeKey>(
  doc: InvitationDocument,
  key: K,
  value: InvitationDocument['event'][K],
): InvitationDocument {
  const { event } = doc;
  if (event[key] === value) return doc;
  const follows = (v: Venue) =>
    (v.date ?? event.date) === event.date &&
    v.startTime === event.startTime &&
    (key === 'startTime' || v.endTime === event.endTime);
  const moved = (v: Venue): Venue => (follows(v) ? { ...v, [key]: value } : v);
  return {
    ...doc,
    event: { ...event, [key]: value },
    sections: doc.sections.map((s) => {
      if (s.type === 'venues') {
        const items = s.data.items.map(moved);
        return items.some((v, i) => v !== s.data.items[i]) ? { ...s, data: { ...s.data, items } } : s;
      }
      if (s.type === 'where') {
        const venue = moved(s.data.venue);
        return venue === s.data.venue ? s : { ...s, data: { ...s.data, venue } };
      }
      return s;
    }),
  };
}
