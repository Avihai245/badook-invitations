import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { LOCALES } from '@/features/invitations/contracts/types';
import { fontFaceCss, pageFontFaces } from '@/features/invitations/fonts';
import { FrameScrollCue } from '@/features/invitations/renderer/FrameScrollCue.client';
import { FRAMED_BOOT } from '@/features/invitations/renderer/framed';
import { IMAGE_FALLBACK } from '@/features/invitations/renderer/images';
import { getTemplate } from '@/features/invitations/templates/registry';

type Params = Promise<{ template: string }>;

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Preview', robots: { index: false, follow: false } };

export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

/**
 * Root layout of the editor's preview iframe (§9B.3-D): the invitation's own document (so svh, media
 * queries, dir and lang behave like on a phone), with every font pair of the template available —
 * the host can switch pairs (a pair from the font library brings its own faces: PreviewFrame).
 * lang/dir/theme are set by the frame once the editor posts the document.
 *
 * Nothing here is a 404 of its own, and the invitation's stylesheet is the page's (./page.tsx), not
 * this layout's: a page that isn't there — an unknown design, someone else's invitation, the feature
 * switched off — is ./not-found.tsx, the site's own "not found" in the visitor's language, inside this
 * document but without the invitation's styles (a 404 thrown here would skip it for Next's own page).
 */
export default async function PreviewFrameLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Params;
}) {
  const entry = getTemplate((await params).template);
  return (
    <html
      lang="he"
      dir="rtl"
      data-template={entry?.manifest.id}
      data-opened="1"
      suppressHydrationWarning
    >
      <head>
        {/* every pair of the template in every script — the host may add any language while editing */}
        {entry ? (
          <style
            dangerouslySetInnerHTML={{ __html: fontFaceCss(pageFontFaces(entry.manifest, undefined, LOCALES)) }}
          />
        ) : null}
        {/* an optimized image that fails falls back to its original address (renderer/images.ts) */}
        <script dangerouslySetInnerHTML={{ __html: IMAGE_FALLBACK }} />
        {/* inside a frame — the editor's phone or computer, the gallery, the site's sample — no
            scrollbar and a floating arrow instead (data-framed); the editor's "open in a new tab" is a
            page of its own, like the guest's: its scrollbar, no arrow */}
        <script dangerouslySetInnerHTML={{ __html: FRAMED_BOOT }} />
      </head>
      <body suppressHydrationWarning>
        {children}
        <FrameScrollCue />
      </body>
    </html>
  );
}
