'use client';

import NextLink from 'next/link';
import { useRouter } from 'next/navigation';
import { PrefetchKind } from 'next/dist/client/components/router-reducer/router-reducer-types';
import { type ComponentProps, type FocusEvent, type MouseEvent, type TouchEvent, useRef } from 'react';

type Props = ComponentProps<typeof NextLink>;

/**
 * next/link for the app's menus and lists, prefetched when the host shows they're about to go there
 * (the pointer over it, a finger on it, the keyboard on it) instead of as soon as it's on screen.
 *
 * Every screen of the app is rendered per request, and next/link prefetches every link in view: the
 * sidebar, the event's stages and the list's cards sent 10 to 13 requests to the server on each screen,
 * each one checking the session and reading the database an ocean away. They queued in front of the
 * screen the host actually asked for, which then took two seconds. With this, a screen sends only its
 * own request, and the next one starts loading the moment the pointer reaches its link (the same
 * prefetch next/link does on its own: the screen's frame and its loading skeleton).
 *
 * `prefetch` given explicitly (true, false) is kept as it is.
 */
export default function IntentLink({ prefetch, onMouseEnter, onTouchStart, onFocus, ...props }: Props) {
  const router = useRouter();
  const done = useRef(false);
  const intent = () => {
    if (done.current || prefetch !== undefined) return;
    const href = hrefOf(props.as ?? props.href);
    if (!href || !href.startsWith('/') || href.startsWith('//')) return;
    done.current = true;
    router.prefetch(href, { kind: PrefetchKind.AUTO });
  };
  return (
    <NextLink
      {...props}
      prefetch={prefetch ?? false}
      onMouseEnter={(e: MouseEvent<HTMLAnchorElement>) => {
        onMouseEnter?.(e);
        intent();
      }}
      onTouchStart={(e: TouchEvent<HTMLAnchorElement>) => {
        onTouchStart?.(e);
        intent();
      }}
      onFocus={(e: FocusEvent<HTMLAnchorElement>) => {
        onFocus?.(e);
        intent();
      }}
    />
  );
}

/** A UrlObject's address (pathname and query), for the prefetch. */
function hrefOf(href: Props['href']): string | null {
  if (typeof href === 'string') return href;
  if (!href?.pathname) return null;
  const query = href.query
    ? typeof href.query === 'string'
      ? href.query
      : new URLSearchParams(
          Object.entries(href.query).flatMap(([k, v]) =>
            v == null ? [] : Array.isArray(v) ? v.map((x) => [k, String(x)]) : [[k, String(v)]],
          ),
        ).toString()
    : '';
  return query ? `${href.pathname}?${query}` : href.pathname;
}
