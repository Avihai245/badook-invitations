import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { SiteRoot } from '@/features/site/SiteRoot';

export const metadata: Metadata = {
  title: { default: 'Badook: הזמנות דיגיטליות', template: '%s · Badook' },
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1 };

/** The public guides in Hebrew: static, so the language is fixed here. Signed-in hosts read them too. */
export default function GuidesHeLayout({ children }: { children: ReactNode }) {
  return <SiteRoot locale="he">{children}</SiteRoot>;
}
