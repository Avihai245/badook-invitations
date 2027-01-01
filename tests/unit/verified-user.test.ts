import type { User } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { readVerifiedUser, signVerifiedUser } from '../../src/lib/supabase/verified-user';

const SECRET = 'sb_secret_for_tests';
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'host@example.test',
  user_metadata: { full_name: 'נועה כהן' },
} as unknown as User;

describe('the middleware’s answer about who is signed in', () => {
  it('reaches the page whole', () => {
    expect(readVerifiedUser(SECRET, signVerifiedUser(SECRET, user))).toEqual(user);
  });

  it('is refused when it was changed, signed with another key, or sent by a visitor', () => {
    const value = signVerifiedUser(SECRET, user)!;
    const [, exp, sig] = value.split('.');
    const other = Buffer.from(JSON.stringify({ ...user, id: 'someone-else' })).toString('base64url');
    expect(readVerifiedUser(SECRET, `${other}.${exp}.${sig}`)).toBeNull();
    expect(readVerifiedUser(SECRET, signVerifiedUser('another key', user))).toBeNull();
    for (const forged of ['', 'x', `${other}.${exp}.`, `${other}.${exp}`, `${value}.x`, JSON.stringify(user)])
      expect(readVerifiedUser(SECRET, forged)).toBeNull();
  });

  it('is good for a minute, and never without a key', () => {
    const at = Date.now();
    const value = signVerifiedUser(SECRET, user, at);
    expect(readVerifiedUser(SECRET, value, at + 50_000)).toEqual(user);
    expect(readVerifiedUser(SECRET, value, at + 61_000)).toBeNull();
    expect(signVerifiedUser('', user)).toBeNull();
    expect(signVerifiedUser(undefined, user)).toBeNull();
    expect(readVerifiedUser('', value, at)).toBeNull();
  });

  it('leaves an account too big for a header to be asked about again', () => {
    const big = { ...user, user_metadata: { bio: 'x'.repeat(8000) } } as unknown as User;
    expect(signVerifiedUser(SECRET, big)).toBeNull();
  });
});
