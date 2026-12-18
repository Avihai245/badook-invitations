'use client';

import { type ComponentType, useEffect, useState } from 'react';

/**
 * The floating "scroll down" arrow of an invitation shown inside another page's phone frame
 * (./FrameCueArrow.client.tsx). Its code is fetched only there (<html data-framed>, set by FRAMED_BOOT in
 * ./framed.ts before the first paint): a guest opening the invitation itself never downloads it.
 */
export function FrameScrollCue() {
  const [Arrow, setArrow] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (!('framed' in document.documentElement.dataset)) return;
    let live = true;
    void import('./FrameCueArrow.client').then((m) => {
      if (live) setArrow(() => m.FrameCueArrow);
    });
    return () => {
      live = false;
    };
  }, []);
  return Arrow ? <Arrow /> : null;
}
