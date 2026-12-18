'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button, Card, EmptyState, Hint } from '@/components/app';
import { useAdminUi } from '../AdminUi.client';
import { useQueryUpdater } from './query';

const pagesOf = (total: number, pageSize: number) => Math.max(1, Math.ceil(total / pageSize));

/** A page past the list's last one (an old link, a list that got shorter): it has no rows to show. */
export const pastLastPage = ({ page, pageSize, total }: { page: number; pageSize: number; total: number }) =>
  total > 0 && page > pagesOf(total, pageSize);

/**
 * In place of a list's "nothing here yet" on a page past its last one: there is no such page, how
 * many there are, and the way to the last one.
 */
export function PastLastPage({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const { t, fmt, plural, number } = useAdminUi();
  const { set } = useQueryUpdater();
  const pages = pagesOf(total, pageSize);
  return (
    <Card data-testid="admin-past-last-page">
      <EmptyState
        titleAs="h2"
        title={fmt(t.kit.pastEnd.title, { page: number(page) })}
        description={plural(t.kit.pastEnd.body, pages, { count: number(pages) })}
        action={
          <Button
            variant="secondary"
            onClick={() => set({ page: pages > 1 ? String(pages) : null }, { scroll: true })}
          >
            {t.kit.pastEnd.toLast}
          </Button>
        }
      />
    </Card>
  );
}

/**
 * A list's pages: the previous and the next one, and where we are ("page 2 of 7"). Another page
 * starts at the top; the buttons stay usable while it loads (a button turned disabled under the
 * keyboard would drop the focus). Past the last page, "previous" goes to the last one.
 */
export function Pager({ page, pageSize, total }: { page: number; pageSize: number; total: number }) {
  const { t, fmt, number, dir } = useAdminUi();
  const { set } = useQueryUpdater();
  const pages = pagesOf(total, pageSize);
  if (pages <= 1 && page <= 1) return null;
  const go = (p: number) => set({ page: p > 1 ? String(p) : null }, { scroll: true });
  // the arrows point the way the pages go in the language's reading order
  const Prev = dir === 'rtl' ? ChevronRight : ChevronLeft;
  const Next = dir === 'rtl' ? ChevronLeft : ChevronRight;
  return (
    <nav aria-label={t.kit.pagesLabel} className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <Hint text={t.kit.previousHelp}>
        <Button
          variant="secondary"
          size="sm"
          icon={<Prev />}
          disabled={page <= 1}
          onClick={() => go(Math.min(page - 1, pages))}
        >
          {t.common.previous}
        </Button>
      </Hint>
      <p className="text-[13px] text-muted tabular-nums" aria-live="polite">
        {fmt(t.kit.page, { page: number(page), pages: number(pages) })}
      </p>
      <Hint text={t.kit.nextHelp}>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= pages}
          onClick={() => go(page + 1)}
          className="flex-row-reverse"
          icon={<Next />}
        >
          {t.common.next}
        </Button>
      </Hint>
    </nav>
  );
}
