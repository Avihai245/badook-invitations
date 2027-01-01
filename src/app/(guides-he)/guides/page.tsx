import { GuidesIndexPage, guidesMetadata } from '@/features/guide/GuidesSite';

// Static: one copy per language, on the server and the CDN.
export const revalidate = 3600;

export const metadata = guidesMetadata('he');

/** /guides: the search, every guide by topic and the common questions. */
export default function Page() {
  return <GuidesIndexPage locale="he" />;
}
