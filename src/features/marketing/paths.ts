/**
 * The pages marketing measurement may start on and count as page views: the public site, sign-up and
 * sign-in, the list of events, the design gallery and billing. Everything else is left out — an event's
 * own pages (guests, replies, seating, photos: other people's details), the admin console, one-time
 * sign-in links, password pages and the privacy forms. Guests' pages (/i, /e, /review) have layouts of
 * their own, without any of this.
 */
const TRACKED = new Set([
  '/',
  '/en',
  '/signup',
  '/login',
  '/contact',
  '/terms',
  '/privacy',
  '/cookies',
  '/accessibility',
  '/refunds',
  '/app/invitations',
  '/app/invitations/new',
  '/app/billing',
]);

export const trackedPath = (pathname: string): boolean => TRACKED.has(pathname.replace(/(.)\/+$/, '$1'));
