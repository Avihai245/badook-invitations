import 'server-only';
import { cache } from 'react';
import { DEFAULT_ZONE } from '@/features/planning/server/view';
import { withDesign } from '../../server/design-summary';
import { hostDb, type InvitationSummary } from '../../server/host-db';

/**
 * The host's invitations, read once per request (the workspace layout and its pages both need them),
 * each with its design for the screens (server/design-summary.ts).
 */
export const ownerInvitations = cache(async (ownerId: string) =>
  (await hostDb.list(ownerId)).map(withDesign),
);

/** One of the host's invitations as its list card sees it (counts included), or null. */
export const ownerInvitation = cache(
  async (ownerId: string, id: string): Promise<InvitationSummary | null> =>
    (await ownerInvitations(ownerId)).find((i) => i.id === id) ?? null,
);

/**
 * The event's own time zone (its document's; the default when it has none, or when it can't be read):
 * every count of days in the event's space is made there, as the event's home and its plan count them.
 */
export const ownerInvitationZone = cache(
  async (ownerId: string, id: string): Promise<string> =>
    (await hostDb.get(id, ownerId).catch(() => null))?.draft.timezone || DEFAULT_ZONE,
);
