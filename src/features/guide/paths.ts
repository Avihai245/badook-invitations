import type { UiLocale } from '@/lib/i18n/app';

/** The public guide's addresses: one static page per language (Hebrew at /guides, English at /en/guides). */
export const guideHref = (locale: UiLocale, slug?: string): string =>
  `${locale === 'en' ? '/en' : ''}/guides${slug ? `/${slug}` : ''}`;

/** The same page of the public site in the other language, or null for a page that has one address. */
export function otherLanguagePath(path: string, to: UiLocale): string | null {
  const bare = path.replace(/^\/en(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  if (bare !== '/' && !/^\/guides(?:\/[a-z0-9-]+)?$/.test(bare)) return null;
  return to === 'en' ? `/en${bare === '/' ? '' : bare}` : bare;
}
