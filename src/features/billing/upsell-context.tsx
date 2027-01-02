'use client';

import { createContext, useContext, type ReactNode } from 'react';

/** Pro's monthly price as configured (shekels incl. VAT); null: not known here, so none is shown. */
const ProPrice = createContext<number | null>(null);

/** Mounted once for every /app page: the price the locked tools' screens name beside the upgrade. */
export function UpsellPrice({ price, children }: { price: number; children: ReactNode }) {
  return <ProPrice.Provider value={price}>{children}</ProPrice.Provider>;
}

/** The free plan has the guests' replies too (INVITES_FREE_RSVP): what the screens say of the plans follows it. */
const FreeRsvpContext = createContext(false);

/** Mounted once for every /app page. */
export function FreeRsvp({ on, children }: { on: boolean; children: ReactNode }) {
  return <FreeRsvpContext.Provider value={on}>{children}</FreeRsvpContext.Provider>;
}

export const useFreeRsvp = () => useContext(FreeRsvpContext);

export const useProPrice = () => useContext(ProPrice);

/** The host's own event, for a locked tool's demo to be about: its names, and its date (YYYY-MM-DD). */
export interface UpsellEvent {
  name: string;
  date: string | null;
}

/** Set by an event's workspace, for every locked screen in it. */
export const UpsellEventContext = createContext<UpsellEvent | null>(null);
export const useUpsellEvent = () => useContext(UpsellEventContext);
