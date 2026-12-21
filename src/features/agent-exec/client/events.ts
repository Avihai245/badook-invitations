/**
 * Window event that opens the agent chat from any screen (`openAgent()` sends it); with
 * `detail: { text }` the text is sent as the host's message, as if typed in the chat. The chat cancels
 * the event (preventDefault) to say it took it. Its own module, so a button elsewhere doesn't bring the
 * chat's code into its page.
 */
export const OPEN_AGENT = 'badook:open-agent';

/** A tap the chat wasn't listening for yet (still loading): `{ at, text }`, picked up as it starts. */
export const OPEN_PENDING = 'badook:agent-exec:open';

/** Opens the chat (the bubble, or the studio's chat on its page); with `text`, sends it as theirs. */
export function openAgent(text?: string) {
  const taken = !window.dispatchEvent(
    new CustomEvent(OPEN_AGENT, { detail: text ? { text } : null, cancelable: true }),
  );
  if (taken) return;
  try {
    sessionStorage.setItem(OPEN_PENDING, JSON.stringify({ at: Date.now(), text: text ?? '' }));
  } catch {
    // storage off: the bubble is still there to tap
  }
}

/** The agent's studio on an event: the chat beside the invitation (docs/chat-agent/ANALYSIS-3.md). */
export const eventAgentHref = (id: string) => `/app/invitations/${id}/agent`;

/** And before there is an event: the studio creates one in the chat, then moves to its studio. */
export const AGENT_START_HREF = '/app/agent';

/** The studio's paths: the bubble isn't there (the page is the chat). */
export const isStudioPath = (path: string) => /^\/app\/(?:agent|invitations\/[^/]+\/agent)\/?$/.test(path);

/** Window event the studio's chat sends when the agent changed something: `detail: { what: string[] }`. */
export const AGENT_CHANGED = 'badook:agent-changed';

/** A move to another page that goes on there (open_studio, or a turn that continues): `{ at, href, threadId, mode }`, read once by that page. */
export const HANDOFF = 'badook:agent-exec:handoff';
