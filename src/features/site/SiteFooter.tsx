import Link from 'next/link';
import type { ReactNode } from 'react';
import { BrandLogo } from '@/components/app/BrandLogo';
import { legalStatus } from '@/features/legal/status';
import { marketingConfig } from '@/features/marketing/config';
import { recordingConfig } from '@/features/recording/config';
import { fmt, type AppDict } from '@/lib/i18n/app';
import { CookieConsent, CookieSettingsButton } from './CookieConsent.client';

type FooterLink = { href: string; label: string };

/** One titled list of links; `children` are further entries after the links. */
function LinkGroup({ title, links, children }: { title: string; links: FooterLink[]; children?: ReactNode }) {
  return (
    <nav aria-label={title} className="min-w-0">
      <p className="text-[13px] font-bold text-ink sm:text-[14px]">{title}</p>
      <ul className="mt-2 flex flex-col text-[13px] leading-snug sm:mt-3 sm:text-[14px]">
        {links.map(({ href, label }) => (
          <li key={href}>
            {/* a section of the home page is a plain anchor; a page is a client navigation */}
            {href.includes('#') ? (
              <a className={LINK} href={href}>
                {label}
              </a>
            ) : (
              <Link className={LINK} href={href}>
                {label}
              </Link>
            )}
          </li>
        ))}
        {children}
      </ul>
    </nav>
  );
}

// the padding makes each line a comfortable touch target without spreading the list
const LINK = 'inline-block rounded-btn py-2 text-start text-muted transition-colors hover:text-ink sm:py-1.5';

/** The public site's footer: the brand, then three short columns side by side at every width — the home
 * page's sections, the policies, help and contact — and the cookie notice, which the public pages show
 * until the visitor chooses. */
export function SiteFooter({ t, onHome = false }: { t: AppDict; onHome?: boolean }) {
  const f = t.site.footer;
  const n = t.site.nav;
  const { docNames, reportLink, privacyRequestLink } = t.site.legal;
  const at = (id: string) => (onHome ? `#${id}` : `/#${id}`);
  // version 2 of the legal documents adds the refund policy and the gallery rules
  const v2 = legalStatus().active;
  return (
    <footer data-clarity-unmask="true" className="border-t border-line bg-surface">
      {/* the public site's pages ask for consent; the app itself only follows the choice */}
      <CookieConsent marketing={!!marketingConfig()} recording={!!recordingConfig()} />
      <div className="mx-auto grid max-w-[1200px] gap-8 px-5 py-10 sm:px-6 md:grid-cols-[1fr_2fr] md:gap-12 md:py-14">
        <div>
          {/* the logo file has a blank margin: pulled back so the wordmark lines up with the text */}
          <BrandLogo label={t.brand} className="-ms-2.5 text-[18px]" lazy />
          <p className="mt-3 max-w-[32ch] text-[14px] text-pretty text-muted">{f.tagline}</p>
        </div>
        {/* on a phone the columns take their words' width and stop short of the end edge, where the accessibility tab sits */}
        <div className="grid grid-cols-[auto_auto_auto] justify-between gap-x-3 border-t border-line pe-4 pt-7 sm:grid-cols-3 sm:gap-x-8 sm:pe-0 md:border-0 md:pt-0">
          <LinkGroup
            title={f.product}
            links={[
              { href: at('sample'), label: n.sample },
              { href: at('designs'), label: n.designs },
              { href: at('pricing'), label: n.pricing },
              { href: at('faq'), label: n.faq },
            ]}
          />
          <LinkGroup
            title={f.legal}
            links={[
              { href: '/privacy', label: f.privacy },
              { href: '/terms', label: f.terms },
              { href: '/cookies', label: f.cookies },
              ...(v2
                ? [
                    { href: '/refunds', label: docNames.refunds },
                    { href: '/gallery-rules', label: docNames['gallery-rules'] },
                  ]
                : []),
            ]}
          />
          <LinkGroup
            title={f.help}
            links={[
              { href: n.guidesHref, label: n.guides },
              { href: '/contact', label: f.contact },
              { href: '/accessibility', label: f.accessibility },
              ...(v2
                ? [
                    { href: '/report', label: reportLink },
                    { href: '/privacy-request', label: privacyRequestLink },
                  ]
                : []),
            ]}
          >
            <li>
              <CookieSettingsButton className={LINK} label={f.cookieSettings} />
            </li>
          </LinkGroup>
        </div>
      </div>
      <div className="border-t border-line">
        <p className="mx-auto max-w-[1200px] px-5 py-5 text-center text-[13px] text-muted sm:px-6 md:text-start">
          {fmt(f.rights, { year: new Date().getFullYear() })}
        </p>
      </div>
    </footer>
  );
}
