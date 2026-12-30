import 'server-only';
import { cookies } from 'next/headers';
import { CONSENT_COOKIE, parseConsent } from '@/features/site/consent-cookie';
import { marketingConfig } from './config';
import { SIGNUP_COOKIE, SIGNUP_COOKIE_SECONDS, type SignupMethod } from './signup';

/** Leaves the sign-up for the next page to count; never gets in the way of signing up. */
export async function leaveSignup(method: SignupMethod): Promise<void> {
  try {
    if (!marketingConfig()) return;
    const jar = await cookies();
    // someone who was asked and said no; the browser decides the rest (it knows where the visitor is)
    const choice = parseConsent(jar.get(CONSENT_COOKIE)?.value);
    if (choice?.marketing === false && !choice.seen) return;
    jar.set(SIGNUP_COOKIE, method, { maxAge: SIGNUP_COOKIE_SECONDS, path: '/', sameSite: 'lax' });
  } catch (err) {
    console.error('[marketing] sign-up', err);
  }
}
