import { notFound, redirect } from 'next/navigation';
import { guideArticle } from '@/features/guide/articles';
import { guideHref } from '@/features/guide/paths';
import { getUi } from '@/lib/i18n/server';

/** /app/guide/<slug> — an older link to an article (a saved chat, an email): its public page. */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const [{ slug }, { locale }] = await Promise.all([params, getUi()]);
  if (!guideArticle(slug)) notFound();
  redirect(guideHref(locale, slug));
}
