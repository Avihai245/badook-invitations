'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { privacySignal } from '@/features/insights/client/beacon';
import { useConsent } from '@/features/site/consent';

/**
 * Session recordings on the public site and in the host's app (docs/session-recording.md): only for a
 * visitor who allowed them in the cookie notice, and never under Global Privacy Control or Do Not Track.
 * Nothing is fetched before that. Taking the permission back reloads the page without it.
 */
export function Recording({ projectId }: { projectId: string }) {
  const pathname = usePathname();
  const allowed = useConsent()?.recording;
  useEffect(() => {
    if (allowed === undefined) return;
    void import('./recorder').then((r) => {
      if (allowed && !privacySignal()) r.record(projectId);
      else if (r.isRecording()) window.location.reload();
    });
  }, [allowed, pathname, projectId]);
  return null;
}
