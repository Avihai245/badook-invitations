/**
 * The visitor's cookie choice, kept for a year in the first-party `cookie_consent` cookie (the banner:
 * CookieConsent.client.tsx). External content is on until the visitor turns it off; marketing measurement
 * (features/marketing) is the other way round — off until the visitor allows it. A choice made before
 * marketing measurement was offered has no `marketing`: the banner asks again, and until then it is off.
 * Session recording (features/recording) works the same way, with `recording`; guests' pages ask about it
 * alone (GuestNotice.client.tsx).
 */
export interface Consent {
  v: 2;
  media: boolean;
  /** marketing measurement was allowed (true) or refused (false); missing: never asked */
  marketing?: boolean;
  /** session recording was allowed (true) or refused (false); missing: never asked */
  recording?: boolean;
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
      at: String(value.at ?? ''),
    };
  } catch {
    return null;
  }
}
