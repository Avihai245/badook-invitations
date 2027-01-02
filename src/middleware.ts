import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { legacyRedirect } from '@/lib/legacy-host';
import {
  SIGNED_IN_COOKIE,
  authAnswerRedirect,
  isSuspended,
  loginPath,
  sessionCookieOptions,
  signedInCookie,
  signedInLanding,
} from '@/lib/supabase/auth-paths';
import { VERIFIED_USER_HEADER, signVerifiedUser } from '@/lib/supabase/verified-user';

/**
 * Runs on the Node.js runtime — no Edge anywhere (MASTER_PROMPT §1.1 rule 4). Only the host app and the
 * dev pages go through it: the public invitation (/i/…) and the RSVP endpoint never do, so they stay
 * cacheable (responses to middleware rewrites are `private, no-store`) — except for a visit that
 * carries Supabase Auth's answer (below), which is sent on and never rendered.
 *
 * Host app: refreshes the Supabase session cookies (@supabase/ssr) and sends signed-out visitors of
 * /app/… to /login (and signed-in visitors of /login or /signup to where they were going — `next`, the
 * plan they chose — or their invitations). The home page is static and never goes through here (it
 * sends signed-in visitors on from <head>: features/site/home/home-boot.ts).
 *
 * Supabase falls back to the Site URL (the home page) when a sign-in redirect isn't on its allow list:
 * `/?code=…`, `/?token_hash=…`, `/?error=…&error_code=…` on any page outside /auth and /api go on to
 * /auth/callback with the same query.
 */
/**
 * Read at request time: a literal `process.env.NEXT_PUBLIC_*` is inlined by `next build`, which would
 * freeze whatever the build machine had (e.g. .env.local) instead of the deployment's values.
 */
const runtimeEnv = (name: string): string | undefined => process.env[name] || undefined;

export async function middleware(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  // the former address (invitations.badooks.com) → the configured one, same path and query (legacy-host.ts)
  const moved = legacyRedirect(
    request.headers.get('x-forwarded-host') ?? request.headers.get('host'),
    runtimeEnv('INVITES_PUBLIC_BASE_URL'),
    pathname + search,
  );
  if (moved) return NextResponse.redirect(moved, 308);
  const answer = authAnswerRedirect(pathname, searchParams);
  if (answer) return NextResponse.redirect(new URL(answer, request.url));
  if (pathname.startsWith('/dev')) {
    const response = NextResponse.next();
    response.headers.set('x-invites-middleware', 'nodejs');
    return response;
  }

  const url = runtimeEnv('NEXT_PUBLIC_SUPABASE_URL');
  const key = runtimeEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request });
  const cookieOptions = sessionCookieOptions(runtimeEnv('INVITES_PUBLIC_BASE_URL'));
  const supabase = createServerClient(url, key, {
    cookieOptions,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  // The app's screens (/app/…): getClaims() refreshes an expired session and verifies the token's
  // signature locally (the project's keys are asymmetric; their public half is fetched once and cached),
  // so a move between screens no longer waits on a round trip to Supabase Auth here: the app's server
  // and the database are an ocean apart, and every screen and every prefetch came through this line.
  // The screens' own layout still asks Supabase Auth (getRealUser): a suspended user is sent to /login
  // there, and /login (below) asks Auth, signs them out and keeps them there. A claim that can't be
  // checked here (the keys out of reach) falls back to asking Auth.
  // Sign-in and sign-up pages and the auth answers: getUser() verifies the token with Supabase Auth.
  const found = await (async (): Promise<{ id: string; banned_until?: string | null } | null> => {
    if (pathname.startsWith('/app')) {
      const { data, error } = await supabase.auth.getClaims();
      if (!error) return data?.claims?.sub ? { id: data.claims.sub } : null;
    }
    return (await supabase.auth.getUser()).data.user;
  })();
  // a user whose sign-in the team suspended (the admin console) is signed out now — Supabase Auth
  // refuses them a new session, but the one they hold would last until its token expires
  const suspended = isSuspended(found);
  if (suspended) await supabase.auth.signOut().catch(() => undefined);
  const user = suspended ? null : found;

  // the home page's "signed in?" marker follows the session (auth-paths.ts SIGNED_IN_COOKIE)
  const marked = (res: NextResponse) => {
    if (user || request.cookies.has(SIGNED_IN_COOKIE)) {
      const marker = signedInCookie(!!user, cookieOptions.secure);
      res.cookies.set(SIGNED_IN_COOKIE, marker.value, marker.options);
    }
    return res;
  };
  const redirectTo = (path: string) => {
    const target = NextResponse.redirect(new URL(path, request.url));
    for (const cookie of response.cookies.getAll()) target.cookies.set(cookie);
    return marked(target);
  };
  if (!user && pathname.startsWith('/app')) {
    return redirectTo(
      suspended
        ? loginPath({ error: 'suspended', next: pathname + search })
        : `/login?next=${encodeURIComponent(pathname + search)}`,
    );
  }
  if (user && (pathname === '/' || pathname === '/login' || pathname === '/signup'))
    return redirectTo(signedInLanding(pathname, searchParams));
  // a page being read gets the answer with the request instead of asking Supabase again (verified-user.ts);
  // never a server action's, which may change who is signed in
  const verified =
    user && request.method === 'GET' && pathname.startsWith('/app')
      ? signVerifiedUser(runtimeEnv('SUPABASE_SECRET_KEY'), user)
      : null;
  if (!verified && !request.headers.has(VERIFIED_USER_HEADER)) return marked(response);
  const headers = new Headers(request.headers);
  // whatever the visitor sent under this name goes no further
  headers.delete(VERIFIED_USER_HEADER);
  if (verified) headers.set(VERIFIED_USER_HEADER, verified);
  const forwarded = NextResponse.next({ request: { headers } });
  for (const cookie of response.cookies.getAll()) forwarded.cookies.set(cookie);
  return marked(forwarded);
}

export const config = {
  runtime: 'nodejs',
  // (the config is read at build time: literal values only)
  matcher: [
    // every path on the former address (legacy-host.ts); the current address never matches this one
    { source: '/:path*', has: [{ type: 'host', value: 'invitations.badooks.com' }] },
    '/dev/:path*',
    '/app/:path*',
    '/login',
    '/signup',
    '/auth/:path*',
    // any other page, only when it carries Supabase Auth's answer (authAnswerRedirect)
    { source: '/((?!api/|auth/|_next/).*)', has: [{ type: 'query', key: 'code' }] },
    { source: '/((?!api/|auth/|_next/).*)', has: [{ type: 'query', key: 'token_hash' }] },
    { source: '/((?!api/|auth/|_next/).*)', has: [{ type: 'query', key: 'error_code' }] },
    { source: '/((?!api/|auth/|_next/).*)', has: [{ type: 'query', key: 'error_description' }] },
  ],
};
