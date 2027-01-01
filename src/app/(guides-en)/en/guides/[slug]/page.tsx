import type { Metadata } from 'next';
import { GuideArticlePage, guideMetadata, guideStaticParams } from '@/features/guide/GuidesSite';

// Static: every guide is made at build time, and an address that isn't one is "not found".
export const revalidate = 3600;
export const dynamicParams = false;
export const generateStaticParams = guideStaticParams;

type Params = Promise<{ slug: string }>;

export const generateMetadata = async ({ params }: { params: Params }): Promise<Metadata> =>
  guideMetadata('en', (await params).slug);

/** /en/guides/<slug>: one guide. */
export default async function Page({ params }: { params: Params }) {
  return <GuideArticlePage locale="en" slug={(await params).slug} />;
}
