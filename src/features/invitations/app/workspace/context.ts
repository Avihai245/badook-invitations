'use client';

import { createContext, useContext } from 'react';
import type { WorkspaceCaps } from './stages';

/**
 * Set by an invitation's workspace layout (its header and tabs): the pages inside it don't draw their
 * own invitation header (InvitationNav).
 */
export const InWorkspace = createContext(false);

export const useInWorkspace = () => useContext(InWorkspace);

/**
 * Opens the event's tools (invitations/lib/tools) from any of its screens: the sidebar's "add or
 * remove tools", the event home's "need something else?". A no-op outside an event's workspace.
 */
export const OpenTools = createContext<() => void>(() => undefined);

export const useOpenTools = () => useContext(OpenTools);

/**
 * The event a screen is inside, and what it offers (stages.ts): a screen links to the event's other
 * tools only when they are in use (the guest list to the seating, the replies to the seating).
 * Null outside an event's workspace.
 */
export const EventInfo = createContext<{
  id: string;
  caps: WorkspaceCaps;
  /** the smart agent is offered here (feature agent): its entries show only then */
  agent?: boolean;
  /** …and not in the host's plan: the entries lead to the upgrade pitch */
  agentLocked?: boolean;
} | null>(null);

export const useEventInfo = () => useContext(EventInfo);

/** The seating is one of the event's tools, and the package has it. */
export const seatingInUse = (caps: WorkspaceCaps | undefined) =>
  !!caps && caps.seating === 'on' && caps.tools.includes('seating');
