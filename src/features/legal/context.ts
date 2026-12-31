import 'server-only';
import { planPrices } from '@/features/billing/server/account';
import { publicPassPrice } from '@/features/billing/server/event-pass';
import { deploymentFeatures } from '@/features/flags/server';
import { serverEnv } from '@/lib/env';
import type { UiLocale } from '@/lib/i18n/app';
import { isIsoDate } from './readiness';
import { LEGAL_VERSIONS } from './registry';
import { legalStatus } from './status';
import type { LegalContext } from './types';

export { legalStatus };

/** A date (ISO) as the legal pages show it. */
export function formatDate(iso: string, locale: UiLocale): string {
  // a date the deployment mistyped must not take the legal pages down: show it as typed
  if (!isIsoDate(iso)) return iso;
  return new Intl.DateTimeFormat(locale === 'he' ? 'he-IL' : 'en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`));
}

/** The date version 1 took effect (registry.ts). */
const LEGAL_V1_EFFECTIVE = '2026-10-10';

/** The date a version took effect (ISO): the registry's for those before version 2, the deployment's for it. */
export function effectiveOf(version: string): string {
  const own = LEGAL_VERSIONS.terms.find((v) => v.version === version)?.effective;
  return own ?? legalStatus().effective ?? LEGAL_V1_EFFECTIVE;
}

/**
 * The operator's details for the policies, from the deployment's settings. `version` selects the
 * version being rendered (its own effective date is shown); the default is the one in force.
 */
export function legalContext(locale: UiLocale, version?: string): LegalContext {
  const env = serverEnv();
  const prices = planPrices();
  const status = legalStatus();
  const v = version ?? (status.active ? '2' : '1');
  const iso = effectiveOf(v);
  return {
    locale,
    brand: env.INVITES_BRAND_NAME,
    site: env.INVITES_PUBLIC_BASE_URL,
    operator: {
      name: env.INVITES_LEGAL_NAME.trim(),
      id: env.INVITES_LEGAL_ID.trim(),
      address: env.INVITES_LEGAL_ADDRESS.trim(),
      phone: env.INVITES_LEGAL_PHONE.trim(),
      email: env.INVITES_SUPPORT_EMAIL.trim(),
    },
    a11y: {
      name: env.INVITES_ACCESSIBILITY_COORDINATOR.trim(),
      phone: env.INVITES_ACCESSIBILITY_PHONE.trim(),
      email: env.INVITES_ACCESSIBILITY_EMAIL.trim(),
      manualReview: env.INVITES_ACCESSIBILITY_REVIEW_DATE
        ? formatDate(env.INVITES_ACCESSIBILITY_REVIEW_DATE, locale)
        : '',
    },
    privacyEmail: env.INVITES_PRIVACY_EMAIL.trim() || env.INVITES_SUPPORT_EMAIL.trim(),
    prices: { pro: prices.pro, business: prices.business, event: publicPassPrice() },
    updated: formatDate(iso, locale),
    version: v,
    faceSearch: deploymentFeatures(env).has('face_albums'),
  };
}
