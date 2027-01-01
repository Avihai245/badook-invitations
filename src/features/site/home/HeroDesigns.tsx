import type { CSSProperties } from 'react';
import type { EventType } from '@/features/invitations/contracts/types';
import { LazyTemplatePoster } from '@/features/invitations/app/LazyTemplatePoster';
import { posterFontsUrl } from '@/features/invitations/app/poster-art';
import { PosterArtLoader } from '@/features/invitations/app/PosterArtLoader.client';
import { requireTemplate } from '@/features/invitations/templates/registry';
import type { UiLocale } from '@/lib/i18n/app';

/**
 * One free design for each of the events most visitors come for. Free ones only: the visitor comes from "make
 * an invitation for free", and the first thing they tap has to be that.
 */
export const HERO_DESIGNS: readonly { id: string; type: EventType }[] = [
  { id: 'kalanit', type: 'wedding' },
  { id: 'jerusalem-stone', type: 'bar_mitzvah' },
  { id: 'safari-pals', type: 'birthday' },
  { id: 'hoop-stars', type: 'bat_mitzvah' },
  { id: 'nitzan', type: 'brit' },
  { id: 'scribble-love', type: 'engagement' },
];

/** The demo of a design for an event: the template's first one has the short address (seed-data.ts). */
export function demoSlug(id: string, type: EventType): string {
  const first = Object.keys(requireTemplate(id).defaults.defaults)[0];
  return first === type ? `demo-${id}` : `demo-${id}-${type.replace(/_/g, '-')}`;
}

/**
 * Phones: real designs in the first screen, right under "create for free", so what this is shows before any
 * scrolling (most visitors left without one). Each opens its live demo, in this tab (an app's own browser
 * may have no others), and the demo has the button to make one like it (renderer/DemoCta).
 */
export function HeroDesigns({
  locale,
  label,
  eventTypes,
}: {
  locale: UiLocale;
  label: string;
  eventTypes: Record<EventType, string>;
}) {
  return (
    <div
      id="hero-designs"
      className="site-rise -mx-5 mt-7 sm:hidden"
      style={{ '--rise-delay': '480ms' } as CSSProperties}
    >
      <PosterArtLoader fontsUrl={posterFontsUrl()} within="hero-designs" />
      <p id="hero-designs-label" className="px-5 text-[14px] font-medium text-white/85">
        {label}
      </p>
      <ul
        aria-labelledby="hero-designs-label"
        className="mt-3 flex snap-x scroll-px-5 gap-3 overflow-x-auto px-5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {HERO_DESIGNS.map(({ id, type }) => (
          <li key={id} className="w-[108px] shrink-0 snap-start">
            <a
              href={`/i/${demoSlug(id, type)}?lang=${locale}`}
              className="block rounded-[16px] text-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
            >
              <LazyTemplatePoster
                template={requireTemplate(id).manifest}
                locale={locale}
                className="rounded-[16px]! ring-1 ring-white/25"
              />
              <span className="mt-2 block text-[13px] font-semibold text-white">{eventTypes[type]}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
