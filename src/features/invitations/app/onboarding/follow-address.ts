'use client';

import { useEffect } from 'react';
import { opensStartWizard } from './address';

/** How long the router has to show the other screen before the page loads its address in full. */
export const FOLLOW_ADDRESS_MS = 1500;

/**
 * "New event" shows the start wizard or the design gallery on one address, by its parameters
 * (address.ts). Back or Forward between the two is the router's to show, and at a busy moment it can
 * stay on the screen it came from under the other one's address, for good: the gallery under
 * `?step=3`, and Back and Forward after it changing only the address (seen in the council's re-check,
 * about one Back in three a second or two after the gallery opened). So when Back or Forward lands on
 * an address of the other screen and this one is still shown a moment later, the page loads that
 * address in full. Nothing is lost: the wizard keeps its answers in this tab (answers.ts) and shows
 * them again, and the gallery reads them from there too.
 */
export function useFollowAddress(
  screen: 'wizard' | 'gallery',
  load: () => void = () => window.location.reload(),
) {
  useEffect(() => {
    const path = window.location.pathname;
    let timer: number | undefined;
    const onPop = () => {
      window.clearTimeout(timer);
      // another page altogether (Back out of "New event"): the router shows it, nothing to follow
      if (window.location.pathname !== path) return;
      const wizardAddress = opensStartWizard(Object.fromEntries(new URLSearchParams(window.location.search)));
      if (wizardAddress === (screen === 'wizard')) return;
      timer = window.setTimeout(load, FOLLOW_ADDRESS_MS);
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the page load is the same each render
  }, [screen]);
}
