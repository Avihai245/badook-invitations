import type { ToolKey } from '../../lib/tools';
import type { InvitationSummary } from '../../server/host-db';
import type { HomeFacts, Journey, JourneyStep } from './journey';

/**
 * The event's path away from its home: the facts as an event's summary knows them (the list's cards, the
 * strip at the top of every screen of an event), and the one step that strip names — "now: …". Pure: the
 * browser and the tests share it.
 */

/**
 * What an event's summary knows, as the path's facts: the replies counted on the list (a general-link
 * reply that isn't matched yet answers nobody, and the summary can't tell which those are). The seating
 * and what the event day offers are given by whoever knows them (the list's cards don't).
 */
export function summaryFacts(
  item: Pick<
    InvitationSummary,
    'status' | 'unpublishedChanges' | 'guests' | 'sent' | 'responses' | 'answered'
  >,
  daysLeft: number,
  planning: HomeFacts['planning'],
  more: Partial<Pick<HomeFacts, 'seating' | 'eventDay' | 'gallery' | 'rsvp'>> = {},
): HomeFacts {
  return {
    daysLeft,
    status: item.status,
    unpublishedChanges: item.unpublishedChanges,
    guests: item.guests,
    sent: item.sent,
    // guests without a reply of their own (a general-link reply not matched yet answers nobody)
    notAnswered: Math.max(0, item.guests - (item.answered ?? item.responses)),
    unmatched: 0,
    responses: item.responses,
    planning,
    seating: more.seating ?? null,
    eventDay: more.eventDay ?? false,
    gallery: more.gallery ?? false,
    rsvp: more.rsvp,
  };
}

/** A link's path without its query or hash, and without a closing slash. */
const pathOf = (href: string) => href.replace(/[?#].*$/, '').replace(/\/+$/, '');

/**
 * The step the strip at the top of an event's screens names ("now: adding the guests"), or null. Only
 * the steps where hosts lose their way between the invitation and the tables: adding the guests,
 * sending, matching replies to guests, and the seating — when that is the one thing to do now, its tool
 * is one of the event's, the event isn't archived, and the host isn't already on that step's screen.
 */
export function barNow(
  path: Journey | null,
  o: { archived: boolean; tools: readonly ToolKey[]; pathname: string },
): JourneyStep | null {
  const step = path?.current ?? null;
  if (!step || o.archived) return null;
  const named =
    step.key === 'guests' ||
    step.key === 'send' ||
    step.key === 'seating' ||
    (step.key === 'rsvp' && step.variant === 'match');
  if (!named || !o.tools.includes(step.tool)) return null;
  return pathOf(step.href) === pathOf(o.pathname) ? null : step;
}
