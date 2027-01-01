import type { Metadata } from 'next';
import { GuideArticlePage, guideMetadata } from '@/features/guide/GuidesSite';

// Static, each made on its first visit and then kept: made in the build, the guides in both languages
// add about 50 MB to its output, past the 220 MB Amplify accepts (scripts/trim-amplify-bundle.mjs).
export const revalidate = 3600;
export const generateStaticParams = () => [];

type Params = Promise<{ slug: string }>;

export const generateMetadata = async ({ params }: { params: Params }): Promise<Metadata> =>
  guideMetadata('en', (await params).slug);

/** /en/guides/<slug>: one guide. */
export default async function Page({ params }: { params: Params }) {
  return <GuideArticlePage locale="en" slug={(await params).slug} />;
}
