'use client';

import { BookOpen, CircleHelp, Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { fmt, type UiLocale } from '@/lib/i18n/app';
import type { GuideText } from './page-text';
import { rank } from './search';
import type { SearchEntry } from './search-data';

type Labels = Pick<
  GuideText,
  | 'search'
  | 'searchPlaceholder'
  | 'popular'
  | 'popularQueries'
  | 'clear'
  | 'loading'
  | 'results'
  | 'oneResult'
  | 'near'
  | 'none'
  | 'question'
  | 'ask'
  | 'contact'
>;

const MAX = 8;
const SEARCH_PARAM = 'q';

/**
 * The public guides' search. Its index (every guide's words, in both languages) is fetched the first
 * time the field is used, so a page that is only read doesn't pay for it. What is searched stays in
 * the address (?q=), so a search can be sent as a link.
 */
export function GuideSearch({
  locale,
  labels,
  compact = false,
}: {
  locale: UiLocale;
  labels: Labels;
  /** on an article's page: the field alone, its results over the page */
  compact?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<SearchEntry[] | null>(null);
  const asked = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const id = useId();

  const load = () => {
    if (asked.current) return;
    asked.current = true;
    fetch(`/guides-data/${locale}`)
      .then((r) =>
        r.ok ? (r.json() as Promise<SearchEntry[]>) : Promise.reject(new Error(String(r.status))),
      )
      .then(setEntries)
      // tried again on the next key
      .catch(() => (asked.current = false));
  };

  const search = (value: string) => {
    setQuery(value);
    if (value.trim()) load();
    if (compact) return;
    const url = new URL(window.location.href);
    if (value.trim()) url.searchParams.set(SEARCH_PARAM, value);
    else url.searchParams.delete(SEARCH_PARAM);
    window.history.replaceState(window.history.state, '', url);
  };

  useEffect(() => {
    const given = compact ? null : new URLSearchParams(window.location.search).get(SEARCH_PARAM);
    if (given) {
      setQuery(given.slice(0, 120));
      load();
    }
    // once, with the address the page opened on
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // over an article: a tap outside puts the results away
  useEffect(() => {
    if (!compact || !query) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setQuery('');
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [compact, query]);

  const searching = query.trim().length > 0;
  const fields = (e: SearchEntry) => e.fields;
  const exact = entries && searching ? rank(entries, fields, query) : [];
  const near = entries && searching && !exact.length ? rank(entries, fields, query, true).slice(0, 4) : [];
  const shown = (exact.length ? exact : near).slice(0, MAX).map((h) => h.item);
  const status = !searching
    ? ''
    : !entries
      ? labels.loading
      : exact.length
        ? exact.length === 1
          ? labels.oneResult
          : fmt(labels.results, { n: Math.min(exact.length, MAX) })
        : near.length
          ? labels.near
          : labels.none;

  return (
    <div ref={root} className="relative" data-testid="guides-search">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          // Enter: the best answer
          if (exact[0]) window.location.assign(exact[0].item.href);
        }}
      >
        <label htmlFor={id} className="sr-only">
          {labels.search}
        </label>
        <Search
          aria-hidden
          className={`pointer-events-none absolute start-4 z-10 size-5 text-brand ${compact ? 'top-3' : 'top-[18px]'}`}
        />
        <input
          ref={field}
          id={id}
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          maxLength={120}
          value={query}
          placeholder={compact ? labels.search : labels.searchPlaceholder}
          onFocus={load}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              search('');
            }
          }}
          data-testid="guides-search-field"
          className={`w-full rounded-full border border-line-strong bg-surface ps-12 pe-12 text-ink outline-none placeholder:text-muted focus:border-brand focus:shadow-[0_0_0_4px_rgba(160,112,63,0.15)] [&::-webkit-search-cancel-button]:hidden ${
            compact ? 'h-11 text-[15px]' : 'h-14 text-[17px] shadow-[0_18px_40px_-24px_rgba(28,25,23,0.45)]'
          }`}
        />
        {query ? (
          <button
            type="button"
            aria-label={labels.clear}
            onClick={() => {
              search('');
              field.current?.focus();
            }}
            className={`absolute end-2 grid size-9 place-items-center rounded-full text-muted hover:bg-subtle hover:text-ink ${compact ? 'top-1' : 'top-2.5'}`}
          >
            <X aria-hidden className="size-[18px]" />
          </button>
        ) : null}
      </form>

      {/* said as it changes; empty until someone searches */}
      <div
        className={
          searching
            ? 'absolute inset-x-0 top-full z-30 mt-2 max-h-[min(70vh,560px)] overflow-y-auto rounded-[20px] border border-line bg-surface p-2 text-start shadow-[0_30px_70px_-24px_rgba(28,25,23,0.5)]'
            : 'sr-only'
        }
      >
        <p role="status" className="px-3 py-2 text-[13px] font-semibold text-muted">
          {status}
        </p>
        {shown.length ? (
          <ul data-testid="guides-results">
            {shown.map((e) => (
              <li key={e.title}>
                <a
                  href={e.href}
                  className="flex items-start gap-3 rounded-[14px] px-3 py-2.5 hover:bg-brand-soft/60 focus-visible:bg-brand-soft/60"
                >
                  <span className="mt-0.5 shrink-0 text-brand [&_svg]:size-[18px]">
                    {e.faq ? <CircleHelp aria-hidden /> : <BookOpen aria-hidden />}
                  </span>
                  <span className="min-w-0">
                    {e.faq ? <span className="sr-only">{labels.question}: </span> : null}
                    <span className="block text-[15px] font-semibold text-ink">{e.title}</span>
                    <span className={`block text-[13.5px] text-muted ${e.faq ? '' : 'line-clamp-2'}`}>
                      {e.text}
                    </span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        {entries && searching && !exact.length ? (
          <p className="flex flex-wrap gap-2 px-3 pt-1 pb-3">
            <a
              href={`/app/support#ask=${encodeURIComponent(query.trim())}`}
              rel="nofollow"
              className="rounded-full bg-brand-strong px-4 py-2 text-[14px] font-semibold text-white hover:bg-brand-deep"
            >
              {labels.ask}
            </a>
            <a
              href="/contact"
              className="rounded-full border border-line-strong px-4 py-2 text-[14px] font-semibold text-ink hover:bg-subtle"
            >
              {labels.contact}
            </a>
          </p>
        ) : null}
      </div>

      {compact ? null : (
        <p className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[13.5px] text-muted">
          <span>{labels.popular}</span>
          {labels.popularQueries.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => {
                search(q);
                field.current?.focus();
              }}
              className="min-h-8 rounded-full border border-line bg-surface px-3 py-1 font-medium text-ink hover:border-brand-line hover:bg-brand-soft/60"
            >
              {q}
            </button>
          ))}
        </p>
      )}
    </div>
  );
}
