import type { LabeledPin } from '@/features/review/model';
import type { InvitationDocument, Locale } from '../../contracts/types';

/**
 * Messages between the editor (parent) and the preview iframe (§9B.3-D "Preview wiring"). Same-origin
 * only; every message carries `channel` so unrelated postMessage traffic is ignored.
 */
export const PREVIEW_CHANNEL = 'badook-preview';

export type ParentToFrame =
  /** `cinematic`: the event has the feature (the v2 presentation shows; else the plain rendering) */
  | { type: 'doc'; doc: InvitationDocument; locale: Locale; cinematic?: boolean }
  /** outline the node for this path (a field got focus), with a small label chip; null clears */
  | { type: 'highlight'; path: string | null; label?: string }
  /** scroll the node for this path into view (a section was selected), without outlining it */
  | { type: 'reveal'; path: string }
  /** play the cover opening again */
  | { type: 'replay' }
  /**
   * play a section's motion as guests see it (its entrance as it scrolls in, its media's scroll
   * effect; the hero: its entrance): the frame shows the live page for `ms`, then the editor again
   */
  | { type: 'play'; path: string; ms: number }
  /** the editor (re)attached its listener: answer with 'ready' (a 'ready' sent before that was lost) */
  | { type: 'ping' }
  /** the family's comment pins to draw (features/review; none: no layer), `label`: the layer's name */
  | { type: 'pins'; pins: LabeledPin[]; label: string }
  /** scroll to a comment's pin (the host asked to see it on the preview) */
  | { type: 'revealPin'; id: string };

export type FrameToParent =
  | { type: 'ready' }
  /**
   * the host clicked an element with data-edit-path. `trying`: on a control the page itself answers
   * (TRYING) — the section is the one being looked at, but the host isn't asking to edit it
   */
  | { type: 'select'; path: string; trying?: boolean }
  /** the host clicked a comment's pin */
  | { type: 'pin'; id: string };

export type Envelope<T> = T & { channel: typeof PREVIEW_CHANNEL };

export function isEnvelope<T extends { type: string }>(data: unknown): data is Envelope<T> {
  return (
    typeof data === 'object' &&
    data !== null &&
    (data as { channel?: unknown }).channel === PREVIEW_CHANNEL &&
    typeof (data as { type?: unknown }).type === 'string'
  );
}

/** The deepest rendered edit path that is `path` or one of its ancestors ('sections.3.data.items.1.label.he'
 * → 'sections.3.data.items.1.label' → … → 'sections.3'). */
export function closestRenderedPath(path: string, has: (p: string) => boolean): string | null {
  const parts = path.split('.');
  for (let n = parts.length; n > 0; n--) {
    const candidate = parts.slice(0, n).join('.');
    if (has(candidate)) return candidate;
  }
  return null;
}

/**
 * What a host taps in the preview to try the page, not to edit it: anything in the reply form (the
 * choice, the steppers, the fields), a question that opens. A phone has the form and the page take
 * turns, so flipping to the form on such a tap throws the host out of what they were trying.
 */
export const TRYING =
  'form, [data-insight-area="rsvp"], summary, [aria-expanded], input, select, textarea, label';
