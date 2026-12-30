'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';

const GuestNotice = dynamic(() => import('./GuestNotice.client').then((m) => m.GuestNotice), { ssr: false });

/**
 * Session recordings on the pages guests open (the invitation, the way, the table guide, the gallery, the
 * album, the entrance station): they start once the page is complete, so they never slow it down. The notice,
 * in the page's language, comes after an invitation's cover is opened, so nothing hides the opening
 * (GuestNotice.client.tsx).
 */
export function GuestRecording({ projectId }: { projectId: string }) {
  const [loaded, setLoaded] = useState(false);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (window.top !== window) return;
    let timer = 0;
    const isOpen = () => !document.body.classList.contains('locked');
    const go = () => {
      if (!isOpen()) return;
      watch.disconnect();
      timer = window.setTimeout(() => setOpened(true), 1500);
    };
    const watch = new MutationObserver(go);
    const begin = () => {
      setLoaded(true);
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
  return loaded ? <GuestNotice projectId={projectId} opened={opened} /> : null;
}
