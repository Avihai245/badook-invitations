import 'server-only';
import type { ToolDef } from '../server/registry';
import { chatTools } from './chat';
import { designTools } from './design';
import { galleryTools } from './gallery';
import { guestTools } from './guests';
import { invitationTools } from './invitation';
import { messageTools } from './messages';
import { planningTools } from './planning';
import { seatingTools } from './seating';

/**
 * Every tool the agent has (docs/chat-agent/PLAN.md, the tool catalogue), in a fixed order: the list
 * is part of the cached prefix of every model request, so it never changes between requests.
 */
export const allTools: readonly ToolDef[] = (() => {
  const tools = [
    ...invitationTools,
    ...designTools,
    ...guestTools,
    ...messageTools,
    ...seatingTools,
    ...planningTools,
    ...galleryTools,
    ...chatTools,
  ];
  const names = new Set<string>();
  for (const t of tools) {
    if (names.has(t.name)) throw new Error(`agent: two tools named ${t.name}`);
    names.add(t.name);
  }
  return tools;
})();
