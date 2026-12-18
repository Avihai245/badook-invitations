// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { bootLocaleScript, pathLocale, type BootConfig } from '@/features/invitations/renderer/live/detect';

// An invitation's address with its language in the path — /i/<slug>/en, the page `?lang=en` is served
// from — shows that language, as `?lang=en` does: the browser's own language doesn't override it
// (m13-d1). The inline boot script is run as the page runs it: its own source, inlined.

const CFG: BootConfig = { s: 'noa-and-itay', c: 'en', l: ['he', 'en', 'ru', 'ar'], r: ['he', 'ar'], k: true };

function boot(path: string, languages: string[], cfg: BootConfig = CFG) {
  window.history.replaceState(null, '', path);
  Object.defineProperty(window.navigator, 'languages', { value: languages, configurable: true });
  const root = document.documentElement;
  root.lang = cfg.c;
  delete root.dataset.localePending;
  delete root.dataset.localeHide;
  new Function(bootLocaleScript(cfg))();
  return { pending: root.dataset.localePending ?? null, lang: root.lang, dir: root.dir };
}

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('the language in an invitation’s path', () => {
  it('pathLocale: /i/<slug>/<lang> names it; the plain address and /default don’t', () => {
    expect(pathLocale('/i/noa-and-itay/en')).toBe('en');
    expect(pathLocale('/i/noa-and-itay/ar/')).toBe('ar');
    expect(pathLocale('/i/noa-and-itay')).toBeNull();
    expect(pathLocale('/i/noa-and-itay/default')).toBeNull();
    expect(pathLocale('/i/noa-and-itay/opengraph-image')).toBeNull();
  });

  it('/en in a Hebrew browser stays English (the page was rendered in it)', () => {
    expect(boot('/i/noa-and-itay/en', ['he-IL', 'he'])).toEqual({ pending: null, lang: 'en', dir: '' });
  });

  it('/he in an English browser stays Hebrew', () => {
    expect(boot('/i/noa-and-itay/he', ['en-US', 'en'], { ...CFG, c: 'he' }).pending).toBeNull();
  });

  it('/ar in a Hebrew browser stays Arabic', () => {
    expect(boot('/i/noa-and-itay/ar', ['he-IL'], { ...CFG, c: 'ar' }).pending).toBeNull();
  });

  it('without a language in the address the browser’s language still picks', () => {
    const r = boot('/i/noa-and-itay', ['ru-RU'], { ...CFG, c: 'he' });
    expect(r).toEqual({ pending: 'ru', lang: 'ru', dir: 'ltr' });
  });

  it('the guest’s own choice in this visit still comes first', () => {
    sessionStorage.setItem('badook:lang:noa-and-itay', 'ru');
    expect(boot('/i/noa-and-itay/en', ['he-IL']).pending).toBe('ru');
  });
});
