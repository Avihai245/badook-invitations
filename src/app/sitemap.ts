import type { MetadataRoute } from 'next';
import { GUIDE_SLUGS } from '@/features/guide/catalog';
import { guideHref } from '@/features/guide/paths';
import { serverEnv } from '@/lib/env';

/** /sitemap.xml: the public pages meant to be found — the home page and the guides, in both languages. */
export default function sitemap(): MetadataRoute.Sitemap {
  const base = serverEnv().INVITES_PUBLIC_BASE_URL?.replace(/\/+$/, '');
  if (!base) return [];
  const page = (he: string, en: string) => {
    const languages = { he: base + he, en: base + en };
    return [languages.he, languages.en].map((url) => ({ url, alternates: { languages } }));
  };
  return [
    ...page('/', '/en'),
    ...page(guideHref('he'), guideHref('en')),
    ...GUIDE_SLUGS.flatMap((slug) => page(guideHref('he', slug), guideHref('en', slug))),
  ];
}
