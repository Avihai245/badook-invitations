import 'server-only';
import type { User } from '@supabase/supabase-js';
import { cache } from 'react';
import { revalidateInvitationPageById } from '@/features/invitations/server/revalidate';
import { aiToolsAllowed, isAdminEmail, loadAccount } from '@/features/billing/server/account';
import {
  effectivePlan,
  isPlanId,
  planRank,
  type AccountPlanState,
  type PlanId,
} from '@/features/billing/plans';
import { DEMO_OWNER_ID } from '@/features/invitations/templates/demo-owner';
import { readTools, type ToolKey } from '@/features/invitations/lib/tools';
import { serverEnv, type ServerEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import type { FlagDeps } from './api';
import {
  FEATURES,
  NO_OVERRIDES,
  effectiveFeatures,
  isOptIn,
  readOverrides,
  type Feature,
  type FeatureInput,
  type FeatureSet,
} from './features';

/**
 * What this deployment offers: every feature but those switched off here (INVITES_FEATURES_OFF), the
 * ones that need an AI model when none is set up, and the face albums until they are approved
 * (INVITES_FACE_ALBUMS — biometric data, docs/features.md), and the planning section until its switch
 * (INVITES_PLANNING) is on. The design concepts (`art_direction`)
 * don't need the AI: without it they are composed from the photos (features/art-direction). The AI
 * photos with the people of honor (`ai_photos`) need OpenAI's image model (OPENAI_API_KEY).
 */
export function deploymentFeatures(env: ServerEnv = serverEnv()): Set<Feature> {
  const off = new Set(env.INVITES_FEATURES_OFF);
  const ai = !!env.ANTHROPIC_API_KEY && !!env.INVITES_AI_MODEL;
  return new Set(
    FEATURES.filter((f) => {
      if (off.has(f)) return false;
      if (f === 'face_albums') return env.INVITES_FACE_ALBUMS;
      if (f === 'gallery_ai' || f === 'translate_ai') return ai;
      if (f === 'ai_photos')
        return !!(env.INVITES_AI_IMAGE_API_KEY || env.OPENAI_API_KEY) && !!env.INVITES_AI_IMAGE_MODEL;
      // planning is rolled out with its own switch (INVITES_PLANNING), after its migrations are applied
      if (f.startsWith('planning')) return env.INVITES_PLANNING && (f !== 'planning_ai' || ai);
      return true;
    }),
  );
}

type Row = {
  overrides: unknown;
  ownerId: string;
  ownerEmail: string | null;
  plan: string;
  planStatus: AccountPlanState['planStatus'];
  planRenewsAt: string | null;
  /** the venue's gift on this event, while it is in force */
  gift?: EventGift | null;
  /** the package bought for this event, while it is in force (absent in an older database) */
  pass?: EventPass | null;
  /** the event has been and its memories are kept (absent in an older database) */
  memories?: boolean;
};

/** A venue's gift in force on an event: who gave it, and the moment it ends. */
export interface EventGift {
  venue: string;
  until: string;
}

/** The package bought for an event (billing/plans EVENT_PASS), in force until this moment. */
export interface EventPass {
  until: string;
}

/**
 * An event's inputs: its owner's plan in force (at least Pro, with a package of its own), the event's overrides, this deployment (null: no event) —
 * and, beside them, the tools the host chose for the event (invitations/lib/tools; null: never chose) and
 * the venue's gift and the package it has (null: none, or it ended).
 */
export async function featureInput(invitationId: string): Promise<
  | (FeatureInput & {
      ownerId: string;
      tools: ToolKey[] | null;
      eventGift?: EventGift | null;
      eventPass?: EventPass | null;
    })
  | null
> {
  const { data, error } = await serviceDb().rpc('invitation_features', { p_id: invitationId });
  if (error) throw new Error(`invitation_features: ${error.message}`);
  if (!data) return null;
  const r = data as Row;
  const admin = isAdminEmail(r.ownerEmail);
  const overrides = readOverrides(r.overrides);
  // the site's sample invitations show the whole product, the RSVP form too
  if (r.ownerId === DEMO_OWNER_ID) overrides.grant = [...new Set([...overrides.grant, 'rsvp' as const])];
  const own = effectivePlan(
    { plan: isPlanId(r.plan) ? r.plan : 'free', planStatus: r.planStatus, planRenewsAt: r.planRenewsAt },
    Date.now(),
    admin,
  );
  const plan = r.pass && planRank(own) < planRank('pro') ? 'pro' : own;
  return {
    ownerId: r.ownerId,
    plan,
    admin,
    overrides,
    gift: !!r.gift,
    eventGift: r.gift ?? null,
    eventPass: r.pass ?? null,
    memories: !!r.memories,
    available: deploymentFeatures(),
    tools: readTools(
      r.overrides && typeof r.overrides === 'object' ? (r.overrides as Record<string, unknown>).tools : null,
    ),
  };
}

/**
 * What a host's account may use before there is an event (the wizard's languages, the gallery's
 * "design it for me"): their plan in force and this deployment, without an event's own choices.
 */
export async function accountFeatures(
  user: Pick<User, 'id' | 'email'>,
): Promise<{ features: Set<Feature>; admin: boolean; plan: PlanId }> {
  const account = await loadAccount(user);
  const features = effectiveFeatures({
    plan: account.effective,
    admin: account.admin,
    overrides: NO_OVERRIDES,
    available: deploymentFeatures(),
  });
  return { features, admin: account.admin, plan: account.effective };
}

/**
 * What an event may use now — for the guest's pages and the host's screens alike. Asked once per
 * request (React cache): a guest's page asks it for its presentation, its "listen" and its extras.
 * Outside a render (a route handler) each call reads anew.
 */
export const featuresFor = cache(async (invitationId: string): Promise<FeatureSet> => {
  const input = await featureInput(invitationId);
  return input ? effectiveFeatures(input) : new Set();
});

/** The gift and the package an event has in force (its limits: billing/plans eventLimits). */
export async function eventExtras(invitationId: string): Promise<{ gift: boolean; pass: boolean }> {
  const input = await featureInput(invitationId);
  return { gift: !!input?.gift, pass: !!input?.eventPass };
}

/** Whether the AI tools may be used on this event of the user's: their plan has them, or its package does. */
export const eventAiAllowed = async (
  user: Pick<User, 'id' | 'email'>,
  invitationId: string,
): Promise<boolean> => (await aiToolsAllowed(user)) || (await eventExtras(invitationId)).pass;

/** A feature changed: the event's cached guest page shows the change now, not when its cache ends. */
function refreshGuestPage(invitationId: string) {
  return revalidateInvitationPageById(invitationId).catch((err) =>
    console.error('[flags] the guest page could not be refreshed', err),
  );
}

export const flagDeps: FlagDeps = {
  input: featureInput,
  async setOff(invitationId, ownerId, feature, off) {
    // an OPT_IN feature is turned on (and off) explicitly: its own list, and the off list besides
    const { data, error } = isOptIn(feature)
      ? await serviceDb().rpc('invitation_feature_on', {
          p_id: invitationId,
          p_owner: ownerId,
          p_feature: feature,
          p_on: !off,
        })
      : await serviceDb().rpc('invitation_feature_off', {
          p_id: invitationId,
          p_owner: ownerId,
          p_feature: feature,
          p_off: off,
        });
    if (error) throw new Error(`invitation_feature_${isOptIn(feature) ? 'on' : 'off'}: ${error.message}`);
    await refreshGuestPage(invitationId);
    return data ? readOverrides(data) : null;
  },
};

/**
 * The platform grants a feature to one event beyond its plan (an admin, a partner), or takes the
 * grant back. Server only; never on a host's request.
 */
export async function grantFeature(invitationId: string, feature: Feature, grant: boolean) {
  const { data, error } = await serviceDb().rpc('invitation_feature_grant', {
    p_id: invitationId,
    p_feature: feature,
    p_grant: grant,
  });
  if (error) throw new Error(`invitation_feature_grant: ${error.message}`);
  await refreshGuestPage(invitationId);
  return data ? readOverrides(data) : null;
}
