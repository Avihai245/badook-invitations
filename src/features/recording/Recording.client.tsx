'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { privacySignal } from '@/features/insights/client/beacon';
import { measureAllowed, useConsent } from '@/features/site/consent';

/**
 * Session recordings on the public site and in the host's app (docs/session-recording.md): from the
 * first moment, but never under Global Privacy Control or Do Not Track, and only after a yes where one is
 * needed first (site/region.ts); taking it back there reloads the page without them.
 */
export function Recording({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const consent = useConsent();
  useEffect(() => {
    const allowed = !privacySignal() && measureAllowed(consent, 'recording');
    if (!allowed && consent?.recording === undefined) return;
    void import('./recorder').then((r) => {
      if (allowed) r.record(projectId);
      else if (r.isRecording()) window.location.reload();
    });
  }, [consent, pathname, projectId]);
  return null;
}
