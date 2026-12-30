import { UI_LOCALE_COOKIE } from '@/lib/i18n/app';

/**
 * <html>'s attribute while the home page lays out every section at its real size, so a jump to one
 * (#pricing) lands where it is (site.css; SectionJump.client.tsx takes it off).
 */
export const SECTION_JUMP_ATTR = 'data-section-jump';

/** sessionStorage: where the visitor was on the home page when a link took them off it (`<key><path>`; place.ts). */
export const PLACE_KEY = 'badook:home:place:';

/**
 * Browsers can put the last scroll back even so (Chrome does, on a reload): until the visitor's first
 * touch, wheel, key or press, or a second after the page has loaded, the page goes back to its top.
 */
const HOLD_TOP =
  `var h=1,f=function(){h=0};['wheel','touchstart','keydown','pointerdown'].forEach(function(t){addEventListener(t,f,{capture:true,passive:true})});` +
  `addEventListener('scroll',function(){if(h&&scrollY)scrollTo({top:0,behavior:'instant'})});` +
  `addEventListener('load',function(){setTimeout(f,1000)})`;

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
 *  - the page always opens at its top (Avihai, 2026-12-30): on a reload, or a tab the phone reopens, the
 *    browser would put back the last scroll, or jump again to the #section of a menu link tapped
 *    earlier, and open the page in its middle. So its own restoring is left out and the #section is
 *    dropped from the address. Only two ways in lead elsewhere: an address opened with a #section, and
 *    Back after a link on the page (a place is kept, place.ts), where the page takes the visitor itself
 *    once its sections are in (council r1-n0).
 */
export const homeBoot = (locale: 'he' | 'en') =>
  // first, so that a #section dropped here lays out nothing below
  `try{var n=performance.getEntriesByType('navigation')[0];if(n&&/^(back_forward|reload)$/.test(n.type)){history.scrollRestoration='manual';if(n.type==='reload'||!sessionStorage.getItem('${PLACE_KEY}'+location.pathname)){if(location.hash)history.replaceState(history.state,'',location.pathname+location.search);${HOLD_TOP}}}}catch(e){}` +
  `try{var c=document.cookie;if(/(?:^|; )(?:signed_in=1|sb-[^=;]*-auth-token)/.test(c))location.replace('/app/invitations');else{var m=/(?:^|; )${UI_LOCALE_COOKIE}=(he|en)(?:;|$)/.exec(c);if(m&&m[1]!=='${locale}')location.replace((m[1]==='en'?'/en':'/')+location.search+location.hash);else{${
    locale === 'en'
      ? `if(!m)document.cookie='${UI_LOCALE_COOKIE}=en;path=/;max-age=31536000;samesite=lax';`
      : ''
  }if(location.hash.length>1)document.documentElement.setAttribute('${SECTION_JUMP_ATTR}','')}}}catch(e){}`;
