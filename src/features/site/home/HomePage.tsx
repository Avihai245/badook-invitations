import {
  ArrowRight,
  Bot,
  CalendarHeart,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  FileSpreadsheet,
  Languages,
  ListChecks,
  MessageCircle,
  Play,
  Plus,
  Send,
  Sparkles,
  UserRound,
  Users,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { Button } from '@/components/app/Button';
import { CREDIT_PACKS } from '@/features/billing/plans';
import { planPrices } from '@/features/billing/server/account';
import { designsMoreUrl, posterFontsUrl } from '@/features/invitations/app/poster-art';
import { PosterArtLoader } from '@/features/invitations/app/PosterArtLoader.client';
import { LazyTemplatePoster } from '@/features/invitations/app/LazyTemplatePoster';
import type { EventType } from '@/features/invitations/contracts/types';
import { parseVideoLink } from '@/features/invitations/lib/video-links';
import { SAMPLES } from '@/features/invitations/templates/demo';
import { requireTemplate } from '@/features/invitations/templates/registry';
import { BackgroundVideo } from '@/features/site/BackgroundVideo.client';
import { heroStill } from '@/features/site/hero-still';
import { FeatureSpotlight } from '@/features/site/home/FeatureSpotlight.client';
import { DesignCard } from '@/features/site/home/DesignCard';
import { DesignsMore } from '@/features/site/home/DesignsMore.client';
import { INITIAL_DESIGNS, listedDesigns } from '@/features/site/home/designs';
import { HeroDesigns } from '@/features/site/home/HeroDesigns';
import { HowItWorks } from '@/features/site/home/HowItWorks';
import { Journey } from '@/features/site/home/Journey';
import type { FeatureKey, MomentKey } from '@/features/site/home/scenes';
import { WhatsNew } from '@/features/site/news/WhatsNew';
import { Petals } from '@/features/site/Petals';
import { PlanCards } from '@/features/site/PlanCards';
import { PriceCompare } from '@/features/site/PriceCompare';
import { money, packPrices, pricingDict } from '@/features/site/pricing';
import { Reveal } from '@/features/site/Reveal';
import { RevealWatcher } from '@/features/site/RevealWatcher.client';
import { SIGNUP_BAR_FROM, SIGNUP_BAR_UNTIL } from '@/features/site/home/signup-bar';
import { SignupBar } from '@/features/site/home/SignupBar.client';
import { SectionJump } from '@/features/site/home/SectionJump.client';
import { SampleShowcase } from '@/features/site/SampleShowcase.client';
import { DemoVideo } from '@/features/site/DemoVideo.client';
import { SiteFooter } from '@/features/site/SiteFooter';
import { SiteHeader } from '@/features/site/SiteHeader.client';
import { guideHref } from '@/features/guide/paths';
import { invitationsEnabled } from '@/lib/feature';
import { serverEnv } from '@/lib/env';
import { fmt, type UiLocale } from '@/lib/i18n/app';
import { homeDict } from './free-rsvp';
import '@/styles/site-home.css';

/** The designs fanned out in "how it works" (the last one is in front). */
const FAN = ['kalanit', 'midnight-bloom', 'sahar-bordeaux'] as const;
/** The event types the band under the first screen names. */
const EVENTS: EventType[] = [
  'wedding',
  'engagement',
  'henna',
  'bar_mitzvah',
  'bat_mitzvah',
  'brit',
  'baby_shower',
  'birthday',
  'corporate',
  'save_the_date',
];
/**
 * "See all designs": the design gallery of a new invitation, once the visitor has an account — signing
 * up comes back to it (?next=) instead of the empty list of events.
 */
const ALL_DESIGNS = `/signup?next=${encodeURIComponent('/app/invitations/new?gallery=1')}`;
/** The first screen's background: this video, from 3:27. */
const HERO_VIDEO = parseVideoLink('https://youtu.be/5GvcO2lufGU?t=207')!;

export function homeMetadata(locale: UiLocale): Metadata {
  const t = homeDict(locale, serverEnv().INVITES_FREE_RSVP);
  const base = serverEnv().INVITES_PUBLIC_BASE_URL?.replace(/\/+$/, '');
  const title = `${t.brand} — ${t.home.title} ${t.home.titleAccent}`;
  return {
    title: { absolute: title },
    description: t.home.subtitle,
    // the public site is meant to be found (the app and the invitations stay hidden)
    robots: { index: true, follow: true },
    openGraph: { title, description: t.home.subtitle, type: 'website' },
    // the two languages are two addresses: each names itself and the other
    alternates: base
      ? {
          canonical: locale === 'en' ? `${base}/en` : `${base}/`,
          languages: { he: `${base}/`, en: `${base}/en` },
        }
      : undefined,
  };
}

function SectionTitle({
  eyebrow,
  title,
  subtitle,
  className,
  reveal = true,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  className?: string;
  /** false: inside a block that reveals itself */
  reveal?: boolean;
}) {
  const Wrap = reveal ? Reveal : 'div';
  return (
    <Wrap className={className}>
      {eyebrow ? (
        <p className="mb-3 inline-flex items-center gap-2 text-[13px] font-bold tracking-wide text-brand uppercase">
          <Sparkles aria-hidden className="size-3.5" />
          {eyebrow}
        </p>
      ) : null}
      <h2 className="font-display text-[32px] leading-tight font-bold tracking-[-0.01em] text-balance sm:text-[42px]">
        {title}
      </h2>
      {subtitle ? <p className="mt-3 text-[17px] text-pretty text-muted">{subtitle}</p> : null}
    </Wrap>
  );
}

/**
 * The home page: a first screen over a looping video, a live sample invitation in a phone (with and
 * without a background video), how it works, the designs, what else it does, pricing and questions.
 * Signed-in hosts never see it — a script in <head> (HOME_BOOT) sends them to their invitations. It is
 * static: one page per language ((home-he) at /, (home-en) at /en), so the CDN holds it.
 */
export async function HomePage({ locale }: { locale: UiLocale }) {
  const t = homeDict(locale, serverEnv().INVITES_FREE_RSVP);
  const h = t.home;
  const s = t.site;
  const pricing = pricingDict(locale);
  const env = serverEnv();
  const packs = packPrices(env.INVITES_WHATSAPP_PRICE_USD, env.INVITES_USD_TO_ILS);
  if (!invitationsEnabled()) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center gap-4 px-6 text-center">
        <h1 className="text-[26px] font-bold tracking-tight">{h.footer}</h1>
        <p className="text-muted">{h.soon}</p>
      </main>
    );
  }
  const features: { key: FeatureKey; icon: ReactNode; title: string; body: string }[] = [
    { key: 'opening', icon: <Sparkles />, ...h.features.opening },
    { key: 'rsvp', icon: <ListChecks />, ...h.features.rsvp },
    { key: 'share', icon: <MessageCircle />, ...h.features.share },
    { key: 'video', icon: <Clapperboard />, ...h.features.video },
    { key: 'languages', icon: <Languages />, ...h.features.languages },
    { key: 'saveTheDate', icon: <CalendarHeart />, ...h.features.saveTheDate },
  ];
  const more: { key: MomentKey; icon: ReactNode; title: string; body: string }[] = [
    { key: 'guests', icon: <FileSpreadsheet />, ...s.more.items.guests },
    { key: 'personal', icon: <UserRound />, ...s.more.items.personal },
    { key: 'whatsapp', icon: <Send />, ...s.more.items.whatsapp },
    { key: 'statuses', icon: <Users />, ...s.more.items.statuses },
    { key: 'assistant', icon: <Bot />, ...s.more.items.assistant },
    { key: 'help', icon: <CircleHelp />, ...s.more.items.help },
  ];
  // the public designs (an unlisted one — manifest `listed: false` — isn't offered here)
  const designs = listedDesigns();
  // the first designs are in the page; the rest come as a pre-rendered fragment as the section nears
  // the screen, shown three rows at a time (DesignsMore) — without a build's fragment (no `npm run
  // poster-art`), all of them are here
  const moreUrl = designsMoreUrl(locale);
  const inline = moreUrl ? designs.slice(0, INITIAL_DESIGNS) : designs;
  const cardLabels = { sample: h.sample, liveDemo: t.gallery.preview.liveDemo, eventTypes: t.eventTypes };
  const number = (v: number) => new Intl.NumberFormat(locale === 'he' ? 'he-IL' : 'en-GB').format(v);
  // the video sample skips the envelope: its first screen is the point
  const sample = (slug: string) => `/i/${slug}?lang=${locale}`;

  return (
    <div data-clarity-unmask="true" className="flex min-h-dvh flex-col">
      <RevealWatcher />
      <SectionJump />
      <SiteHeader overHero />

      <main id="main" className="flex-1">
        {/* ── first screen: over a looping video ─────────────────────────────────────────── */}
        <section className="relative isolate flex min-h-[100svh] items-center overflow-hidden bg-[#1a130e] text-white">
          <BackgroundVideo
            link={HERO_VIDEO}
            still={await heroStill(HERO_VIDEO)}
            labels={{ pause: s.hero.pauseVideo, play: s.hero.playVideo }}
            className="-z-20"
          />
          <div
            aria-hidden
            className="absolute inset-0 -z-10"
            style={{
              background:
                'linear-gradient(180deg, rgba(22,15,10,.72) 0%, rgba(22,15,10,.38) 38%, rgba(22,15,10,.55) 70%, rgba(22,15,10,.92) 100%),' +
                'radial-gradient(60% 55% at 80% 20%, rgba(181,110,59,.35), transparent 70%)',
            }}
          />
          <Petals />
          <div className="mx-auto grid w-full max-w-[1200px] items-center gap-12 px-5 pt-26 pb-24 sm:px-6 sm:pt-28 lg:grid-cols-[1.08fr_1fr] lg:gap-8 lg:pt-32">
            <div className="min-w-0 text-center lg:text-start">
              {/* not on phones, whose first screen is for what this is and how to start (#new is further down) */}
              <a
                href="#new"
                className="site-rise hidden items-center gap-2 sm:inline-flex rounded-full border border-white/25 bg-white/10 px-3.5 py-1.5 text-[13px] font-medium backdrop-blur transition-colors hover:bg-white/20"
                style={{ '--rise-delay': '80ms' } as CSSProperties}
              >
                <Sparkles aria-hidden className="size-3.5 text-[#f3c9a0]" />
                {s.hero.news}
              </a>
              <h1
                className="site-rise font-display text-[38px] sm:mt-6 leading-[1.05] font-bold tracking-[-0.015em] text-balance drop-shadow-[0_2px_18px_rgba(0,0,0,0.35)] sm:text-[64px]"
                style={{ '--rise-delay': '180ms' } as CSSProperties}
              >
                {h.title} <br />
                <span className="site-title-accent">{h.titleAccent}</span>
              </h1>
              <p
                className="site-rise mx-auto mt-4 max-w-xl text-[16px] text-pretty text-white/85 sm:mt-6 sm:text-[19px] lg:mx-0"
                style={{ '--rise-delay': '300ms' } as CSSProperties}
              >
                {h.subtitle}
              </p>
              <div
                className="site-rise mt-6 flex flex-wrap items-center justify-center gap-3 sm:mt-9 lg:justify-start"
                style={{ '--rise-delay': '420ms' } as CSSProperties}
              >
                <Button asChild size="lg" variant="secondary" className="max-sm:w-full max-sm:text-[17px]">
                  <Link id={SIGNUP_BAR_FROM} href="/signup">
                    {s.hero.startFree}
                    <ArrowRight className="icon-dir" aria-hidden />
                  </Link>
                </Button>
                {/* phones: the designs below are the samples */}
                <a
                  href="#sample"
                  className="hidden h-12 sm:inline-flex items-center gap-2 rounded-btn border border-white/40 px-5 text-[15px] font-semibold text-white backdrop-blur transition-colors hover:bg-white/10 [&_svg]:size-[18px]"
                >
                  <Play aria-hidden />
                  {h.sample}
                </a>
              </div>
              <HeroDesigns locale={locale} label={s.hero.pick} eventTypes={t.eventTypes} />
              <ul
                className="site-rise mt-7 flex flex-wrap justify-center sm:mt-9 gap-x-6 gap-y-2 text-[14px] text-white/80 lg:justify-start"
                style={{ '--rise-delay': '540ms' } as CSSProperties}
              >
                {[
                  fmt(s.hero.stats.designs, { n: number(designs.length) }),
                  fmt(s.hero.stats.events, { n: number(EVENTS.length) }),
                  s.hero.stats.languages,
                ].map((item) => (
                  <li key={item} className="inline-flex items-center gap-2">
                    <span aria-hidden className="size-1.5 rounded-full bg-[#f3c9a0]" />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
            {/* the 45-second demo, beside the main action (UX report stage 7) */}
            <div
              className="site-rise relative mx-auto w-full max-w-[600px]"
              style={{ '--rise-delay': '360ms' } as CSSProperties}
            >
              <DemoVideo className="ring-white/20" atOnce />
            </div>
          </div>
          {/* not on phones: there the first screen's content runs past the screen's bottom (the demo
              video peeks in, which already says "scroll"), so the cue would sit below it, out of sight */}
          <a
            href="#sample"
            aria-label={s.hero.scroll}
            className="site-scroll-cue absolute bottom-6 left-1/2 grid size-10 -translate-x-1/2 place-items-center rounded-full border border-white/30 text-white/85 hover:bg-white/10 max-sm:hidden"
          >
            <ChevronDown aria-hidden className="size-5" />
          </a>
        </section>

        {/* ── every kind of event, drifting by ──────────────────────────────────────────────── */}
        <section
          aria-label={s.eventsLabel}
          className="site-marquee overflow-hidden border-b border-line bg-inverse py-4 text-white/85"
        >
          <div className="site-marquee-track">
            {[0, 1].map((copy) => (
              <ul key={copy} aria-hidden={copy === 1} className="flex shrink-0 items-center">
                {EVENTS.map((type) => (
                  <li
                    key={type}
                    className="flex items-center gap-6 px-3 text-[17px] font-medium whitespace-nowrap"
                  >
                    <span>{t.eventTypes[type]}</span>
                    <span aria-hidden className="text-[#e7a977]">
                      ✦
                    </span>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        </section>

        {/* ── the live sample, in a phone ───────────────────────────────────────────────────── */}
        {/* wide screens: a link here ("live sample", the first screen's) brings the section's top to the
            window's — under the sticky header, over its 112px top padding — so the whole phone fits a
            900px-tall window; 64px lower (scroll-mt-16), its bottom was cut */}
        <section id="sample" className="relative scroll-mt-16 overflow-hidden bg-canvas lg:scroll-mt-0">
          <div
            aria-hidden
            className="absolute inset-0 -z-10"
            style={{
              background:
                'radial-gradient(45% 50% at 85% 30%, #F8E3D6 0%, transparent 65%), radial-gradient(40% 45% at 10% 80%, #F4EADB 0%, transparent 65%)',
            }}
          />
          <div className="mx-auto max-w-[1200px] px-5 py-20 sm:px-6 lg:py-28">
            <Reveal>
              <SampleShowcase
                intro={
                  <SectionTitle
                    eyebrow={s.showcase.eyebrow}
                    title={s.showcase.title}
                    subtitle={s.showcase.subtitle}
                    className="max-w-2xl"
                    reveal={false}
                  />
                }
                samples={{ classic: sample(SAMPLES.classic), video: `${sample(SAMPLES.video)}&open=1` }}
                labels={{ ...s.showcase, blocked: s.cookies.blocked, allow: s.cookies.allow }}
              />
            </Reveal>
          </div>
        </section>

        {/* ── what's new: AI seating, the event's Instagram, the way to the table (dark band) ── */}
        <Suspense fallback={null}>
          <section
            id="new"
            className="site-deferred relative isolate scroll-mt-16 bg-[#17100c] text-white [--cv-size:3520px] lg:[--cv-size:2480px]"
          >
            <div className="mx-auto max-w-[1200px] px-4 py-20 sm:px-6 lg:py-28">
              <WhatsNew t={t} locale={locale} />
            </div>
          </section>
        </Suspense>

        {/* ── how it works: three live scenes along a path ──────────────────────────────────── */}
        {/* each deferred section's --cv-size is its measured height by screen width, between the Hebrew
            and the English page: a far estimate moved everything below it once the section was drawn */}
        <Suspense fallback={null}>
          {/* the posters' contents and fonts, fetched as each nears the screen (LazyTemplatePoster):
              a loader in each boundary that has posters, so it fills them only once React has
              hydrated them (PosterArtLoader) */}
          <PosterArtLoader fontsUrl={posterFontsUrl()} within="how" />
          <section
            id="how"
            className="site-deferred relative isolate scroll-mt-16 overflow-hidden border-y border-line bg-surface [--cv-size:1580px] md:[--cv-size:690px]"
          >
            <div
              aria-hidden
              className="absolute inset-0 -z-10"
              style={{
                background:
                  'radial-gradient(40% 55% at 12% 20%, #FBF3EA 0%, transparent 70%), radial-gradient(38% 50% at 90% 85%, #F8EBE4 0%, transparent 70%)',
              }}
            />
            <div className="mx-auto max-w-[1200px] px-5 py-20 sm:px-6 lg:py-24">
              <SectionTitle title={h.how.title} className="text-center" />
              <HowItWorks
                steps={h.how.steps}
                s={s.scenes}
                posters={FAN.map((id) => (
                  <LazyTemplatePoster
                    key={id}
                    template={requireTemplate(id).manifest}
                    locale={locale}
                    frameless
                  />
                ))}
              />
            </div>
          </section>
        </Suspense>

        {/* ── the designs ───────────────────────────────────────────────────────────────────── */}
        <Suspense fallback={null}>
          <PosterArtLoader fontsUrl={posterFontsUrl()} within="designs" />
          <section
            id="designs"
            className="site-deferred mx-auto max-w-[1200px] scroll-mt-16 px-5 py-20 [--cv-size:1540px] sm:px-6 sm:[--cv-size:1880px] lg:py-24 lg:[--cv-size:2070px]"
          >
            <div className="flex flex-wrap items-end justify-between gap-4">
              <SectionTitle title={h.designs.title} subtitle={h.designs.subtitle} />
              <Link
                href={ALL_DESIGNS}
                className="inline-flex items-center gap-1.5 rounded-btn text-[15px] font-semibold text-brand-deep hover:underline"
              >
                {h.designs.cta}
                <ArrowRight aria-hidden className="icon-dir size-4" />
              </Link>
            </div>
            <ul
              id="designs-grid"
              className="mt-10 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6"
            >
              {inline.map((manifest, i) => (
                <DesignCard
                  key={manifest.id}
                  manifest={manifest}
                  locale={locale}
                  index={i}
                  labels={cardLabels}
                />
              ))}
            </ul>
            {/* three rows at a time; the button opens three more */}
            <DesignsMore
              url={designs.length > inline.length ? moreUrl : null}
              total={designs.length}
              label={h.designs.more}
            />
          </section>
        </Suspense>

        {/* ── everything an invitation needs: a phone that shows each feature live ──────────── */}
        <Suspense fallback={null}>
          <section className="site-deferred relative isolate overflow-hidden bg-blush/70 [--cv-size:1380px] lg:[--cv-size:870px]">
            <div className="mx-auto max-w-[1200px] px-5 py-20 sm:px-6 lg:py-24">
              <SectionTitle title={h.features.title} className="text-center" />
              <Reveal className="mt-12" delay={100}>
                <FeatureSpotlight items={features} s={s.scenes} label={h.features.title} />
              </Reveal>
            </div>
          </section>
        </Suspense>

        {/* ── from the invitation to the big day: a lit path through six moments (dark band) ── */}
        <Suspense fallback={null}>
          <section className="site-deferred relative isolate overflow-hidden bg-[#1c1510] text-white [--cv-size:2480px] sm:[--cv-size:2300px] lg:[--cv-size:1840px]">
            <div
              aria-hidden
              className="absolute inset-0 -z-10"
              style={{
                background:
                  'radial-gradient(50% 40% at 15% 0%, rgba(160,112,63,.45), transparent 70%), radial-gradient(45% 35% at 100% 100%, rgba(181,82,59,.35), transparent 70%)',
              }}
            />
            <div className="mx-auto max-w-[1100px] px-5 py-20 sm:px-6 lg:py-24">
              <Reveal className="mx-auto max-w-2xl text-center">
                <h2 className="font-display text-[32px] leading-tight font-bold text-balance sm:text-[42px]">
                  {s.more.title}
                </h2>
                <p className="mt-3 text-[17px] text-pretty text-white/75">{s.more.subtitle}</p>
              </Reveal>
              <Journey items={more} s={s.scenes} />
            </div>
          </section>
        </Suspense>

        {/* ── pricing ───────────────────────────────────────────────────────────────────────── */}
        <Suspense fallback={null}>
          <section
            id="pricing"
            className="site-deferred mx-auto max-w-[1200px] scroll-mt-16 px-5 py-20 [--cv-size:4330px] sm:px-6 md:[--cv-size:2950px] lg:py-24 lg:[--cv-size:2570px]"
          >
            <SectionTitle
              title={s.plans.title}
              subtitle={s.plans.subtitle}
              className="mx-auto max-w-2xl text-center"
            />
            <Reveal className="mt-12" delay={100}>
              <PlanCards t={t} locale={locale} prices={planPrices()} freeRsvp={env.INVITES_FREE_RSVP} />
            </Reveal>
            <p className="mx-auto mt-6 max-w-2xl text-center text-[13px] text-muted">
              {fmt(pricing.packs, {
                packs: CREDIT_PACKS.map((n) =>
                  fmt(pricing.packItem, {
                    n: number(n),
                    price: money(locale, packs[n]),
                  }),
                ).join(' · '),
              })}{' '}
              {s.plans.vat}
            </p>
            <SectionTitle
              title={pricing.compare.title}
              subtitle={pricing.compare.subtitle}
              className="mx-auto mt-20 max-w-2xl text-center"
            />
            <Reveal className="mx-auto mt-10 max-w-[900px]" delay={100}>
              <PriceCompare t={t} locale={locale} prices={planPrices()} freeRsvp={env.INVITES_FREE_RSVP} />
            </Reveal>
          </section>
        </Suspense>

        {/* ── questions ─────────────────────────────────────────────────────────────────────── */}
        <Suspense fallback={null}>
          <section
            id="faq"
            className="site-deferred scroll-mt-16 border-t border-line bg-surface [--cv-size:830px]"
          >
            <div className="mx-auto max-w-[860px] px-5 py-20 sm:px-6 lg:py-24">
              <SectionTitle title={s.faq.title} className="text-center" />
              <div className="mt-10 flex flex-col gap-3">
                {s.faq.items.map((item, i) => (
                  <Reveal key={item.q} delay={Math.min(i, 4) * 70}>
                    <details className="site-faq group rounded-[16px] border border-line bg-canvas px-5 open:bg-surface open:shadow-sm">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-[16px] font-semibold">
                        {item.q}
                        <Plus
                          aria-hidden
                          className="site-faq-icon size-5 shrink-0 text-brand transition-transform duration-300"
                        />
                      </summary>
                      <p className="pb-5 text-[15px] text-pretty text-muted">{item.a}</p>
                    </details>
                  </Reveal>
                ))}
              </div>
              <p className="mt-6 text-center">
                <a
                  href={guideHref(locale)}
                  className="inline-flex min-h-11 items-center gap-2 text-[16px] font-semibold text-brand-deep underline decoration-brand-line underline-offset-4 hover:decoration-brand"
                >
                  {s.faq.guides}
                  <ArrowRight aria-hidden className="icon-dir size-4" />
                </a>
              </p>
            </div>
          </section>
        </Suspense>

        {/* ── last call ─────────────────────────────────────────────────────────────────────── */}
        <Suspense fallback={null}>
          <section id={SIGNUP_BAR_UNTIL} className="site-deferred px-5 py-20 [--cv-size:350px] sm:px-6">
            <Reveal className="relative isolate mx-auto max-w-[1100px] overflow-hidden rounded-[28px] bg-inverse px-6 py-16 text-center text-white sm:py-20">
              <div
                aria-hidden
                className="site-glow absolute inset-0 -z-10"
                style={{
                  background:
                    'radial-gradient(50% 90% at 50% 0%, rgba(160,112,63,0.6), transparent 70%),' +
                    'radial-gradient(40% 60% at 100% 100%, rgba(181,82,59,0.4), transparent 70%)',
                }}
              />
              <h2 className="font-display text-[32px] leading-tight font-bold text-balance sm:text-[46px]">
                {h.final.title}
              </h2>
              <p className="mt-3 text-[17px] text-white/75">{h.final.body}</p>
              <Button asChild size="lg" variant="secondary" className="mt-8">
                <Link href="/signup">
                  {h.start}
                  <ArrowRight className="icon-dir" aria-hidden />
                </Link>
              </Button>
            </Reveal>
          </section>
        </Suspense>
      </main>

      <SignupBar />
      <Suspense fallback={null}>
        <SiteFooter t={t} onHome />
      </Suspense>
    </div>
  );
}
