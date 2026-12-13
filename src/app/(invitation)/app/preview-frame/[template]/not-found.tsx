import type { Metadata } from 'next';
import SiteNotFound from '@/app/(site)/not-found';
import { uiDir } from '@/lib/i18n/app';
import { UiProvider } from '@/lib/i18n/provider-lazy';
import { getUi } from '@/lib/i18n/server';
import '@/styles/public.css';

/** The tab's title in the visitor's UI language, as the site's 404 has it. */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getUi();
  return {
    title: { absolute: `${t.errorPages.notFound.metaTitle} · ${t.brand}` },
    robots: { index: false, follow: false },
  };
}

/**
 * "Not found" in the preview's own document — an unknown design, an invitation that isn't the
 * visitor's (the editor's "open in a new tab" link opened by someone else), the feature switched off:
 * the site's own page, in the visitor's UI language, as app/global-not-found.tsx shows it, rather than
 * Next's plain English one. The document is the preview's (./layout.tsx: Hebrew and right-to-left
 * until an invitation says otherwise), so the page carries its own language and direction; the
 * invitation's stylesheet belongs to the preview page (./page.tsx) and isn't loaded with this one.
 */
export default async function PreviewFrameNotFound() {
  const { locale } = await getUi();
  return (
    <div lang={locale} dir={uiDir(locale)}>
      <UiProvider locale={locale} scope="site">
        <SiteNotFound />
      </UiProvider>
    </div>
  );
}
