import 'server-only';
import type { User } from '@supabase/supabase-js';
import type { Entitlements } from '@/features/invitations/server/host-api';
import { serverEnv } from '@/lib/env';
import { serviceDb } from '@/lib/supabase/server';
import {
  PLAN_LIMITS,
  effectivePlan,
  limitsWithPasses,
  type PlanDiscount,
  type PlanId,
  type PlanLimits,
} from '../plans';

/** accounts row as account_json returns it (supabase/migrations/*_guests_accounts_messaging.sql). */
export interface AccountRecord {
  userId: string;
  fullName: string | null;
  /** the Google account's profile photo (null: signed up with email, or Google gave none) */
  avatarUrl: string | null;
  phone: string | null;
  plan: PlanId;
  planStatus: 'active' | 'trialing' | 'past_due' | 'canceled';
  planRenewsAt: string | null;
  billingProvider: string | null;
  /** the provider's id of the monthly charge (server only — never sent to the browser) */
  billingSubscriptionId: string | null;
  hasSubscription: boolean;
  credits: number;
  source: string;
  createdAt: string;
  activeInvitations: number;
  /** of them, those with a package of their own in force (absent in an older database) */
  eventPasses?: number;
  /** a partner's discount on plans, as stored (discountActive says whether a purchase gets it now) */
  discount: PlanDiscount | null;
  /** what the plan in force is charged each month: the price it was bought at (null: not recorded) */
  planPrice: number | null;
}

/** The account with what it may do right now. */
export interface AccountView extends AccountRecord {
  email: string | null;
  /** the plan in force (a canceled plan until its period ends; admins: the top plan) */
  effective: PlanId;
  limits: PlanLimits;
  admin: boolean;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await serviceDb().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

export interface BillingPatch {
  plan?: PlanId;
  planStatus?: AccountRecord['planStatus'];
  planRenewsAt?: string | null;
  billingProvider?: string;
  billingCustomerId?: string;
  billingSubscriptionId?: string | null;
}

export const accountDb = {
  get: (userId: string) => rpc<AccountRecord | null>('account_get', { p_user_id: userId }),
  update: (userId: string, fullName: string, phone: string | null) =>
    rpc<AccountRecord | null>('account_update', { p_user_id: userId, p_full_name: fullName, p_phone: phone }),
  /** applies a payment event once; false = seen before */
  billingApply: (event: {
    id: string;
    provider: string;
    type: string;
    userId: string | null;
    patch: BillingPatch;
    credits: number;
    payload: unknown;
    /** what was paid for, and how much (a renewal in the billing history) */
    product?: string | null;
    amount?: number | null;
  }) =>
    rpc<boolean>('billing_apply', {
      p_event_id: event.id,
      p_provider: event.provider,
      p_type: event.type,
      p_user_id: event.userId,
      p_patch: event.patch,
      p_credits: event.credits,
      p_payload: event.payload ?? {},
      p_product: event.product ?? null,
      p_amount: event.amount ?? null,
    }),
  /** the active-invitations limit the database enforces on the write itself (null: unlimited) */
  noteInvitationLimit: (userId: string, limit: number | null) =>
    rpc<null>('account_note_limit', { p_user_id: userId, p_limit: limit }),
  byBilling: (provider: string, subscriptionId: string | null, customerId: string | null) =>
    rpc<string | null>('account_by_billing', {
      p_provider: provider,
      p_subscription_id: subscriptionId,
      p_customer_id: customerId,
    }),
  creditsAdd: (userId: string, count: number, reason: 'admin' | 'plan_grant', ref: string) =>
    rpc<number | null>('credits_add', { p_user_id: userId, p_count: count, p_reason: reason, p_ref: ref }),
  byEmail: (email: string) => rpc<string | null>('user_id_by_email', { p_email: email }),
};

export function isAdminEmail(email: string | null | undefined): boolean {
  return !!email && serverEnv().INVITES_ADMIN_EMAILS.includes(email.toLowerCase());
}

/** The signed-in user's account with its plan in force and limits (created on first use). */
export async function loadAccount(user: Pick<User, 'id' | 'email'>): Promise<AccountView> {
  const record = await accountDb.get(user.id);
  if (!record) throw new Error('account_get: no such user');
  const admin = isAdminEmail(user.email);
  const effective = effectivePlan(record, Date.now(), admin);
  const limits = limitsWithPasses(PLAN_LIMITS[effective], record.eventPasses ?? 0);
  return { ...record, email: user.email ?? null, effective, limits, admin };
}

/**
 * What the user's plan allows now — the host API's limits (invitations, premium designs). The
 * invitations limit is also handed to the database, which enforces it on the insert itself (two
 * creates at the same moment can't both pass this check and exceed it).
 */
export async function entitlementsFor(user: Pick<User, 'id' | 'email'>): Promise<Entitlements> {
  const account = await loadAccount(user);
  await accountDb
    .noteInvitationLimit(user.id, account.limits.activeInvitations)
    .catch((err) => console.error('[billing] account_note_limit', err));
  return {
    activeInvitations: account.limits.activeInvitations,
    used: account.activeInvitations,
    premiumTemplates: account.limits.premiumTemplates,
    removeBranding: account.limits.removeBranding,
  };
}

/**
 * Whether the user's plan has the AI tools (PlanLimits.aiTools): every endpoint behind them asks this, or,
 * about one event, eventAiAllowed (flags/server), which knows the package bought for it.
 */
export const aiToolsAllowed = async (user: Pick<User, 'id' | 'email'>): Promise<boolean> =>
  (await loadAccount(user)).limits.aiTools;

/** The agent chat is the account's, not one event's: a package on any of its events opens it. */
export const chatAllowed = async (user: Pick<User, 'id' | 'email'>): Promise<boolean> => {
  const account = await loadAccount(user);
  return account.limits.aiTools || (account.eventPasses ?? 0) > 0;
};

/** Monthly plan prices (shekels incl. VAT) from the configuration. */
export function planPrices(): Record<PlanId, number> {
  const env = serverEnv();
  return { free: 0, pro: env.INVITES_PRICE_PRO, business: env.INVITES_PRICE_BUSINESS };
}
