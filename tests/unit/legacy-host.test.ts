import { describe, expect, it } from 'vitest';
import { legacyRedirect } from '@/lib/legacy-host';

const NEW = 'https://rsvp.badooks.com';

describe('legacyRedirect', () => {
  it('sends the former address to the configured one, path and query kept', () => {
    expect(legacyRedirect('invitations.badooks.com', NEW, '/i/noa-ve-itay?g=abc')).toBe(
      'https://rsvp.badooks.com/i/noa-ve-itay?g=abc',
    );
    expect(legacyRedirect('Invitations.Badooks.com:443', NEW, '/api/whatsapp/webhook')).toBe(
      'https://rsvp.badooks.com/api/whatsapp/webhook',
    );
    expect(legacyRedirect('invitations.badooks.com, x.amplifyapp.com', `${NEW}/`, '/')).toBe(`${NEW}/`);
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
