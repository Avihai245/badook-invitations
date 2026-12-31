import 'server-only';
import { withoutLocked } from '@/features/billing/server/starting';
import { whyOff } from '@/features/flags/features';
import { deploymentFeatures, featureInput } from '@/features/flags/server';
import { readIntegrations } from '@/features/planning/model/integrations';
import { galleryDb } from '@/features/live-gallery/server/db';
import { planningOverview, readPlanOverviewOnce } from '@/features/planning/server/badge';
import { DEFAULT_ZONE } from '@/features/planning/server/view';
import { daysBetween, todayIn } from '@/features/planning/model/schedule';
import { dueWithin, nextTask } from '@/features/planning/model/week';
import type { PlanTask } from '@/features/planning/model/plan';
import type { HomeFacts } from '../app/home/journey';
import type { ToolKey } from '../lib/tools';
import { rsvpOffer } from './rsvp-access';
import { insightsOffer, toolsView } from './tools';
import type { WorkspaceCaps } from '../app/workspace/stages';
import { rsvpSummary, type RsvpSummary } from '../lib/rsvp-summary';
import { guestsDb } from './guests';
import { hostDb, type InvitationSummary } from './host-db';

export interface EventHomeData {
  item: InvitationSummary;
  /** the published invitation's address */
  url: string;
  /** the event's start, as an instant (ms), for the countdown */
  startsAt: number;
  /** the event's own time zone, and the whole days to it there (0: today, negative: it has passed) */
  timeZone: string;
  daysLeft: number;
  facts: HomeFacts;
  rsvp: RsvpSummary;
  caps: WorkspaceCaps;
  /** the tools the host chose (null: never chose — the event's home offers the choice) */
  chosenTools: ToolKey[] | null;
  /** the plan, when the event has planning (planned: false — not set up yet) */
  planning: {
    planned: boolean;
    templateKey: string | null;
    budget: { total: number; committed: number; paid: number; planned: number } | null;
    /** the host keeps the budget card on the overview (the plan's settings: standalone turns it off) */
    overview: boolean;
    tasks: { total: number; done: number; week: number; next: PlanTask | null };
    confirmed: { adults: number; children: number };
  } | null;
}

/** The instant a wall-clock time (YYYY-MM-DD HH:mm) is in a time zone. */
export function zonedInstant(date: string, time: string, timeZone: string): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = (time || '00:00').split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
      .formatToParts(new Date(guess))
      .map((p) => [p.type, p.value]),
  );
  const asZone = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour!, +parts.minute!);
  return guess - (asZone - guess);
}

/**
 * Everything the event's home needs in one go: the invitation, its guests and replies (one count:
 * lib/rsvp-summary), the plan's numbers, what the event offers, and the facts the next step is chosen by.
 */
export async function loadEventHome(
  ownerId: string,
  item: InvitationSummary,
  publicBase: string,
  now = Date.now(),
  /** the host hasn't published an invitation yet (billing/server/starting) */
  starting = false,
): Promise<EventHomeData | null> {
  const [inv, guests, replies, eventInput] = await Promise.all([
    hostDb.get(item.id, ownerId),
    guestsDb.list(item.id, ownerId),
    hostDb.responses(item.id, ownerId),
    featureInput(item.id).catch(() => null),
  ]);
  if (!inv || !replies) return null;
  // before the host's first invitation is out, what only a higher plan opens isn't offered here
  const input = eventInput && starting ? withoutLocked(eventInput) : eventInput;
  const doc = inv.draft;
  const zone = doc.timezone || DEFAULT_ZONE;
  const today = todayIn(zone, new Date(now));
  const daysLeft = daysBetween(today, item.date);
  // the guests' form closes after the deadline's day (server/rsvp.ts): the published one is theirs
  const deadline = (inv.published ?? doc).event.rsvpDeadline;
  const rsvpClosed = !!deadline && daysBetween(today, deadline) < 0;
  const rsvp = rsvpSummary(guests ?? [], replies.responses);

  const offer = (why: ReturnType<typeof whyOff> | 'unavailable') =>
    why === null ? ('on' as const) : why === 'plan' ? ('plan' as const) : null;
  const features = input?.available ?? deploymentFeatures();
  const planningOffer =
    item.eventType === 'save_the_date' || !input ? null : offer(whyOff('planning', input));
  const planningOn = planningOffer === 'on';
  const offered = {
    planning: planningOffer,
    seating: offer(input ? whyOff('seating', input) : 'unavailable'),
    eventDay: offer(input ? whyOff('checkin', input) : 'unavailable'),
    gallery: features.has('live_gallery'),
    // switched off by the host it stays in the navigation: its page switches it back on
    insights: insightsOffer(input),
    rsvp: rsvpOffer(input),
    starting,
  };

  let planning: EventHomeData['planning'] = null;
  let seating: HomeFacts['seating'] = null;
  // the plan's numbers (and the seating's, which the plan's facts carry) — only when the event can plan
  if (planningOn) {
    const o = await planningOverview(
      ownerId,
      item.id,
      {
        eventType: item.eventType,
        status: item.status,
        unpublishedChanges: item.unpublishedChanges,
        guests: item.guests,
        sent: item.sent,
        responses: item.responses,
      },
      now,
      // the same reads as the event's frame (its navigation's numbers): one round trip for both
      readPlanOverviewOnce(ownerId, item.id),
    ).catch((err) => (console.error('[event home] planning', err), null));
    if (o) {
      const totals = o.raw.totals;
      // once the event has passed the plan is a summary: nothing due this week, nothing next
      const ahead = !!o.raw.settings && daysLeft >= 0;
      planning = {
        planned: !!o.raw.settings,
        templateKey: o.raw.settings?.templateKey ?? null,
        overview: readIntegrations(o.raw.settings?.integrations).overview,
        budget:
          totals && totals.totalBudget !== null
            ? {
                total: totals.totalBudget,
                committed: totals.committed,
                paid: totals.paid,
                planned: totals.planned,
              }
            : null,
        tasks: {
          ...o.progress,
          week: ahead ? dueWithin(o.tasks, o.today, 7).length : 0,
          next: ahead ? nextTask(o.tasks) : null,
        },
        confirmed: {
          adults: o.raw.headcount?.confirmedAdults ?? 0,
          children: o.raw.headcount?.confirmedChildren ?? 0,
        },
      };
      if (o.raw.facts) seating = { tables: o.raw.facts.tables, unseated: o.raw.facts.confirmedUnseated };
    }
  }
  const chosenTools = input?.tools ?? null;
  const caps: WorkspaceCaps = {
    ...offered,
    tools: toolsView(item, input, !!planning?.planned).tools,
  };
  if (caps.seating !== 'on') seating = null;

  // the highlights film is the package's (Business), made from the gallery's photos: once the event has
  // passed it is "waiting" only when this event's gallery has some — not when it was never turned on
  // (the film's page would say there is no gallery, and no guest can add a photo now)
  const filmOffered =
    caps.gallery &&
    features.has('auto_reel') &&
    !!input &&
    whyOff('live_gallery', input) === null &&
    whyOff('auto_reel', input) === null;
  const film =
    filmOffered &&
    (daysLeft >= 0 ||
      (await galleryDb
        .ownerGet(item.id, ownerId)
        .then((g) => !!g?.gallery && (g.counts?.published ?? 0) + (g.counts?.pending ?? 0) > 0)
        .catch((err) => (console.error('[event home] gallery', err), false))));

  const facts: HomeFacts = {
    daysLeft,
    status: item.status,
    unpublishedChanges: item.unpublishedChanges,
    guests: item.guests,
    sent: item.sent,
    notAnswered: rsvp.notAnswered,
    unmatched: rsvp.unmatched,
    responses: item.responses,
    planning: planning
      ? {
          planned: planning.planned,
          totalBudget: planning.budget?.total ?? null,
          week: planning.tasks.week,
          open: planning.tasks.total - planning.tasks.done,
        }
      : null,
    seating,
    eventDay: caps.eventDay === 'on',
    gallery: caps.gallery,
    rsvpClosed,
    film,
    insights: caps.insights === 'on',
    rsvp: caps.rsvp !== 'plan',
  };
  return {
    item,
    url: `${publicBase.replace(/\/+$/, '')}/i/${item.slug}`,
    startsAt: zonedInstant(item.date, doc.event.startTime, zone),
    timeZone: zone,
    daysLeft,
    facts,
    rsvp,
    caps,
    chosenTools,
    planning,
  };
}
