/**
 * The funnel's events, handed to Google Tag Manager's data layer, where the tags (Meta's pixel and any
 * other) pick them up. Every name starts with `inv_`, so in the container shared with the Badook portal
 * the invitations' events are told apart from the portal's. Only what happened is sent, never who: no
 * names, emails, phones, guests or invitation addresses.
 */
export type MarketingEvent =
  /** a page of paths.ts was seen */
  | 'inv_page_view'
  /** the prices on the home page came into view */
  | 'inv_view_pricing'
  /** the contact form was sent */
  | 'inv_contact'
  /** an account was opened (params.method: email | google) */
  | 'inv_sign_up'
  /** an invitation was made */
  | 'inv_create_invitation'
  /** an invitation was published for the first time */
  | 'inv_publish_invitation'
  /** the payment page opened (value, currency, content_name) */
  | 'inv_begin_checkout'
  /** a payment went through (value, currency, content_name); its id is the purchase's own */
  | 'inv_purchase';

export type MarketingParams = Record<string, string | number>;

interface Queued {
  name: MarketingEvent;
  params: MarketingParams;
  /** the event's own id, when it must count once however many times its page is opened */
  once?: string;
}

type LayerWindow = Window & { dataLayer?: unknown[] };

const MAX_PENDING = 20;
const ONCE = 'badook:counted:';

// waiting: not known yet whether this visitor allows it (kept, in memory only); on: sent; off: dropped
let state: 'waiting' | 'on' | 'off' = 'waiting';
let pending: Queued[] = [];

function push({ name, params, once }: Queued) {
  try {
    if (once) {
      if (localStorage.getItem(ONCE + once)) return;
      localStorage.setItem(ONCE + once, '1');
    }
  } catch {
    // no storage: the id still lets the receiving side drop a repeat
  }
  const w = window as LayerWindow;
  const layer = (w.dataLayer ??= []);
  // the layer merges objects into what it remembers: emptied first, so an old value can't ride along
  layer.push({ inv_params: null });
  layer.push({
    event: name,
    inv_event_id: once ?? crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    inv_params: { ...params, content_category: 'invitations' },
  });
}

/** Sends one step of the funnel — if the visitor allowed it; measuring never breaks the page. */
export function marketing(
  name: MarketingEvent,
  params: MarketingParams = {},
  opts: { once?: string } = {},
): void {
  try {
    if (typeof window === 'undefined' || state === 'off') return;
    const item = { name, params, ...opts };
    if (state === 'on') push(item);
    else if (pending.length < MAX_PENDING) pending.push(item);
  } catch {
    // never the visitor's problem
  }
}

/** The visitor allowed it: a new page's view goes first, then what waited. */
export function startMarketing({ pageView = false }: { pageView?: boolean } = {}): void {
  state = 'on';
  if (pageView) marketing('inv_page_view');
  const waited = pending;
  pending = [];
  for (const item of waited) marketing(item.name, item.params, { once: item.once });
}

/** Refused, or not offered here: nothing is kept and nothing is sent. */
export function stopMarketing(): void {
  state = 'off';
  pending = [];
}
