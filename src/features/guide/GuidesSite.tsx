import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CalendarHeart,
  ChevronDown,
  Lightbulb,
  LayoutGrid,
  ListChecks,
  Mail,
  Palette,
  PartyPopper,
  Plus,
  Rocket,
  Send,
  UserRound,
  Wrench,
} from 'lucide-react';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Fragment, type ReactNode } from 'react';
import { SiteFooter } from '@/features/site/SiteFooter';
import { SiteHeader } from '@/features/site/SiteHeader.client';
import { serverEnv } from '@/lib/env';
import { fmt, type UiLocale } from '@/lib/i18n/app';
import { dictFor } from '@/lib/i18n/dict';
import { GUIDE_ARTICLES, GUIDE_FAQ, guideArticle } from './articles';
import { guideFor } from './free-rsvp';
import { GoButton, GoChip, GuideShot, SeeChip, Words } from './GuideParts';
import { GuideSearch } from './GuideSearch.client';
import { guideText } from './page-text';
import { guideHref } from './paths';
import { GUIDE_SECTIONS, type GuideArticle, type GuideFaq, type GuideSection } from './types';

/**
 * The public guides: /guides (the search, every guide by topic, the thirty questions) and
 * /guides/<slug>, in Hebrew and, under /en, in English. Static pages rendered on the server; the
 * search is their only code of their own in the browser. They show no locks and no prices: a guide
 * that needs a plan says so in one quiet line.
 */

const ICONS: Record<GuideSection, ReactNode> = {
  start: <Rocket />,
  design: <Palette />,
  invite: <Send />,
  plan: <ListChecks />,
  arrange: <LayoutGrid />,
  celebrate: <PartyPopper />,
  account: <UserRound />,
  fix: <Wrench />,
  faq: <CalendarHeart />,
};
const SECTIONS = GUIDE_SECTIONS.filter((s) => s !== 'faq');
/** The guide as this deployment's plans are (INVITES_FREE_RSVP). */
const guide = () => guideFor(serverEnv().INVITES_FREE_RSVP);
const articleHere = (slug: string) => guide().articles.find((a) => a.slug === slug);
const inSection = (section: GuideSection) => guide().articles.filter((a) => a.section === section);
/** A newcomer's first guides, in the order of a first hour. */
const PATH = ['quick-start', 'create-invitation', 'publish-and-share', 'import-guests', 'whatsapp-sending'];

const base = () => serverEnv().INVITES_PUBLIC_BASE_URL?.replace(/\/+$/, '');

function metadataFor(locale: UiLocale, title: string, description: string, slug?: string): Metadata {
  const site = base();
  const brand = dictFor(locale).brand;
  return {
    title: { absolute: `${title} · ${brand}` },
    description,
    robots: { index: true, follow: true },
    openGraph: { title, description, type: slug ? 'article' : 'website' },
    alternates: site
      ? {
          canonical: `${site}${guideHref(locale, slug)}`,
          languages: {
            he: `${site}${guideHref('he', slug)}`,
            en: `${site}${guideHref('en', slug)}`,
            'x-default': `${site}${guideHref('he', slug)}`,
          },
        }
      : undefined,
  };
}

export const guidesMetadata = (locale: UiLocale): Metadata =>
  metadataFor(locale, guideText(locale).metaTitle, guideText(locale).metaDescription);

export function guideMetadata(locale: UiLocale, slug: string): Metadata {
  const a = articleHere(slug);
  return a ? metadataFor(locale, a.title[locale], a.what[locale], slug) : {};
}

/** Structured data for search engines (`<` escaped: the text can't close the script). */
const JsonLd = ({ data }: { data: object }) => (
  <script
    type="application/ld+json"
    dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
  />
);

function Shell({ locale, children }: { locale: UiLocale; children: ReactNode }) {
  return (
    <div data-clarity-unmask="true" className="flex min-h-dvh flex-col">
      <SiteHeader />
      <main id="main" className="flex-1">
        {children}
      </main>
      <SiteFooter t={dictFor(locale)} />
    </div>
  );
}

const searchLabels = (locale: UiLocale) => {
  const t = guideText(locale);
  return {
    search: t.search,
    searchPlaceholder: t.searchPlaceholder,
    popular: t.popular,
    popularQueries: t.popularQueries,
    clear: t.clear,
    loading: t.loading,
    results: t.results,
    oneResult: t.oneResult,
    near: t.near,
    none: t.none,
    question: t.question,
    ask: t.ask,
    contact: t.contact,
  };
};

function Faq({
  items,
  locale,
  links = true,
}: {
  items: GuideFaq[];
  locale: UiLocale;
  /** false: on the guide they would link to */
  links?: boolean;
}) {
  const t = guideText(locale);
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((f) => {
        const more = links && f.more ? guideArticle(f.more) : undefined;
        return (
          <details
            key={f.q.he}
            id={`q${GUIDE_FAQ.findIndex((x) => x.q === f.q) + 1}`}
            className="group scroll-mt-20 rounded-[16px] border border-line bg-surface px-4 sm:px-5"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3.5 text-[16px] font-semibold [&::-webkit-details-marker]:hidden">
              {f.q[locale]}
              <Plus
                aria-hidden
                className="size-5 shrink-0 text-brand transition-transform duration-200 group-open:rotate-45"
              />
            </summary>
            <p className="text-[15px] leading-[1.7] text-pretty text-muted">
              <Words text={f.a[locale]} />
            </p>
            <p className="pt-2 pb-4">
              {more ? (
                <a
                  href={guideHref(locale, more.slug)}
                  className="inline-flex min-h-8 items-center text-[14px] font-semibold text-brand-deep underline decoration-brand-line underline-offset-4 hover:decoration-brand"
                >
                  {t.faqMore} {more.title[locale]}
                </a>
              ) : null}
            </p>
          </details>
        );
      })}
    </div>
  );
}

/** "Still stuck?": the assistant (for a signed-in host) and the team, at the end of every guides page. */
function Stuck({ locale }: { locale: UiLocale }) {
  const t = guideText(locale);
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-[20px] border border-brand-line bg-brand-soft/60 p-5 sm:p-6">
      <div>
        <h2 className="text-[18px] font-bold">{t.stuckTitle}</h2>
        <p className="mt-1 text-[14.5px] text-pretty text-muted">{t.stuckBody}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- no router on this page */}
        <a
          href="/app/support#ask"
          rel="nofollow"
          className="inline-flex h-11 items-center gap-2 rounded-btn bg-brand-strong px-4 text-[14.5px] font-semibold text-white hover:bg-brand-deep"
        >
          <Bot aria-hidden className="size-[18px]" />
          {t.ask}
        </a>
        <a
          href="/contact"
          className="inline-flex h-11 items-center gap-2 rounded-btn border border-line-strong bg-surface px-4 text-[14.5px] font-semibold hover:bg-subtle"
        >
          <Mail aria-hidden className="size-[18px]" />
          {t.contact}
        </a>
      </div>
    </section>
  );
}

/** /guides */
export function GuidesIndexPage({ locale }: { locale: UiLocale }) {
  const t = guideText(locale);
  return (
    <Shell locale={locale}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          inLanguage: locale,
          mainEntity: guide().faq.map((f) => ({
            '@type': 'Question',
            name: f.q[locale],
            acceptedAnswer: { '@type': 'Answer', text: f.a[locale] },
          })),
        }}
      />
      <div className="border-b border-line bg-[radial-gradient(60%_120%_at_85%_0%,#F8E3D6,transparent_70%)] dark:bg-none">
        <div className="mx-auto max-w-[720px] px-5 pt-12 pb-10 text-center sm:px-6 sm:pt-16 sm:pb-12">
          <h1 className="font-display text-[38px] leading-tight font-bold tracking-[-0.01em] text-balance sm:text-[52px]">
            {t.title}
          </h1>
          <p className="mt-3 mb-7 text-[17px] text-pretty text-muted">{t.subtitle}</p>
          <GuideSearch locale={locale} labels={searchLabels(locale)} />
        </div>
      </div>

      <div className="mx-auto max-w-[1100px] px-5 py-10 sm:px-6 sm:py-14">
        <section aria-labelledby="path">
          <h2 id="path" className="text-[20px] font-bold">
            {t.path}
          </h2>
          <ol className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {PATH.map((slug, i) => (
              <li key={slug}>
                <a
                  href={guideHref(locale, slug)}
                  className="flex h-full items-center gap-3 rounded-[16px] border border-brand-line bg-brand-soft/50 p-3.5 text-[15px] leading-snug font-semibold hover:bg-brand-soft lg:flex-col lg:items-start"
                >
                  <span
                    aria-hidden
                    className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-strong text-[14px] font-bold text-white"
                  >
                    {i + 1}
                  </span>
                  {guideArticle(slug)!.title[locale]}
                </a>
              </li>
            ))}
          </ol>
        </section>

        <nav aria-label={t.jump} className="mt-10 flex flex-wrap gap-2">
          {[...SECTIONS, 'faq' as const].map((s) => (
            <a
              key={s}
              href={`#${s}`}
              className="inline-flex min-h-10 items-center gap-2 rounded-full border border-line bg-surface px-4 text-[14px] font-semibold hover:border-brand-line hover:bg-brand-soft/60 [&_svg]:size-4 [&_svg]:text-brand"
            >
              {ICONS[s]}
              {t.sections[s].title}
            </a>
          ))}
        </nav>

        <div className="mt-10 flex flex-col gap-12">
          {SECTIONS.map((s) => (
            <section key={s} id={s} aria-labelledby={`${s}-title`} className="scroll-mt-20">
              <div className="flex items-center gap-3">
                <span
                  aria-hidden
                  className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-brand-soft text-brand-deep [&_svg]:size-[22px]"
                >
                  {ICONS[s]}
                </span>
                <div>
                  <h2 id={`${s}-title`} className="font-display text-[26px] leading-tight font-bold">
                    {t.sections[s].title}
                  </h2>
                  <p className="text-[14.5px] text-muted">{t.sections[s].body}</p>
                </div>
              </div>
              <ul className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {inSection(s).map((a) => (
                  <li key={a.slug}>
                    <a
                      href={guideHref(locale, a.slug)}
                      className="group flex h-full items-start gap-3 rounded-[16px] border border-line bg-surface p-4 transition-colors hover:border-brand-line hover:bg-brand-soft/40"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-[16px] leading-snug font-semibold">
                          {a.title[locale]}
                        </span>
                        <span className="mt-1 line-clamp-2 text-[13.5px] leading-[1.55] text-muted">
                          {a.what[locale]}
                        </span>
                      </span>
                      <ArrowRight
                        aria-hidden
                        className="icon-dir mt-1 size-4 shrink-0 text-faint group-hover:text-brand-deep"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <section id="faq" aria-labelledby="faq-title" className="mx-auto mt-16 max-w-[820px] scroll-mt-20">
          <h2 id="faq-title" className="mb-6 text-center font-display text-[32px] leading-tight font-bold">
            {t.faqTitle}
          </h2>
          <Faq items={guide().faq} locale={locale} />
        </section>
        <div className="mx-auto mt-12 max-w-[820px]">
          <Stuck locale={locale} />
        </div>
      </div>
    </Shell>
  );
}

/** Every guide, by topic, beside an article on a computer: the topic being read is open. */
function Contents({ article, locale }: { article: GuideArticle; locale: UiLocale }) {
  const t = guideText(locale);
  return (
    <nav
      aria-label={t.all}
      className="sticky top-20 max-h-[calc(100dvh-96px)] overflow-y-auto pe-2 pb-6 text-[14px]"
    >
      <a href={guideHref(locale)} className="block rounded-btn px-2 py-1.5 font-bold hover:bg-subtle">
        {t.all}
      </a>
      {SECTIONS.map((s) => (
        <details key={s} open={s === article.section} className="group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-btn px-2 py-2 font-semibold text-muted hover:bg-subtle hover:text-ink [&::-webkit-details-marker]:hidden">
            {t.sections[s].title}
            <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
          </summary>
          <ul className="mb-2 ms-2 border-s border-line">
            {inSection(s).map((a) => {
              const here = a.slug === article.slug;
              return (
                <li key={a.slug}>
                  <a
                    href={guideHref(locale, a.slug)}
                    aria-current={here ? 'page' : undefined}
                    className={`-ms-px block border-s-2 py-1.5 ps-3 leading-snug ${
                      here
                        ? 'border-brand font-semibold text-brand-deep'
                        : 'border-transparent text-muted hover:text-ink'
                    }`}
                  >
                    {a.title[locale]}
                  </a>
                </li>
              );
            })}
          </ul>
        </details>
      ))}
    </nav>
  );
}

/** /guides/<slug> */
export function GuideArticlePage({ locale, slug }: { locale: UiLocale; slug: string }) {
  const a = articleHere(slug);
  // an address that isn't a guide (mistyped, or one that is gone): all the guides and their search
  if (!a) redirect(guideHref(locale));
  const t = guideText(locale);
  const at = GUIDE_ARTICLES.findIndex((x) => x.slug === slug);
  const [previous, following] = [GUIDE_ARTICLES[at - 1], GUIDE_ARTICLES[at + 1]];
  const go = a.go ?? a.screens?.[0];
  const questions = guide().faq.filter((f) => f.more === slug);
  const site = base() ?? '';
  const crumbs = [
    { name: t.guides, href: guideHref(locale) },
    { name: t.sections[a.section].title, href: `${guideHref(locale)}#${a.section}` },
  ];
  return (
    <Shell locale={locale}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [crumbs[0]!, { name: a.title[locale], href: guideHref(locale, slug) }].map(
            (c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${site}${c.href}` }),
          ),
        }}
      />
      <div className="mx-auto grid max-w-[1100px] gap-10 px-5 pt-6 pb-14 sm:px-6 lg:grid-cols-[250px_minmax(0,1fr)] lg:pt-8">
        <aside className="max-lg:hidden">
          <Contents article={a} locale={locale} />
        </aside>
        <div className="min-w-0 max-w-[760px]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav aria-label={t.breadcrumb}>
              <ol className="flex flex-wrap items-center gap-1.5 text-[13.5px] text-muted">
                {crumbs.map((c, i) => (
                  <Fragment key={c.href}>
                    {i ? <li aria-hidden>/</li> : null}
                    <li>
                      <a
                        href={c.href}
                        className="inline-flex min-h-8 items-center hover:text-ink hover:underline"
                      >
                        {c.name}
                      </a>
                    </li>
                  </Fragment>
                ))}
              </ol>
            </nav>
            <div className="w-full sm:w-[260px]">
              <GuideSearch locale={locale} labels={searchLabels(locale)} compact />
            </div>
          </div>

          <article data-testid="guide-article" data-slug={a.slug} className="mt-5">
            <h1 className="font-display text-[32px] leading-[1.15] font-bold tracking-[-0.01em] text-balance sm:text-[42px]">
              {a.title[locale]}
            </h1>
            <p className="mt-3 text-[17px] leading-[1.65] text-pretty">
              <Words text={a.what[locale]} />
            </p>
            <p className="mt-2 text-[15.5px] leading-[1.65] text-pretty text-muted">
              <b className="font-semibold text-brand-deep">{t.why}: </b>
              {a.why[locale]}
            </p>
            {go ? (
              <p className="mt-5">
                <GoButton to={go} locale={locale} />
              </p>
            ) : null}
            {a.shot ? (
              <div className="mt-6">
                <GuideShot id={a.shot} locale={locale} eager />
              </div>
            ) : null}

            <h2 className="mt-10 text-[22px] font-bold">{t.steps}</h2>
            <ol className="mt-4 flex flex-col">
              {a.steps.map((s, i) => {
                const see = s.see ? guideArticle(s.see) : undefined;
                return (
                  <li key={s.he} className="relative flex gap-4 pb-7 last:pb-0">
                    {i < a.steps.length - 1 ? (
                      <span aria-hidden className="absolute start-[17px] top-9 bottom-0 w-px bg-line" />
                    ) : null}
                    <span
                      aria-hidden
                      className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-strong text-[15px] font-bold text-white"
                    >
                      {i + 1}
                    </span>
                    <div className="min-w-0 flex-1 pt-1.5">
                      <p className="text-[16px] leading-[1.65] text-pretty">
                        <Words text={s[locale]} />
                      </p>
                      {s.go || see ? (
                        <p className="mt-2.5 flex flex-wrap gap-2">
                          {s.go ? <GoChip to={s.go} locale={locale} /> : null}
                          {see ? (
                            <SeeChip
                              title={see.title[locale]}
                              locale={locale}
                              href={guideHref(locale, see.slug)}
                            />
                          ) : null}
                        </p>
                      ) : null}
                      {s.shot ? (
                        <div className="mt-4">
                          <GuideShot id={s.shot} locale={locale} />
                        </div>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ol>

            {a.tips?.length ? (
              <section className="mt-9 rounded-[18px] border border-line bg-subtle p-5">
                <h2 className="flex items-center gap-2 text-[17px] font-bold">
                  <Lightbulb aria-hidden className="size-5 text-brand" />
                  {t.tips}
                </h2>
                <ul className="mt-3 flex flex-col gap-3 text-[15px] leading-[1.65]">
                  {a.tips.map((tip) => {
                    const see = tip.see ? guideArticle(tip.see) : undefined;
                    return (
                      <li key={tip.he} className="border-s-2 border-brand-line ps-3">
                        <Words text={tip[locale]} />
                        {tip.go || see ? (
                          <span className="mt-2 flex flex-wrap gap-2">
                            {tip.go ? <GoChip to={tip.go} locale={locale} /> : null}
                            {see ? (
                              <SeeChip
                                title={see.title[locale]}
                                locale={locale}
                                href={guideHref(locale, see.slug)}
                              />
                            ) : null}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
            {a.plan ? <p className="mt-4 text-[13.5px] text-muted">{t.plan[a.plan]}</p> : null}
          </article>

          {questions.length ? (
            <section className="mt-10">
              <h2 className="mb-3 text-[20px] font-bold">{t.related}</h2>
              <Faq items={questions} locale={locale} links={false} />
            </section>
          ) : null}

          <section className="mt-10">
            <h2 className="mb-3 text-[20px] font-bold">{t.next}</h2>
            <ul className="grid gap-2.5 sm:grid-cols-3">
              {a.next.map((n) => (
                <li key={n}>
                  <a
                    href={guideHref(locale, n)}
                    className="flex h-full items-center justify-between gap-2 rounded-[14px] border border-line bg-surface p-3.5 text-[14.5px] leading-snug font-semibold hover:border-brand-line hover:bg-brand-soft/40"
                  >
                    {guideArticle(n)!.title[locale]}
                    <ArrowRight aria-hidden className="icon-dir size-4 shrink-0 text-brand" />
                  </a>
                </li>
              ))}
            </ul>
          </section>

          <div className="mt-10">
            <Stuck locale={locale} />
          </div>

          <nav
            aria-label={fmt(t.progress, { n: at + 1, total: GUIDE_ARTICLES.length })}
            className="mt-8 grid grid-cols-2 gap-3 border-t border-line pt-5 text-[14px]"
          >
            {previous ? (
              <a href={guideHref(locale, previous.slug)} rel="prev" className="group rounded-btn">
                <span className="flex items-center gap-1 text-[13px] text-muted">
                  <ArrowLeft aria-hidden className="icon-dir size-3.5" />
                  {t.previous}
                </span>
                <span className="mt-0.5 block font-semibold group-hover:underline">
                  {previous.title[locale]}
                </span>
              </a>
            ) : (
              <span />
            )}
            {following ? (
              <a href={guideHref(locale, following.slug)} rel="next" className="group rounded-btn text-end">
                <span className="flex items-center justify-end gap-1 text-[13px] text-muted">
                  {t.following}
                  <ArrowRight aria-hidden className="icon-dir size-3.5" />
                </span>
                <span className="mt-0.5 block font-semibold group-hover:underline">
                  {following.title[locale]}
                </span>
              </a>
            ) : null}
          </nav>
        </div>
      </div>
    </Shell>
  );
}
