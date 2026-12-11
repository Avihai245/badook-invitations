import { describe, expect, it } from 'vitest';
import { legacyRedirect } from '@/lib/legacy-host';

const NEW = 'https://rsvp.badooks.com';

describe('legacyRedirect', () => {
  it('sends the former address to the configured one, path and query kept', () => {
    expect(legacyRedirect('invitations.badooks.com', NEW, '/i/noa-ve-itay?g=abc')).toBe(
      'https://rsvp.badooks.com/i/noa-ve-itay?g=abc',
    );
    expect(legacyRedirect('Invitations.Badooks.com:443', NEW, '/api/invitations/rsvp')).toBe(
      'https://rsvp.badooks.com/api/invitations/rsvp',
    );
    expect(legacyRedirect('invitations.badooks.com, x.amplifyapp.com', `${NEW}/`, '/')).toBe(`${NEW}/`);
  });

  it('answers other servers on the former address: they do not follow a redirect', () => {
    for (const path of [
      '/api/whatsapp/webhook',
      '/api/whatsapp/webhook?hub.mode=subscribe&hub.challenge=1',
      '/api/billing/payplus/callback',
      '/api/billing/tranzila/notify',
      '/api/cron/whatsapp',
      '/api/cron/tick',
      '/api/partner/v1/users',
    ])
      expect(legacyRedirect('invitations.badooks.com', NEW, path), path).toBeNull();
    // a person's browser coming back from the payment page still moves
    expect(legacyRedirect('invitations.badooks.com', NEW, '/api/billing/tranzila/return?x=1')).toBe(
      `${NEW}/api/billing/tranzila/return?x=1`,
    );
  });

  it('serves the request here otherwise', () => {
    expect(legacyRedirect('rsvp.badooks.com', NEW, '/i/x')).toBeNull();
    expect(legacyRedirect(null, NEW, '/')).toBeNull();
    // still configured on the old address, unset, a placeholder or Amplify's own: no loop, no move
    expect(legacyRedirect('invitations.badooks.com', 'https://invitations.badooks.com', '/')).toBeNull();
    expect(legacyRedirect('invitations.badooks.com', undefined, '/')).toBeNull();
    expect(legacyRedirect('invitations.badooks.com', 'http://localhost:3000', '/')).toBeNull();
    expect(legacyRedirect('invitations.badooks.com', 'https://main.d1.amplifyapp.com', '/')).toBeNull();
    expect(legacyRedirect('invitations.badooks.com', 'not a url', '/')).toBeNull();
  });
});
