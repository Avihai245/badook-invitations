import 'server-only';
import { after, NextResponse } from 'next/server';
import { entitlementsFor, isAdminEmail } from '@/features/billing/server/account';
import type { Feature } from '@/features/flags/features';
import { accountFeatures, eventExtras, featuresFor } from '@/features/flags/server';
import { invitationsEnabled } from '@/lib/feature';
import { readCappedText } from '@/lib/read-body';
import { broadcastRefresh } from '@/lib/live/broadcast';
import type { User } from '@supabase/supabase-js';
import { getSessionUser } from '@/lib/supabase/session';
import { voiceDeps } from '@/features/voice/server/deps';
import { processVoice, queueVoice } from '@/features/voice/server/voice';
import { getTemplate } from '../templates/registry';
import { translationRows } from '../translate/deps';
import { cinematicFor } from './cinematic';
import type { ApiResult, HostDeps } from './host-api';
import { hostDb } from './host-db';
import { revalidateInvitationPage } from './revalidate';

const NO_STORE = { 'cache-control': 'no-store' };
/** Drafts are a few KB; this only stops abuse. */
export const MAX_JSON_BYTES = 512 * 1024;

const json = (status: number, body: unknown) => NextResponse.json(body, { status, headers: NO_STORE });

export const hostDeps: HostDeps = {
  db: hostDb,
  template: getTemplate,
  revalidate: revalidateInvitationPage,
  now: () => Date.now(),
  translations: translationRows,
  broadcast: (channel, kind) => broadcastRefresh(channel, kind, fetch, 'invitations'),
  // the invitation read aloud: after the answer, never in its way (features/voice)
  voice: (id, ownerId, doc) =>
    after(async () => {
      const deps = voiceDeps();
      if (await queueVoice(id, ownerId, doc, deps)) await processVoice(id, deps).catch(() => undefined);
    }),
};

/**
 * The host API's dependencies for one request of this user, with every gate: the plan's limits, the
 * event's features, the cinematic and live gallery checks, admin. Read lazily, once per request.
 * The agent (features/agent) builds its tools' dependencies here too, so it is gated exactly like the
 * screens.
 */
export function hostDepsFor(user: Pick<User, 'id' | 'email'>): HostDeps {
  // the plan's limits, read only by the handlers that need them
  let entitlements: ReturnType<typeof entitlementsFor> | null = null;
  const features = new Map<string, Promise<ReadonlySet<Feature>>>();
  return {
    ...hostDeps,
    entitlements: () => (entitlements ??= entitlementsFor(user)),
    extras: eventExtras,
    // an event's features (or, for a new one, the host's plan's), read once per request
    features: (id) => {
      const key = id ?? '';
      let pending = features.get(key);
      if (!pending)
        features.set(key, (pending = id ? featuresFor(id) : accountFeatures(user).then((a) => a.features)));
      return pending;
    },
    cinematic: cinematicFor,
    liveGallery: async (invitationId) => (await featuresFor(invitationId)).has('live_gallery'),
    admin: isAdminEmail(user.email),
  };
}

/**
 * Wraps a host API route: feature flag, JSON-only bodies (a cross-site form can't post here; with the
 * SameSite=Lax session cookie that closes CSRF), size cap, a verified user, no caching, and no
 * internal errors leaking to the client.
 */
export async function hostRoute(
  request: Request,
  handler: (
    userId: string,
    body: unknown,
    deps: HostDeps,
    user: { id: string; email: string | null },
  ) => Promise<ApiResult>,
  /** a larger body for the few routes that take one (the design studio's photos) */
  { maxBytes = MAX_JSON_BYTES }: { maxBytes?: number } = {},
): Promise<Response> {
  if (!invitationsEnabled()) return json(404, { ok: false, code: 'not_found' });
  let body: unknown = undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json'))
      return json(415, { ok: false, code: 'unsupported_media_type' });
    const text = await readCappedText(request, maxBytes);
    if (text === null) return json(413, { ok: false, code: 'too_large' });
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return json(400, { ok: false, code: 'invalid_json' });
    }
  }
  const user = await getSessionUser();
  if (!user) return json(401, { ok: false, code: 'unauthorized' });
  try {
    const deps = hostDepsFor(user);
    const result = await handler(user.id, body, deps, { id: user.id, email: user.email ?? null });
    return json(result.status, result.body);
  } catch (err) {
    console.error('[host api]', request.method, new URL(request.url).pathname, err);
    return json(500, { ok: false, code: 'server_error' });
  }
}
