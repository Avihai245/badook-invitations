import { recordable } from '@/features/recording/privacy';
import type { MarketingEvent, MarketingParams } from './events';

/**
 * Google Analytics in the browser (docs/marketing-tracking.md): how the public site and the host's app are
 * used, for visitors who allowed measurement. Its queue is its own (`gaLayer`), so nothing here reaches the
 * tags of the container shared with the Badook portal. Addresses are sent without ids, keys or names, and
 * the page's title, which may hold an event's name, isn't sent at all.
 */

type GaWindow = Window & { gaLayer?: unknown[] };

const SETTINGS = {
  // counted here, with a cleaned address
  send_page_view: false,
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
  // cookies of this address only, apart from those of the portal's own Analytics; 13 months
  cookie_domain: 'none',
  cookie_prefix: 'rsvp',
  cookie_expires: 60 * 60 * 24 * 395,
};
/** What an address keeps of its query: which campaign led here. */
const CAMPAIGN = /^(utm_[a-z_]+|gclid|gbraid|wbraid)$/;
const ID = /^(?:[0-9a-f]{8}-[0-9a-f-]{27}|\d+)$/i;

/** The pages counted: the public site and the host's app, but for those never recorded either. */
export const measured = (pathname: string): boolean => recordable(pathname) && !/^\/[ie]\//.test(pathname);

/** An address of this site as Analytics may have it; one that isn't counted becomes the home page. */
export function analyticsUrl(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return '';
  }
  if (!measured(url.pathname)) return `${url.origin}/`;
  const path = url.pathname
    .split('/')
    .map((part) => (ID.test(part) ? ':id' : part))
    .join('/');
  const kept = [...url.searchParams].filter(([name]) => CAMPAIGN.test(name));
  const query = new URLSearchParams(kept).toString();
  return url.origin + path + (query ? `?${query}` : '');
}

/** Where the visitor came from: our own pages cleaned, another site by its address without a query. */
export function analyticsReferrer(referrer: string, origin: string): string {
  try {
    const url = new URL(referrer);
    return url.origin === origin ? analyticsUrl(referrer) : url.origin + url.pathname;
  } catch {
    return '';
  }
}

/** A step of the funnel under Analytics' own names; null for what it counts otherwise. */
export function analyticsEvent(
  name: MarketingEvent,
  { content_name, ...params }: MarketingParams,
  once?: string,
): { name: string; params: Record<string, unknown> } | null {
  if (name === 'inv_page_view') return null;
  if (name !== 'inv_begin_checkout' && name !== 'inv_purchase') return { name: name.slice(4), params };
  return {
    name: name.slice(4),
    params: {
      ...params,
      ...(once ? { transaction_id: once } : {}),
      items: [{ item_id: content_name, item_name: content_name, price: params.value, quantity: 1 }],
    },
  };
}

// gtag() pushes its `arguments` object: Google's script reads commands only in that form
function gtag(..._args: unknown[]) {
  // eslint-disable-next-line prefer-rest-params
  ((window as GaWindow).gaLayer ??= []).push(arguments);
}

let loaded = false;
let previous = '';
let last: string | null = null;

/** The visitor allowed it and this page is on screen: loads Analytics once, and counts the page. */
export function countPage(id: string, pathname: string): void {
  if (last === pathname) return;
  last = pathname;
  const page = {
    page_location: analyticsUrl(window.location.href),
    page_referrer: previous || analyticsReferrer(document.referrer, window.location.origin),
    page_title: new URL(analyticsUrl(window.location.origin + pathname)).pathname,
  };
  previous = page.page_location;
  // for every event from here on, also those Google's script sends by itself (time on the page)
  gtag('set', page);
  if (!loaded) {
    loaded = true;
    // the same answer Tag Manager gets (Marketing.client.tsx): the two share it on a page
    gtag('consent', 'default', {
      ad_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'granted',
      analytics_storage: 'granted',
    });
    // "set" and not only "config": Google's script starts the stream by itself before it reads "config",
    // and would count the first page twice, with the default cookies
    gtag('set', SETTINGS);
    gtag('js', new Date());
    gtag('config', id, SETTINGS);
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}&l=gaLayer`;
    document.head.append(script);
  }
  gtag('event', 'page_view', page);
}

export function countStep(name: MarketingEvent, params: MarketingParams, once?: string): void {
  const event = analyticsEvent(name, params, once);
  if (event) gtag('event', event.name, event.params);
}

export const analyticsLoaded = (): boolean => loaded;
