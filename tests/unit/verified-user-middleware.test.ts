import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VERIFIED_USER_HEADER, readVerifiedUser } from '../../src/lib/supabase/verified-user';

const auth = vi.hoisted(() => ({ user: null as { id: string; email: string } | null }));
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: auth.user } }), signOut: async () => ({}) },
  }),
}));
const { middleware } = await import('../../src/middleware');

const SECRET = 'sb_secret_for_tests';
/** What the page gets under the header (Next hands over the middleware's request headers this way). */
const forwarded = (res: Response) => res.headers.get(`x-middleware-request-${VERIFIED_USER_HEADER}`);
const visit = (path: string, init?: { method?: string; headers?: Record<string, string> }) =>
  middleware(new NextRequest(`https://rsvp.example.test${path}`, init));

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.example.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'pk');
  vi.stubEnv('SUPABASE_SECRET_KEY', SECRET);
  auth.user = { id: 'u1', email: 'host@example.test' };
});
afterEach(() => vi.unstubAllEnvs());

describe('the signed-in user handed from the middleware to the page', () => {
  it('goes with a page of the app, signed', async () => {
    const res = await visit('/app/invitations');
    expect(readVerifiedUser(SECRET, forwarded(res))).toEqual(auth.user);
  });

  it('never goes with a server action, nor with the sign-in callback', async () => {
    expect(forwarded(await visit('/app/account', { method: 'POST' }))).toBeNull();
    expect(forwarded(await visit('/auth/callback'))).toBeNull();
  });

  it('drops a header the visitor sent', async () => {
    const headers = { [VERIFIED_USER_HEADER]: 'forged' };
    const action = await visit('/app/account', { method: 'POST', headers });
    expect(forwarded(action)).toBeNull();
    expect(action.headers.get('x-middleware-override-headers') ?? '').not.toContain(VERIFIED_USER_HEADER);
    const page = await visit('/app/invitations', { headers });
    expect(readVerifiedUser(SECRET, forwarded(page))).toEqual(auth.user);
  });

  it('signed out: to the sign-in page, with nothing handed on', async () => {
    auth.user = null;
    const res = await visit('/app/invitations');
    expect(res.headers.get('location')).toContain('/login?next=');
    expect(forwarded(res)).toBeNull();
  });
});
