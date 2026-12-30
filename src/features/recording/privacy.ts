/**
 * What a recording may never carry in an address (docs/session-recording.md). The words and pictures of
 * a page are hidden by `data-clarity-mask` on every <body>; addresses are not, so they are cleaned here.
 */

/**
 * Query parameters that open something, or say who someone is: a guest's personal link (?g=), a gallery's,
 * an album's and a station's keys (?t=, ?a=), sign-in links, where to go after signing in. The same list is
 * set in the Clarity project (Settings › Masking › Mask query parameters).
 */
export const SECRET_PARAMS = [
  'g',
  't',
  'a',
  's',
  'k',
  'key',
  'code',
  'token',
  'token_hash',
  'input_token',
  'next',
  'name',
  'email',
  'phone',
] as const;

/**
 * Never recorded: pages whose address itself is the key (gifts, a draft's review), one-time sign-in and
 * password pages, the admin console (every customer's details), the venue's screen (hours of slides,
 * nobody using it), the editor's inner frames and the developers' pages.
 */
const NEVER = [
  /^\/(app\/)?gift(\/|$)/,
  /^\/review(\/|$)/,
  /^\/auth(\/|$)/,
  /^\/app\/admin(\/|$)/,
  /^\/app\/preview-frame(\/|$)/,
  /^\/e\/[^/]+\/projector(\/|$)/,
  /^\/(dev|api)(\/|$)/,
];

export const recordable = (pathname: string): boolean => !NEVER.some((p) => p.test(pathname));

export type RecordingArea = 'site' | 'app' | 'invitation' | 'event';

/** Which part of the product a page is: a filter in Clarity (the custom tag "area"). */
export function areaOf(pathname: string): RecordingArea {
  if (/^\/app(\/|$)/.test(pathname)) return 'app';
  if (/^\/i\//.test(pathname)) return 'invitation';
  if (/^\/e\//.test(pathname)) return 'event';
  return 'site';
}

/** Links that hold a phone number, an email or a message to someone. */
const PERSONAL_HOSTS = /(^|\.)(wa\.me|whatsapp\.com)$/;

/** An address as a recording may carry it: no phone numbers, no emails, no keys. */
export function cleanUrl(href: string, base: string): string {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return url.protocol;
  if (PERSONAL_HOSTS.test(url.hostname)) return `${url.origin}/`;
  if (url.origin !== new URL(base).origin) return href;
  if (!recordable(url.pathname)) return `${url.origin}/`;
  let changed = false;
  for (const name of SECRET_PARAMS)
    if (url.searchParams.has(name)) {
      url.searchParams.delete(name);
      changed = true;
    }
  return changed ? url.href : href;
}
