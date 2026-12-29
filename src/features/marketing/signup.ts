/**
 * A sign-up that ends in a redirect (Google, or no email confirmation) can't be counted by the page it
 * started on: the server leaves this short-lived cookie, and the next measured page counts it once and
 * removes it (Marketing.client.tsx). Set only for a visitor who allowed marketing measurement.
 */
export const SIGNUP_COOKIE = 'badook_signup';
export const SIGNUP_COOKIE_SECONDS = 600;

export type SignupMethod = 'email' | 'google';

/** A Google sign-in that just opened the account (not a returning visitor's). */
export function isNewGoogleAccount(
  user: { created_at?: string; app_metadata?: { provider?: string } } | null | undefined,
  now: number,
): boolean {
  if (user?.app_metadata?.provider !== 'google' || !user.created_at) return false;
  const age = now - Date.parse(user.created_at);
  return age >= -60_000 && age < 5 * 60_000;
}
