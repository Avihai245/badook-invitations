import 'server-only';
import { packageFor, whyOff, type FeatureInput } from '@/features/flags/features';

/**
 * The host's view of the invitation read aloud (GET /api/invitations/:id/voice): whether guests are
 * offered "listen", whether the audio is made here or read by the guests' devices, and each language's
 * state. Switching it off or on is the features API's (PATCH /api/invitations/:id/features).
 */

export type ApiResult = { status: number; body: Record<string, unknown> };

export interface VoiceHostDeps {
  featureInput(invitationId: string): Promise<(FeatureInput & { ownerId: string }) | null>;
  state(
    invitationId: string,
    ownerId: string,
  ): Promise<
    | {
        locale: string;
        status: 'pending' | 'processing' | 'ready' | 'failed';
        ready: boolean;
        updatedAt: string;
      }[]
    | null
  >;
  /** the speech service is set up */
  configured: boolean;
  /**
   * The words each language's audio was made from (their hash) and the words the draft holds now: a
   * language whose two differ is read again at the next publish, one whose words are the same keeps
   * its audio. Null or absent: not known (the card then says it of every language while there are
   * unpublished changes).
   */
  hashes?(
    invitationId: string,
  ): Promise<{ stored: Record<string, string>; draft: Record<string, string> } | null>;
}

/** Each language's state, and whether the next publish reads it again (its words changed). */
export function withChanges<L extends { locale: string }>(
  languages: readonly L[],
  hashes: { stored: Record<string, string>; draft: Record<string, string> } | null,
): (L & { changes?: boolean })[] {
  if (!hashes) return [...languages];
  return languages.map((l) => ({ ...l, changes: hashes.draft[l.locale] !== hashes.stored[l.locale] }));
}

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export async function getVoice(userId: string, id: string, deps: VoiceHostDeps): Promise<ApiResult> {
  const notFound = { status: 404, body: { ok: false, code: 'not_found' } };
  if (!isUuid(id)) return notFound;
  const input = await deps.featureInput(id);
  if (!input || input.ownerId !== userId) return notFound;
  const why = whyOff('voice', input);
  // not offered here, or not in the plan: refused (the editor shows the upgrade)
  if (why === 'unavailable' || why === 'plan')
    return {
      status: 403,
      body: { ok: false, code: 'feature_off', feature: 'voice', package: packageFor('voice') },
    };
  const rows = (await deps.state(id, userId)) ?? [];
  const hashes = (await deps.hashes?.(id).catch(() => null)) ?? null;
  const languages = withChanges(rows, hashes);
  return {
    status: 200,
    body: { ok: true, on: why === null, configured: deps.configured, languages },
  };
}
