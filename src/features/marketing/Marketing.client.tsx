'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { privacySignal } from '@/features/insights/client/beacon';
import { measureAllowed, useConsent } from '@/features/site/consent';
import { analyticsLoaded, measured } from './analytics';
import { marketing, startAnalytics, startMarketing, stopMarketing } from './events';
import { trackedPath } from './paths';
import { SIGNUP_COOKIE } from './signup';

type LayerWindow = Window & { dataLayer?: unknown[] };

let loaded = false;

/** Google Tag Manager's own snippet, with the consent the visitor gave stated for Google's tags. */
function loadTagManager(id: string) {
  if (loaded) return;
  loaded = true;
  const w = window as LayerWindow;
  const layer = (w.dataLayer ??= []);
  // gtag() pushes its `arguments` object: Tag Manager reads commands only in that form
  function gtag(..._args: unknown[]) {
    // eslint-disable-next-line prefer-rest-params
    layer.push(arguments);
  }
  gtag('consent', 'default', {
    ad_storage: 'granted',
    ad_user_data: 'granted',
    ad_personalization: 'granted',
    analytics_storage: 'granted',
  });
  layer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`;
  document.head.append(script);
}

/** A sign-up the server left to count (signup.ts): read once and removed. */
function takeSignup(): string | null {
  const value = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${SIGNUP_COOKIE}=`))
    ?.slice(SIGNUP_COOKIE.length + 1);
  if (!value) return null;
  document.cookie = `${SIGNUP_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
  return value === 'google' ? 'google' : 'email';
}

/**
 * Marketing measurement (docs/marketing-tracking.md): from the first moment, and on the pages of paths.ts
 * only, loads Tag Manager and counts the page views; the other steps come
 * from where they happen (events.ts). Google Analytics, when this deployment has it, counts the host's app
 * too (analytics.ts). Nothing is loaded, stored or sent under Global Privacy Control or
 * Do Not Track, or before a yes where one is needed first (site/region.ts). Taking the permission back reloads the page without it.
 */
export function Marketing({ gtmId, gaId = null }: { gtmId: string; gaId?: string | null }) {
  const pathname = usePathname();
  const consent = useConsent();
  const [mounted, setMounted] = useState(false);
  const counted = useRef<string | null>(null);
  useEffect(() => setMounted(true), []);

  const allowed = mounted && !privacySignal() && measureAllowed(consent, 'marketing');
  // not allowed, and not just "not answered yet" (its steps wait for the answer)
  const refused = mounted && !allowed && (consent?.marketing === false || privacySignal());
  const tracked = trackedPath(pathname);

  useEffect(() => {
    if (!refused) return;
    stopMarketing();
    if (loaded || analyticsLoaded()) window.location.reload();
  }, [refused]);

  useEffect(() => {
    if (!allowed || !tracked) return;
    loadTagManager(gtmId);
    const pageView = counted.current !== pathname;
    counted.current = pathname;
    startMarketing({ pageView });
    const method = takeSignup();
    if (method) marketing('inv_sign_up', { method });
  }, [allowed, tracked, pathname, gtmId]);

  useEffect(() => {
    if (allowed && gaId && measured(pathname)) startAnalytics(gaId, pathname);
  }, [allowed, pathname, gaId]);

  // the home page's prices, once a visit to the page
  useEffect(() => {
    if (!mounted || refused || (pathname !== '/' && pathname !== '/en')) return;
    const prices = document.getElementById('pricing');
    if (!prices) return;
    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        seen.disconnect();
        marketing('inv_view_pricing', { content_name: 'pricing' });
      },
      { rootMargin: '-25% 0px' },
    );
    seen.observe(prices);
    return () => seen.disconnect();
  }, [mounted, refused, pathname]);

  return null;
}
