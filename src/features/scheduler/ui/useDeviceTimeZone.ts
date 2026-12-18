'use client';

import { useSyncExternalStore } from 'react';
import { deviceTimeZone } from '../time';

/** The device's time zone never changes while the page is open: nothing to subscribe to. */
const noSubscribe = () => () => {};

/**
 * The browser's own time zone — null on the server and while the page hydrates, so that the first
 * render in the browser matches the server's HTML; the device's zone right after. Times are drawn on
 * the event's clock on both sides (a time zone passed from the server); this only says whether that
 * clock is the device's own, so that a host abroad is told which clock the times are on.
 */
export function useDeviceTimeZone(): string | null {
  return useSyncExternalStore(noSubscribe, deviceTimeZone, () => null);
}
