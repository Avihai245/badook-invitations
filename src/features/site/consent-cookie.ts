/**
 * The visitor's cookie choice, kept for a year in the first-party `cookie_consent` cookie (the banner:
 * CookieConsent.client.tsx). External content is on until the visitor turns it off. Marketing measurement
 * (features/marketing) and session recordings (features/recording) run without a choice, and the notice says
 * so once (`seen`); only where a permission is needed first (region.ts) do `marketing` and `recording` count,
 * and are off until the visitor allows them.
 */
export interface Consent {
  v: 2;
  media: boolean;
  /** marketing measurement was allowed (true) or refused (false); missing: never asked */
  marketing?: boolean;
  /** session recording was allowed (true) or refused (false); missing: never asked */
  recording?: boolean;
  /** the short notice was closed: the site uses cookies, also to measure */
  seen?: true;
  /** ISO date of the choice */
  at: string;
}

export const CONSENT_COOKIE = 'cookie_consent';

/** The cookie's value (as stored, URL-encoded) → the choice; null when there is none or it is an older one. */
export function parseConsent(raw: string | undefined): Consent | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw)) as Partial<Consent>;
    if (value.v !== 2 || typeof value.media !== 'boolean') return null;
    return {
      v: 2,
      media: value.media,
      ...(typeof value.marketing === 'boolean' ? { marketing: value.marketing } : {}),
      ...(typeof value.recording === 'boolean' ? { recording: value.recording } : {}),
      ...(value.seen === true ? { seen: true as const } : {}),
      at: String(value.at ?? ''),
    };
  } catch {
    return null;
  }
}
