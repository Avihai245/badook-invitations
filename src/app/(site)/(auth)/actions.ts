'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { adminDb } from '@/features/admin/server/db';
import { nudgeAfter } from '@/features/admin/server/nudge';
import { recordAcceptance } from '@/features/billing/server/legal-acceptance';
import { legalStatus } from '@/features/legal/context';
import { leaveSignup } from '@/features/marketing/signup-cookie';
import type { AppDict } from '@/lib/i18n/app';
import { requestBaseUrl } from '@/lib/request-url';
import { ACT_AS_COOKIE } from '@/lib/supabase/act-as-token';
import {
  emailLinkType,
  loginPath,
  newAccountTarget,
  RESET_PATH,
  signedInTarget,
} from '@/lib/supabase/auth-paths';
import { googleSignInEnabled } from '@/lib/supabase/providers';
import { getActingAs, safeNext, sessionDb } from '@/lib/supabase/session';

export type AuthErrorKey = keyof AppDict['auth']['errors'] | keyof AppDict['accountPage']['auth']['errors'];
/** `email` and `name` go back into the form after an error: React clears a form once its action ran. */
export type AuthState = {
  error?: AuthErrorKey;
  sent?: boolean;
  /** the new password is saved (the form says so, then offers the way on) */
  updated?: boolean;
  email?: string;
  name?: string;
} | null;

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const MIN_PASSWORD = 8;

/** Supabase Auth error → a message key (never the raw provider text). */
function errorKey(error: { code?: string; status?: number }): AuthErrorKey {
  switch (error.code) {
    case 'invalid_credentials':
      return 'invalid_credentials';
    case 'email_not_confirmed':
      return 'email_not_confirmed';
    case 'user_already_exists':
    case 'email_exists':
      return 'user_already_exists';
    case 'weak_password':
      return 'weak_password';
    case 'email_address_invalid':
    case 'validation_failed':
      return 'invalid_email';
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return 'rate_limited';
    // the Badook team suspended the account's sign-in (the admin console)
    case 'user_banned':
      return 'suspended';
  }
  return error.status === 429 ? 'rate_limited' : 'generic';
}

const field = (form: FormData, name: string) => String(form.get(name) ?? '');
/**
 * Where Supabase sends the visitor back to (emails, Google): the address this request came in on — the
 * one their session cookie belongs to, and on Supabase's allow list (docs/google-sign-in.md).
 */
const callbackUrl = async (next: string) =>
  `${await requestBaseUrl()}/auth/callback?next=${encodeURIComponent(next)}`;

export async function signIn(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = field(form, 'email').trim();
  if (!EMAIL_RE.test(email)) return { error: 'invalid_email', email };
  const db = await sessionDb();
  const { error } = await db.auth.signInWithPassword({ email, password: field(form, 'password') });
  if (error) return { error: errorKey(error), email };
  redirect(signedInTarget(safeNext(form.get('next'))));
}

/**
 * A new account; then `next` (e.g. the checkout of the plan chosen on the home page). Google sign-in
 * and accounts opened by a partner have no acceptance step: nothing is recorded for them.
 */
export async function signUp(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = field(form, 'email').trim();
  const password = field(form, 'password');
  const name = field(form, 'name').trim().slice(0, 80);
  // a hand-made ?next=/login would land on the events under the sign-in page's address
  const next = signedInTarget(safeNext(form.get('next')));
  if (!EMAIL_RE.test(email)) return { error: 'invalid_email', email, name };
  if (password.length < MIN_PASSWORD) return { error: 'weak_password', email, name };
  // version 2 of the legal documents: no account without the box ticked (the form checks it too)
  const legal = legalStatus().active;
  if (legal && form.get('accept') !== 'yes') return { error: 'terms_required', email, name };
  const db = await sessionDb();
  const { data, error } = await db.auth.signUp({
    email,
    password,
    options: { data: name ? { name } : {}, emailRedirectTo: await callbackUrl(next) },
  });
  if (error) return { error: errorKey(error), email, name };
  // a new account: the admin console's numbers and feed
  nudgeAfter('user');
  // the evidence of the acceptance; an address that already has an account comes back with no
  // identities (Supabase hides that it exists), and there is nothing to record for it
  if (legal && data.user && data.user.identities?.length !== 0)
    await recordAcceptance(data.user.id, 'signup');
  // Email confirmation off → signed in right away; on → "check your inbox".
  if (data.session) {
    await leaveSignup('email');
    redirect(next);
  }
  return { sent: true, email };
}

/**
 * The sign-up email again (it went to spam, or never came). The same answer whether or not the address
 * waits for one (no account enumeration) — except rate limits: Supabase sends one a minute.
 */
export async function resendSignup(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = field(form, 'email').trim();
  if (!EMAIL_RE.test(email)) return { error: 'invalid_email', email };
  const next = signedInTarget(safeNext(form.get('next')));
  const db = await sessionDb();
  const { error } = await db.auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: await callbackUrl(next) },
  });
  if (error && errorKey(error) === 'rate_limited') return { error: 'rate_limited', email };
  return { sent: true, email };
}

/**
 * "Continue with Google": Supabase sends the visitor to Google and back to /auth/callback with a code
 * (PKCE — the verifier waits in a cookie). A Google account with the email of an existing account
 * signs into that account. Checked first: the button may still be on a page from before Google was
 * switched off in Supabase — then, like any failure here, back to the sign-in page with a message.
 */
export async function signInWithGoogle(form: FormData): Promise<void> {
  const next = safeNext(form.get('next'));
  let target = loginPath({ error: 'oauth_failed', next });
  try {
    if (await googleSignInEnabled({ fresh: true })) {
      const db = await sessionDb();
      const { data, error } = await db.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: await callbackUrl(next),
          skipBrowserRedirect: true,
          queryParams: { prompt: 'select_account' },
        },
      });
      if (!error && data?.url) target = data.url;
    }
  } catch (err) {
    console.error('[auth] Google sign-in', err);
  }
  redirect(target);
}

export async function requestPasswordReset(_prev: AuthState, form: FormData): Promise<AuthState> {
  const email = field(form, 'email').trim();
  if (!EMAIL_RE.test(email)) return { error: 'invalid_email', email };
  const db = await sessionDb();
  const { error } = await db.auth.resetPasswordForEmail(email, {
    redirectTo: await callbackUrl(RESET_PATH),
  });
  // Same answer whether or not the account exists (no account enumeration) — except rate limits.
  if (error && errorKey(error) === 'rate_limited') return { error: 'rate_limited', email };
  return { sent: true, email };
}

export async function updatePassword(_prev: AuthState, form: FormData): Promise<AuthState> {
  const password = field(form, 'password');
  // a staff member acting as a customer is signed in as themself: never their password from here
  if (await getActingAs()) return { error: 'session_missing' };
  if (password.length < MIN_PASSWORD) return { error: 'weak_password' };
  const db = await sessionDb();
  const { data } = await db.auth.getUser();
  if (!data.user) return { error: 'session_missing' };
  const { error } = await db.auth.updateUser({ password });
  if (error) return { error: errorKey(error) };
  return { updated: true };
}

/** Hashed one-time tokens (Supabase's are hex; nothing else is sent on). */
const TOKEN_HASH_RE = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * "Continue to Badook" on a one-time sign-in link from Badook Events (docs/partner-api.md): the link
 * only opens a page, and the token is used on this click — so a mail scanner or a chat app's link
 * preview opening the link doesn't use it up.
 */
export async function continueWithLink(form: FormData): Promise<void> {
  const tokenHash = field(form, 'token_hash');
  const next = signedInTarget(safeNext(form.get('next')));
  let target = loginPath({ error: 'link_expired', next });
  if (TOKEN_HASH_RE.test(tokenHash)) {
    try {
      const db = await sessionDb();
      const { error } = await db.auth.verifyOtp({ type: 'magiclink', token_hash: tokenHash });
      if (!error) target = next;
    } catch (err) {
      console.error('[auth] sign-in link', err);
    }
  }
  redirect(target);
}

/**
 * The button in the sign-up and password reset emails (/auth/confirm): confirms the address and signs in,
 * in whichever browser it opened. A link used before, by someone signed in here already (the email opened
 * twice), just goes on.
 */
export async function confirmEmailLink(form: FormData): Promise<void> {
  const tokenHash = field(form, 'token_hash');
  const type = emailLinkType(form.get('type'));
  const next = signedInTarget(safeNext(form.get('next')));
  let target = loginPath({ error: 'link_expired', next });
  if (type && TOKEN_HASH_RE.test(tokenHash)) {
    try {
      const db = await sessionDb();
      const { error } = await db.auth.verifyOtp({ type, token_hash: tokenHash });
      if (!error) {
        if (type === 'signup') nudgeAfter('user');
        target = type === 'recovery' ? RESET_PATH : newAccountTarget(next);
      } else if (error.code === 'user_banned') {
        target = loginPath({ error: 'suspended', next });
      } else if (type === 'signup' && (await db.auth.getUser()).data.user) {
        target = next;
      }
    } catch (err) {
      console.error('[auth] email link', err);
      target = loginPath({ error: 'generic', next });
    }
  }
  redirect(target);
}

export async function signOut(): Promise<void> {
  // acting as a customer: "sign out" ends that, and the staff member stays signed in as themself
  const acting = await getActingAs();
  if (acting) {
    (await cookies()).delete(ACT_AS_COOKIE);
    await adminDb
      .auditAdd(acting.staff.id, 'users.act_as_end', 'user', acting.target.id, {})
      .catch((err) => console.error('[admin] act as: end', err));
    redirect(`/app/admin/users/${acting.target.id}`);
  }
  const db = await sessionDb();
  await db.auth.signOut();
  redirect('/login');
}
