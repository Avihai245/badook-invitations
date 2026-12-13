import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SiteRoot } from '@/features/site/SiteRoot';
import { getUi, getUiLocale } from '@/lib/i18n/server';

/** In the visitor's UI language: a page with no title of its own shows the default one. */
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getUi();
  return {
    title: { default: `${t.brand} — ${t.home.title}`, template: `%s · ${t.brand}` },
    robots: { index: false, follow: false },
  };
}

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

/** Root layout for the host app and the public pages that follow the `ui_lang` cookie. */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  return <SiteRoot locale={await getUiLocale()}>{children}</SiteRoot>;
}
