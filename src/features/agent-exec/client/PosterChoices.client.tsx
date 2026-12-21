'use client';

import { Crown, Plus } from 'lucide-react';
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
      {choices.slice(0, 25).map((c, i) => {
        if (c.more)
          return (
            <button
              key={i}
              type="button"
              disabled={!onChoose || picked !== undefined}
              onClick={() => onChoose?.(i)}
              aria-pressed={picked === i}
              data-testid="agent-posters-more"
              className={cn(
                'grid w-[118px] shrink-0 snap-start place-content-center justify-items-center gap-2 rounded-[16px] border-2 border-dashed p-2 text-center text-[13px] font-semibold transition disabled:cursor-default',
                picked === i
                  ? 'border-brand-deep bg-brand-deep text-white'
                  : 'border-line text-brand-deep hover:border-brand-deep disabled:opacity-60',
              )}
            >
              <span className="grid size-10 place-items-center rounded-full bg-subtle text-brand-deep">
                <Plus aria-hidden className="size-5" />
              </span>
              {c.label}
            </button>
          );
        const entry = c.template ? getTemplate(c.template) : undefined;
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
                  c.premium ? (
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
