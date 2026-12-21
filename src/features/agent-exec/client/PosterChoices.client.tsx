'use client';

import { Crown } from 'lucide-react';
import { cn } from '@/components/app';
import { posterSample } from '@/features/invitations/app/poster';
import { TemplatePoster } from '@/features/invitations/app/TemplatePoster';
import { getTemplate } from '@/features/invitations/templates/registry';
import type { Locale } from '@/features/invitations/contracts/types';
import type { Choice } from '../types';

/**
 * Designs to choose from in the chat (list_templates): a row of the designs' posters, as the gallery
 * draws them, each a button that sends the host's pick. Loaded only when such a card shows (the
 * templates' registry stays out of the chat's own code).
 */
export default function PosterChoices({
  choices,
  locale,
  picked,
  onChoose,
}: {
  choices: readonly Choice[];
  locale: Locale;
  picked?: number;
  /** absent while a turn runs */
  onChoose?: (index: number) => void;
}) {
  return (
    <div
      className="-mx-3 mt-2 flex snap-x gap-2.5 overflow-x-auto px-3 pb-2 [scrollbar-width:thin]"
      data-testid="agent-posters"
    >
      {choices.slice(0, 24).map((c, i) => {
        const entry = c.template ? getTemplate(c.template) : undefined;
        const premium = c.label.includes('פרימיום') || /premium/i.test(c.label);
        return (
          <button
            key={i}
            type="button"
            disabled={!onChoose || picked !== undefined}
            onClick={() => onChoose?.(i)}
            aria-pressed={picked === i}
            aria-label={c.label}
            data-template={c.template}
            className={cn(
              'group w-[118px] shrink-0 snap-start rounded-[16px] p-1 text-start transition disabled:cursor-default',
              picked === i ? 'bg-brand-deep text-white' : 'hover:bg-subtle disabled:opacity-60',
            )}
          >
            {entry ? (
              <TemplatePoster
                template={entry.manifest}
                locale={locale}
                text={posterSample(entry.manifest.id, locale)}
                image={c.image ?? null}
                className="w-full"
                badge={
                  premium ? (
                    <span className="grid size-6 place-items-center rounded-full bg-black/45 text-white">
                      <Crown aria-hidden className="size-3.5" />
                    </span>
                  ) : undefined
                }
              />
            ) : (
              <span className="grid aspect-[9/16] w-full place-items-center rounded-[12px] bg-subtle text-[12px] text-muted">
                {c.label}
              </span>
            )}
            <span className="mt-1.5 block truncate px-0.5 text-[12.5px] font-semibold">
              {c.label.replace(/ · פרימיום$/, '')}
            </span>
          </button>
        );
      })}
    </div>
  );
}
