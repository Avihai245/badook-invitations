import { UI_LOCALE_COOKIE } from '@/lib/i18n/app';

/**
 * <html>'s attribute while the home page lays out every section at its real size, so a jump to one
 * (#pricing) lands where it is (site.css; SectionJump.client.tsx takes it off).
 */
export const SECTION_JUMP_ATTR = 'data-section-jump';

/** sessionStorage: where the visitor was on the home page (`<key><path>`; place.ts). */
export const PLACE_KEY = 'badook:home:place:';

/**
 * The home page is one static page per language, so what the middleware used to decide per request is
 * decided here, in <head>, before the first paint:
 *  - a signed-in host (the middleware's `signed_in` marker — Supabase's own session cookie is httpOnly —
 *    or, from before that, a readable `sb-<project>-auth-token`) goes to their invitations; the page
 *    there checks the session itself and sends a stale one to sign-in;
 *  - a visitor who chose the other language (the `ui_lang` cookie, set by the language switch) goes to
 *    that language's address, with the same query and #section;
 *  - a visitor who opens /en with no language yet gets `ui_lang=en` (a year, as the language switch
 *    sets it), so sign-up, sign-in and the policies it links to are in English too; a choice already
 *    made is never overwritten;
 *  - an address with a #section lays out the whole page until it has loaded (SECTION_JUMP_ATTR);
 *  - coming back to the page (Back, a reload) with a place kept (place.ts), the page takes the visitor
 *    there itself, once its sections are in: the browser's own restoring, done before they are, would
 *    stop short (council r1-n0).
 */
export const homeBoot = (locale: 'he' | 'en') =>
  `try{var c=document.cookie;if(/(?:^|; )(?:signed_in=1|sb-[^=;]*-auth-token)/.test(c))location.replace('/app/invitations');else{var m=/(?:^|; )${UI_LOCALE_COOKIE}=(he|en)(?:;|$)/.exec(c);if(m&&m[1]!=='${locale}')location.replace((m[1]==='en'?'/en':'/')+location.search+location.hash);else{${
    locale === 'en'
      ? `if(!m)document.cookie='${UI_LOCALE_COOKIE}=en;path=/;max-age=31536000;samesite=lax';`
      : ''
  }if(location.hash.length>1)document.documentElement.setAttribute('${SECTION_JUMP_ATTR}','')}}}catch(e){}` +
  `try{var n=performance.getEntriesByType('navigation')[0];if(n&&/^(back_forward|reload)$/.test(n.type)&&sessionStorage.getItem('${PLACE_KEY}'+location.pathname))history.scrollRestoration='manual'}catch(e){}`;
