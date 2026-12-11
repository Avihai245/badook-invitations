/**
 * The site's former address. It stays attached to the app forever: invitations already sent (WhatsApp
 * templates approved by Meta, e-mails, printed QR codes) point at it. Once the configured public address
 * (INVITES_PUBLIC_BASE_URL) is another https domain, every request on the old host — pages, the public
 * invitation, the API, webhooks, payment notifications, the cron and the partner API — goes there with
 * the same path and query. 308 keeps the method and body, so POSTs survive the move.
 */
export const LEGACY_HOSTS = ['invitations.badooks.com'];

/** Where a request on a legacy host goes, or null to serve it here. */
export function legacyRedirect(
  host: string | null,
  configured: string | undefined,
  pathAndQuery: string,
): string | null {
  const seen = (host ?? '').split(',')[0]!.trim().toLowerCase().replace(/:\d+$/, '');
  if (!LEGACY_HOSTS.includes(seen) || !configured) return null;
  let base: URL;
  try {
    base = new URL(configured);
  } catch {
    return null;
  }
  if (base.protocol !== 'https:' || LEGACY_HOSTS.includes(base.hostname.toLowerCase())) return null;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/i.test(base.hostname) || /\.amplifyapp\.com$/i.test(base.hostname))
    return null;
  const path = pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`;
  return `${base.origin}${path}`;
}
