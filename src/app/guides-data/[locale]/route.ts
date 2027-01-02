import { searchEntries } from '@/features/guide/search-data';
import { serverEnv } from '@/lib/env';

// Static: made at build time, one file per language.
export const dynamic = 'force-static';
export const dynamicParams = false;
export const generateStaticParams = () => [{ locale: 'he' }, { locale: 'en' }];

/** GET /guides-data/<language> — what the guides' search looks in, fetched when someone starts to search. */
export async function GET(_request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return Response.json(searchEntries(locale === 'en' ? 'en' : 'he', serverEnv().INVITES_FREE_RSVP), {
    headers: { 'cache-control': 'public, max-age=3600', 'x-robots-tag': 'noindex' },
  });
}
