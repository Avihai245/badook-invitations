import { describe, expect, it } from 'vitest';
import { googleBlockedIn } from '@/lib/supabase/in-app-browser';
import { emailsFor, linkFor } from '../../supabase/functions/send-auth-email/email';

// The sign-up and password reset emails (supabase/functions/send-auth-email), and where "Continue with
// Google" is left out.

const HASH = 'pkce_0123456789abcdef0123456789abcdef';
const callback = (next: string) => `https://rsvp.badooks.com/auth/callback?next=${encodeURIComponent(next)}`;

describe('the emails', () => {
  it('signing up: one button that signs in, no code to copy', () => {
    const [email, ...rest] = emailsFor({
      user: { email: 'a@example.com', user_metadata: { name: '<b>נועה</b>' } },
      email_data: {
        email_action_type: 'signup',
        token: '483920',
        token_hash: HASH,
        redirect_to: callback('/app/billing?plan=pro'),
      },
    });
    expect(rest).toEqual([]);
    const href = `https://rsvp.badooks.com/auth/confirm?token_hash=${HASH}&type=signup&next=%2Fapp%2Fbilling%3Fplan%3Dpro`;
    expect(email!.to).toBe('a@example.com');
    expect(email!.html).toContain(`href="${href.replaceAll('&', '&amp;')}"`);
    expect(email!.text).toContain(href);
    for (const part of [email!.html, email!.text, email!.subject]) expect(part).not.toContain('483920');
    expect(email!.html).toContain('&lt;b&gt;נועה&lt;/b&gt;');
  });

  it('the link stays on our site, whatever the redirect says', () => {
    const plain = `https://rsvp.badooks.com/auth/confirm?token_hash=${HASH}&type=signup`;
    expect(linkFor('signup', HASH, 'https://evil.example/x?next=//evil.example')).toBe(plain);
    expect(linkFor('signup', HASH, 'not an address')).toBe(plain);
    expect(linkFor('recovery', HASH, callback('/auth/update-password'))).toBe(
      `https://rsvp.badooks.com/auth/confirm?token_hash=${HASH}&type=recovery`,
    );
  });

  it('fails without a token instead of sending an email with no way in; other actions keep the code', () => {
    const user = { email: 'a@example.com', new_email: 'b@example.com' };
    expect(() => emailsFor({ user, email_data: { email_action_type: 'signup' } })).toThrow();
    const change = emailsFor({
      user,
      email_data: { email_action_type: 'email_change', token: '111111', token_new: '222222' },
    });
    expect(change.map((e) => [e.to, e.text.slice(-6)])).toEqual([
      ['a@example.com', '111111'],
      ['b@example.com', '222222'],
    ]);
    expect(emailsFor({ user, email_data: { email_action_type: 'new_thing' } })).toEqual([]);
  });
});

describe('Google sign-in in Facebook’s and Instagram’s browser', () => {
  const android = 'Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 Version/4.0 Chrome/159.0.0.0';
  const iphone =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/24B156';
  it('left out on Android, where Google refuses; kept on iPhone and in real browsers', () => {
    expect(googleBlockedIn(`${android} Mobile Safari/537.36 Instagram 461.0.0.0.0 Android (37/17)`)).toBe(
      true,
    );
    expect(googleBlockedIn(`${android} Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/540.0.0.0.0;]`)).toBe(true);
    expect(googleBlockedIn(`${iphone} Instagram 460.0.0.34.63 (iPhone15,4)`)).toBe(false);
    expect(googleBlockedIn(`${iphone} [FBAN/FBIOS;FBAV/540.0.0.0.0]`)).toBe(false);
    expect(googleBlockedIn('Mozilla/5.0 (Linux; Android 10; K) Chrome/159.0.0.0 Mobile Safari/537.36')).toBe(
      false,
    );
    expect(googleBlockedIn(null)).toBe(false);
  });
});
