import type { GalleryState } from './types';

/**
 * Where a gallery stands at `now`: off (turned off, or the invitation archived), not open yet, over
 * (its window ended — guests still see the photos), paused by the host, or open for uploads. `kept`: open
 * only as a memory of an event that has been (flags/features.ts galleryOnlyKept): over, whatever its window.
 */
export function galleryState(
  g: { enabled: boolean; paused: boolean; opensAt: string | null; closesAt: string | null },
  invitationStatus: string,
  now: number,
  kept = false,
): GalleryState {
  if (!g.enabled || invitationStatus === 'archived') return 'off';
  if (kept) return 'ended';
  if (g.opensAt && now < Date.parse(g.opensAt)) return 'scheduled';
  if (g.closesAt && now >= Date.parse(g.closesAt)) return 'ended';
  if (g.paused) return 'paused';
  return 'open';
}

/**
 * The gallery is off for guests because its hosts turned it off (or archived the invitation) — not
 * because the event can't use it now (its plan ended, the site doesn't offer it). Only then may the
 * guests' page say the hosts closed it; otherwise it says, neutrally, that it isn't active now.
 */
export const offByHosts = (state: GalleryState, eventHasGallery: boolean): boolean =>
  state === 'off' && eventHasGallery;

/** Guests may look at the photos in every state but off. */
export const feedVisible = (state: GalleryState): boolean => state !== 'off';
