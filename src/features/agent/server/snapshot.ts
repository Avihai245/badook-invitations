import 'server-only';
import { PLAN_LIMITS, eventLimits } from '@/features/billing/plans';
import { whyOff } from '@/features/flags/features';
import { featureInput } from '@/features/flags/server';
import type { InvitationDocument, Locale } from '@/features/invitations/contracts/types';
import { validateDocument } from '@/features/invitations/contracts/validate';
import { wasSent } from '@/features/invitations/lib/guest-status';
import { guestsDb, type GuestRecord } from '@/features/invitations/server/guests';
import type { OwnerInvitation } from '@/features/invitations/server/host-db';
import { getTemplate } from '@/features/invitations/templates/registry';
import { isPremiumTemplate } from '@/features/invitations/templates/tier';
import { readState } from '@/features/seating/model';
import { occupancy, unitsById } from '@/features/seating/plan';
import { seatingDeps } from '@/features/seating/server';
import type { EventSnapshot, SnapshotGuest } from '../model/digest';
import { guestRefs, type WhoGuest } from '../model/who';

/**
 * An event as the agent's model reads it (model/digest.ts turns this into words). Read in one go; a
 * part that cannot be read just now is left out rather than failing the turn. Nothing here carries a
 * phone, an email, a guest's link or anything a guest typed.
 */

const text = (v: Partial<Record<Locale, string>> | null | undefined, locale: Locale) =>
  (v?.[locale] ?? Object.values(v ?? {}).find(Boolean) ?? '').trim();

const weekdayOf = (date: string) => {
  const at = new Date(`${date}T12:00:00Z`);
  return Number.isNaN(at.getTime())
    ? ''
    : new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: 'UTC' }).format(at);
};

function venueOf(doc: InvitationDocument): string | null {
  const locale = doc.defaultLocale;
  for (const s of doc.sections) {
    if (!s.enabled) continue;
    const v = s.type === 'venues' ? s.data.items[0] : s.type === 'where' ? s.data.venue : null;
    if (!v) continue;
    const parts = [text(v.name, locale), text(v.address, locale)].filter(Boolean);
    if (parts.length) return parts.join(', ');
  }
  return null;
}

/** What stops the invitation from being published, a few words each. */
function blockersOf(doc: InvitationDocument, premium: boolean, publishesPremium: boolean): string[] {
  const entry = getTemplate(doc.templateId);
  if (!entry) return ['the design is not available'];
  const out = new Set<string>();
  for (const issue of validateDocument(doc, entry.manifest, { mode: 'publish' }).errors)
    out.add(`${issue.code.replace(/_/g, ' ')}${issue.field ? ` (${issue.field})` : ''}`);
  if (premium && !publishesPremium) out.add('a premium design needs a paid plan to publish');
  return [...out].slice(0, 8);
}

const statusOf = (g: GuestRecord): WhoGuest['status'] =>
  g.response ? (g.response.attending ? 'coming' : 'declined') : 'no_answer';

export async function loadSnapshot(
  event: OwnerInvitation,
  ownerId: string,
): Promise<{ snapshot: EventSnapshot; guests: WhoGuest[]; refs: Map<string, string> }> {
  const doc = event.draft;
  const [input, guestRows] = await Promise.all([
    featureInput(event.id).catch(() => null),
    guestsDb.list(event.id, ownerId).catch(() => null),
  ]);
  const plan = input?.plan ?? 'free';
  const limits = eventLimits(PLAN_LIMITS[plan], !!input?.gift);
  const seatingWhy = input ? whyOff('seating', input) : 'unavailable';
  const seatingOn = seatingWhy === null;
  const seatingAuto = !!input && whyOff('seating_auto', input) === null;

  // where each guest sits, and how full the tables are
  let seating: EventSnapshot['seating'] = null;
  const tableOf = new Map<string, number>();
  if (seatingOn) {
    try {
      const raw = await seatingDeps.state(event.id, ownerId);
      if (raw) {
        const { plan: seats, units } = readState(raw);
        const byId = unitsById(units);
        const taken = occupancy(seats, byId);
        const numbers = new Map(seats.tables.map((t) => [t.id, t.number]));
        let unseated = 0;
        for (const u of units) {
          const at = seats.assignments[u.id];
          const number = at ? numbers.get(at.tableId) : undefined;
          if (number !== undefined && u.guestId) tableOf.set(u.guestId, number);
          if (number === undefined && u.status === 'confirmed') unseated++;
        }
        seating = {
          tables: [...seats.tables]
            .sort((a, b) => a.number - b.number)
            .map((t) => ({
              number: t.number,
              label: t.label,
              capacity: t.capacity,
              taken: taken.get(t.id) ?? 0,
            })),
          unseated,
        };
      }
    } catch (err) {
      console.error('[agent] the seating could not be read:', err instanceof Error ? err.message : 'error');
    }
  }

  const refs = guestRows ? guestRefs(guestRows) : new Map<string, string>();
  const guests: SnapshotGuest[] | null = guestRows
    ? guestRows.map((g) => ({
        id: g.id,
        ref: refs.get(g.id)!,
        name: g.name,
        group: g.group,
        party: g.partySize ?? 1,
        status: statusOf(g),
        people: g.response?.attending ? g.response.adults + g.response.children : 0,
        sent: wasSent(g),
        table: tableOf.get(g.id) ?? null,
      }))
    : null;

  const entry = getTemplate(doc.templateId);
  const premium = !!entry && isPremiumTemplate(entry.manifest);
  const locale = doc.defaultLocale;
  const names = [text(doc.hosts.primary, locale), text(doc.hosts.secondary, locale)]
    .filter(Boolean)
    .join(' & ');
  const snapshot: EventSnapshot = {
    event: {
      type: doc.eventType.replace(/_/g, ' '),
      names: names || '(no names yet)',
      date: doc.event.date,
      weekday: weekdayOf(doc.event.date),
      startTime: doc.event.startTime,
      venue: venueOf(doc),
      status:
        event.status === 'archived'
          ? 'archived'
          : event.status === 'published'
            ? JSON.stringify(event.published) === JSON.stringify(event.draft)
              ? 'live'
              : 'live_with_unpublished_changes'
            : 'draft',
      design: entry ? text(entry.manifest.name, locale) || entry.manifest.id : doc.templateId,
      premiumDesign: premium,
      languages: [...doc.locales],
      sections: doc.sections.filter((s) => s.enabled).map((s) => s.type),
      blockers: blockersOf(doc, premium, limits.premiumTemplates),
    },
    plan: {
      name: plan,
      guestLimit: limits.guestsPerInvitation,
      publishesPremium: limits.premiumTemplates,
      seating: seatingOn,
      ...(seatingWhy === 'switched_off' && { seatingSwitchedOff: true }),
      seatingAuto,
    },
    guests,
    seating,
  };
  return {
    snapshot,
    guests: (guests ?? []).map((g) => ({
      id: g.id,
      name: g.name,
      group: g.group,
      status: g.status,
      sent: g.sent,
    })),
    refs,
  };
}
