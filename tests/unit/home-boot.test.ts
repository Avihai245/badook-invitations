import { describe, expect, it } from 'vitest';
import { homeBoot, SECTION_JUMP_ATTR } from '@/features/site/home/home-boot';

// The home page's <head> script: the language a visitor lands in, the address it sends them on to, and
// the whole page laid out while it jumps to a #section.

function run(locale: 'he' | 'en', cookie: string, { search = '', hash = '' } = {}) {
  const replaced: string[] = [];
  const written: string[] = [];
  const attrs: Record<string, string> = {};
  const document = {
    get cookie() {
      return cookie;
    },
    set cookie(value: string) {
      written.push(value);
    },
    documentElement: { setAttribute: (name: string, value: string) => (attrs[name] = value) },
  };
  const location = { search, hash, replace: (to: string) => replaced.push(to) };
  new Function('document', 'location', homeBoot(locale))(document, location);
  return { replaced, written, attrs };
}

describe('the home page boot script', () => {
  it('opening /en with no language yet makes English the visitor’s language', () => {
    const { replaced, written } = run('en', 'cookie_consent=x');
    expect(replaced).toEqual([]);
    expect(written).toEqual(['ui_lang=en;path=/;max-age=31536000;samesite=lax']);
    // a value that is no language counts as none
    expect(run('en', 'ui_lang=fr').written).toEqual(['ui_lang=en;path=/;max-age=31536000;samesite=lax']);
  });

  it('never overwrites a language the visitor chose', () => {
    expect(run('en', 'ui_lang=en').written).toEqual([]);
    const he = run('en', 'a=b; ui_lang=he; c=d');
    expect(he.written).toEqual([]);
    expect(he.replaced).toEqual(['/']);
  });

  it('the Hebrew page sets no language: Hebrew is the default', () => {
    expect(run('he', '')).toMatchObject({ replaced: [], written: [] });
  });

  it('sends a visitor to their language’s page with the same query and #section', () => {
    expect(run('he', 'ui_lang=en', { hash: '#pricing' }).replaced).toEqual(['/en#pricing']);
    expect(run('he', 'ui_lang=en', { search: '?utm_source=x', hash: '#faq' }).replaced).toEqual([
      '/en?utm_source=x#faq',
    ]);
    expect(run('en', 'ui_lang=he', { hash: '#designs' }).replaced).toEqual(['/#designs']);
  });

  it('a signed-in host goes to their invitations, with no language written', () => {
    const { replaced, written } = run('en', 'signed_in=1');
    expect(replaced).toEqual(['/app/invitations']);
    expect(written).toEqual([]);
  });

  it('an address with a #section lays out the whole page while it loads', () => {
    expect(run('en', 'ui_lang=en', { hash: '#pricing' }).attrs).toEqual({ [SECTION_JUMP_ATTR]: '' });
    expect(run('he', '', { hash: '#faq' }).attrs).toEqual({ [SECTION_JUMP_ATTR]: '' });
    expect(run('he', '', { hash: '#' }).attrs).toEqual({});
    expect(run('he', '').attrs).toEqual({});
    // a page that is replaced lays out nothing
    expect(run('he', 'ui_lang=en', { hash: '#pricing' }).attrs).toEqual({});
  });
});
