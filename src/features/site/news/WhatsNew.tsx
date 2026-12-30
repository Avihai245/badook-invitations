import { ArrowRight, Check, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import { fmt, type UiLocale } from '@/lib/i18n/app';
import type { AppDict } from '@/lib/i18n/app.he';
import { planWith, type ExplainedFeature } from '../pricing';
import { Reveal } from '../Reveal';
import { Play } from '../home/Play.client';
import { GalleryScene, SeatingScene, WayScene } from './scenes';
import { newsEn } from './text.en';
import { newsHe, type NewsDict } from './text.he';
import '@/styles/site-news.css';

type NewsKey = keyof NewsDict['items'];
const ITEMS: { key: NewsKey; feature: ExplainedFeature; scene: (s: NewsDict['scenes']) => ReactNode }[] = [
  { key: 'seating', feature: 'seating_auto', scene: (s) => <SeatingScene s={s} /> },
  { key: 'gallery', feature: 'live_gallery', scene: (s) => <GalleryScene s={s} /> },
  { key: 'way', feature: 'seating_guide', scene: (s) => <WayScene s={s} /> },
];

/**
 * "What's new": AI seating, the event's own Instagram (the live gallery) and the way to the table — a
 * card each, with a scene of the tool at work. On wide, tall enough screens the cards stack: each slides
 * over the one before it as the page scrolls (position: sticky — no script).
 */
export function WhatsNew({ t, locale }: { t: AppDict; locale: UiLocale }) {
  const n = locale === 'en' ? newsEn : newsHe;
  return (
    <>
      <Reveal className="mx-auto max-w-2xl text-center">
        <p className="mb-4 inline-flex items-center gap-2 rounded-full bg-[#f3c9a0] px-3.5 py-1.5 text-[14px] font-bold text-[#1c1510]">
          <Sparkles aria-hidden className="size-4" />
          {n.eyebrow}
        </p>
        <h2 className="font-display text-[38px] leading-tight font-bold text-balance sm:text-[56px]">
          {n.title}
        </h2>
        <p className="mt-3 text-[17px] text-pretty text-white/75 sm:text-[19px]">{n.subtitle}</p>
      </Reveal>
      <ul className="hx nx-stack mt-12">
        {ITEMS.map(({ key, feature, scene }) => {
          const item = n.items[key];
          return (
            <li key={key} className={`nx-card nx-${key}`} data-news={key}>
              <div className="nx-text">
                <p className="nx-name">{item.name}</p>
                <h3 className="mt-3 font-display text-[29px] leading-[1.15] font-bold text-balance sm:text-[38px]">
                  {item.title}
                </h3>
                <p className="mt-4 text-[17px] text-pretty">{item.body}</p>
                <ul className="mt-5 flex flex-col gap-2 text-[15.5px] font-medium">
                  {item.points.map((point) => (
                    <li key={point} className="flex items-start gap-2.5">
                      <Check aria-hidden strokeWidth={3} className="mt-1 size-4 shrink-0" />
                      {point}
                    </li>
                  ))}
                </ul>
                <p className="mt-6 text-[14px] font-semibold">
                  {fmt(n.plan, { plan: t.site.plans.names[planWith(feature)] })}
                </p>
              </div>
              <Play className="nx-scene">{scene(n.scenes)}</Play>
            </li>
          );
        })}
      </ul>
      <p className="mt-12 text-center">
        <a
          href="#pricing"
          className="inline-flex h-12 items-center gap-2 rounded-btn bg-white px-5 text-[15px] font-semibold text-[#1c1510] transition-colors hover:bg-[#f6ede1]"
        >
          {n.cta}
          <ArrowRight aria-hidden className="icon-dir size-[18px]" />
        </a>
      </p>
    </>
  );
}
