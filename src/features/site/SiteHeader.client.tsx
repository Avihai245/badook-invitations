'use client';

import { Menu, X } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BrandLogo } from '@/components/app/BrandLogo';
import { Button } from '@/components/app/Button';
import { cn } from '@/components/app/utils';
import { UiLanguageToggle } from '@/app/(site)/UiLanguageToggle';
import { useUi } from '@/lib/i18n/client';
import { HOME_PATH, SIGNED_IN_COOKIE } from '@/lib/supabase/auth-paths';

/** The home page's sections, and the guides: a page of its own. */
const LINKS = ['sample', 'new', 'how', 'designs', 'pricing', 'faq', 'guides'] as const;
const SIGNED_IN = new RegExp(`(?:^|; )${SIGNED_IN_COOKIE}=1(?:;|$)`);

/**
 * The public site's header: the brand, links to the home page's sections, the UI language, sign-in
 * and "create" (a signed-in host: "my events"). Over the home page's video it starts transparent with light text and turns solid once
 * the page scrolls; elsewhere it is solid. On phones the links fold into a menu.
 */
export function SiteHeader({ overHero = false }: { overHero?: boolean }) {
  const { t, locale } = useUi();
  const s = t.site.nav;
  // the home page in this language: each language is its own static page
  const home = locale === 'en' ? '/en' : '/';
  const [scrolled, setScrolled] = useState(!overHero);
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  // a signed-in host (the middleware's readable marker): the way back to their events, not "sign in"
  // and "create an invitation" — read once the page is in the browser (the pages are static)
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(SIGNED_IN.test(document.cookie)), []);

  useEffect(() => {
    if (!overHero) return;
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [overHero]);

  // the menu closes with Esc, a tap outside the header, or once the page scrolls away: the header is
  // sticky, so an open menu would otherwise ride down the page over the content
  useEffect(() => {
    if (!open) return;
    const close = () => {
      // the focus was in the menu: back to its button, not lost on <body>
      if (menu.current?.contains(document.activeElement)) toggle.current?.focus();
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const onDown = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) close();
    };
    const from = window.scrollY;
    const onScroll = () => Math.abs(window.scrollY - from) > 48 && close();
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('scroll', onScroll);
    };
  }, [open]);

  const light = overHero && !scrolled && !open;
  const href = (id: (typeof LINKS)[number]) =>
    id === 'guides' ? s.guidesHref : overHero ? `#${id}` : `${home}#${id}`;
  const label = {
    sample: s.sample,
    new: s.new,
    designs: s.designs,
    how: s.how,
    pricing: s.pricing,
    faq: s.faq,
    guides: s.guides,
  };

  return (
    <header
      ref={header}
      className={cn(
        'sticky top-0 z-40 transition-[background-color,box-shadow,color] duration-300',
        overHero && '-mb-16',
        light
          ? 'bg-transparent text-white'
          : 'border-b border-line/60 bg-canvas/90 text-ink shadow-[0_1px_0_rgba(0,0,0,0.02)] backdrop-blur',
      )}
    >
      <a
        href="#main"
        className="sr-only rounded-btn bg-inverse px-3 py-2 text-[14px] font-semibold text-white focus:not-sr-only focus:absolute focus:start-4 focus:top-3 focus:z-50"
      >
        {t.shell.skipToContent}
      </a>
      <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-5 sm:px-6">
        <Link href={home} prefetch={false} className="rounded-btn text-[19px]" onClick={() => setOpen(false)}>
          <BrandLogo label={t.brand} tone={light ? 'onDark' : 'auto'} />
        </Link>
        <nav aria-label={s.label} className="max-lg:hidden">
          <ul className="flex items-center gap-1">
            {LINKS.map((id) => (
              <li key={id}>
                <a
                  href={href(id)}
                  className={cn(
                    'rounded-btn px-2 py-2 text-[14px] font-medium whitespace-nowrap transition-colors xl:px-3',
                    light
                      ? 'text-white/85 hover:bg-white/10 hover:text-white'
                      : 'text-muted hover:bg-subtle hover:text-ink',
                  )}
                >
                  {label[id]}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-2 sm:gap-3">
          <UiLanguageToggle />
          {signedIn ? (
            <Button asChild size="sm" className="max-sm:hidden">
              <Link href={HOME_PATH}>{t.shell.nav.invitations}</Link>
            </Button>
          ) : (
            <>
              <Link
                href="/login"
                className={cn(
                  'rounded-btn px-3 py-2 text-[14px] font-semibold whitespace-nowrap max-sm:hidden',
                  light ? 'hover:bg-white/10' : 'hover:bg-subtle',
                )}
              >
                {t.home.login}
              </Link>
              <Button asChild size="sm" className="max-sm:hidden">
                <Link href="/signup">{t.home.start}</Link>
              </Button>
            </>
          )}
          <button
            ref={toggle}
            type="button"
            className={cn(
              'grid size-9 place-items-center rounded-btn lg:hidden [&_svg]:size-5',
              light ? 'hover:bg-white/10' : 'hover:bg-subtle',
            )}
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? s.closeMenu : s.menu}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X aria-hidden /> : <Menu aria-hidden />}
          </button>
        </div>
      </div>
      {open ? (
        // over the page, not in its flow: a menu that pushed the content down made the browser scroll
        // the page by its height to keep the content in place (scroll anchoring), which would read as
        // the visitor scrolling away and close it at once
        <div
          ref={menu}
          id="site-menu"
          className="site-swap absolute inset-x-0 top-full border-y border-line bg-canvas px-5 pt-3 pb-5 shadow-[0_24px_40px_-24px_rgba(28,25,23,0.35)] lg:hidden"
        >
          <nav aria-label={s.label}>
            <ul className="flex flex-col">
              {LINKS.map((id) => (
                <li key={id}>
                  <a
                    href={href(id)}
                    onClick={() => setOpen(false)}
                    className="block rounded-btn px-2 py-3 text-[16px] font-semibold hover:bg-subtle"
                  >
                    {label[id]}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          {signedIn ? (
            <Button asChild className="mt-3 w-full">
              <Link href={HOME_PATH}>{t.shell.nav.invitations}</Link>
            </Button>
          ) : (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Button asChild variant="secondary">
                <Link href="/login">{t.home.login}</Link>
              </Button>
              <Button asChild>
                <Link href="/signup">{t.home.start}</Link>
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </header>
  );
}
