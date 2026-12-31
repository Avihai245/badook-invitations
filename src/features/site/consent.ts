import { useSyncExternalStore } from 'react';
import { CONSENT_COOKIE, parseConsent, type Consent } from './consent-cookie';
import { asksFirst } from './region';

/** The visitor's cookie choice in the browser (what it holds: consent-cookie.ts, which the server reads too). */
export const CONSENT_CHANGED = 'cookies:change';
const YEAR = 60 * 60 * 24 * 365;

export function readConsent(): Consent | null {
  if (typeof document === 'undefined') return null;
  return parseConsent(
    document.cookie
      .split('; ')
      .find((c) => c.startsWith(`${CONSENT_COOKIE}=`))
      ?.slice(CONSENT_COOKIE.length + 1),
  );
}

let cached: Consent | null | undefined;
const snapshot = () => (cached === undefined ? (cached = readConsent()) : cached);

/** Keeps a choice. What it doesn't mention stays as it was. */
export function saveConsent(choice: {
  media: boolean;
  marketing?: boolean;
  recording?: boolean;
  seen?: true;
}) {
  const before = readConsent();
  const marketing = choice.marketing ?? before?.marketing;
  const recording = choice.recording ?? before?.recording;
  const value: Consent = {
    v: 2,
    media: choice.media,
    ...(marketing === undefined ? {} : { marketing }),
    ...(recording === undefined ? {} : { recording }),
    ...((choice.seen ?? before?.seen) ? { seen: true as const } : {}),
    at: new Date().toISOString(),
  };
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(JSON.stringify(value))}; Max-Age=${YEAR}; Path=/; SameSite=Lax${secure}`;
  cached = value;
  window.dispatchEvent(new Event(CONSENT_CHANGED));
}

/** The visitor's choice (null: not made yet, or during server rendering). */
export function useConsent(): Consent | null {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(CONSENT_CHANGED, onChange);
      return () => window.removeEventListener(CONSENT_CHANGED, onChange);
    },
    snapshot,
    () => null,
  );
}

/** Measurement or recordings may run: always, but where a permission is needed first (region.ts). */
export const measureAllowed = (consent: Consent | null, what: 'marketing' | 'recording'): boolean =>
  !asksFirst() || consent?.[what] === true;

/** External content may load: on until the visitor turns it off. */
export const mediaAllowed = (consent: Consent | null): boolean => consent?.media ?? true;
