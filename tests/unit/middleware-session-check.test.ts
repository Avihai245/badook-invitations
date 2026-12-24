import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The middleware's session check (src/middleware.ts): the app's screens verify the session token
 * locally (getClaims) instead of a round trip to Supabase Auth; the sign-in pages still ask Auth
 * (getUser), so a suspended user is signed out there and never sent round in a loop.
 */

const auth = {
  getClaims: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(async () => ({ error: null })),
};
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth }) }));

const BASE = 'https://rsvp.example.com';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubEnv('INVITES_PUBLIC_BASE_URL', BASE);
  for (const fn of Object.values(auth)) fn.mockClear();
});
afterEach(() => vi.unstubAllEnvs());

const run = async (path: string) => {
  const { middleware } = await import('@/middleware');
  return middleware(new NextRequest(`${BASE}${path}`));
};

describe('middleware: the session check', () => {
  it('an app screen with a valid token goes through without asking Supabase Auth', async () => {
    auth.getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    const res = await run('/app/invitations');
    expect(res.headers.get('location')).toBeNull();
    expect(auth.getClaims).toHaveBeenCalledOnce();
    expect(auth.getUser).not.toHaveBeenCalled();
  });

  it('an app screen without a session goes to /login, coming back after', async () => {
    auth.getClaims.mockResolvedValue({ data: null, error: null });
    const res = await run('/app/invitations/abc/guests');
    expect(res.headers.get('location')).toBe(
      `${BASE}/login?next=${encodeURIComponent('/app/invitations/abc/guests')}`,
    );
    expect(auth.getUser).not.toHaveBeenCalled();
  });

  it("a token that can't be checked locally (the keys out of reach) falls back to asking Auth", async () => {
    auth.getClaims.mockResolvedValue({ data: null, error: new Error('jwks unreachable') });
    auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    const res = await run('/app/invitations');
    expect(auth.getUser).toHaveBeenCalledOnce();
    expect(res.headers.get('location')).toBeNull();
  });

  it('the sign-in page asks Auth: a suspended user is signed out and stays there (no loop)', async () => {
    auth.getUser.mockResolvedValue({
      data: { user: { id: 'user-1', banned_until: '2999-01-01T00:00:00Z' } },
      error: null,
    });
    const res = await run('/login?next=%2Fapp%2Finvitations');
    expect(auth.getClaims).not.toHaveBeenCalled();
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(res.headers.get('location')).toBeNull();
  });

  it('the sign-in page sends a signed-in user on to the app', async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
    const res = await run('/login');
    expect(res.headers.get('location')).toMatch(/^https:\/\/rsvp\.example\.com\/app\//);
  });
});
