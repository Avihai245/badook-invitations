/**
 * The site's former address. It stays attached to the app forever: invitations already sent (WhatsApp
 * templates approved by Meta, e-mails, printed QR codes) point at it. Once the configured public address
 * (INVITES_PUBLIC_BASE_URL) is another https domain, every page and browser request on the old host goes
 * there with the same path and query (308 keeps the method and body).
 *
 * The callers that are machines are answered here instead: Meta's webhook, the payment providers'
 * notifications, pg_net / a workflow's `curl` on the cron endpoints and a partner's server don't follow
 * a redirect — a 308 reads as "delivered" to some and as a failure to others, and either way nothing
 * runs. Their handlers check a signature or a secret, never the host, so the old address serves them
 * until each console is pointed at the new one.
 */
export const LEGACY_HOSTS = ['invitations.badooks.com'];

/** Endpoints called by other servers: served on a legacy host, never redirected. */
const MACHINE_PATHS = [
  /^\/api\/cron\//,
  /^\/api\/whatsapp\/webhook\/?$/,
  /^\/api\/billing\/payplus\/callback\/?$/,
  /^\/api\/billing\/stripe\/webhook\/?$/,
  /^\/api\/billing\/tranzila\/notify\/?$/,
  /^\/api\/partner\//,
];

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
  const pathname = path.split(/[?#]/)[0]!;
  if (MACHINE_PATHS.some((re) => re.test(pathname))) return null;
  return `${base.origin}${path}`;
}
