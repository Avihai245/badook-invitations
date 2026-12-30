'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

const GuestNotice = dynamic(() => import('./GuestNotice.client').then((m) => m.GuestNotice), { ssr: false });

/**
 * Session recordings on the pages guests open (the invitation, the way, the table guide, the gallery, the
 * album, the entrance station): asks once, in the page's language, and records only after a yes
 * (GuestNotice.client.tsx). All this page loads for it at first is this; the rest comes once the page is
 * complete, idle and — on an invitation with a cover — opened, so nothing covers the opening.
 */
export function GuestRecording({ projectId }: { projectId: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (window.top !== window) return;
    let timer = 0;
    const opened = () => !document.body.classList.contains('locked');
    const go = () => {
      if (!opened()) return;
      watch.disconnect();
      timer = window.setTimeout(() => setReady(true), 1500);
    };
    const watch = new MutationObserver(go);
    const begin = () => {
      watch.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      go();
    };
    if (document.readyState === 'complete') begin();
    else window.addEventListener('load', begin, { once: true });
    return () => {
      window.clearTimeout(timer);
      watch.disconnect();
      window.removeEventListener('load', begin);
    };
  }, []);
  return ready ? <GuestNotice projectId={projectId} /> : null;
}
