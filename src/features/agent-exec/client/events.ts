/**
 * Window event that opens the agent chat from any screen (`openAgent()` sends it); with
 * `detail: { text }` the text is sent as the host's message, as if typed in the chat. The chat cancels
 * the event (preventDefault) to say it took it. Its own module, so a button elsewhere doesn't bring the
 * chat's code into its page.
 */
export const OPEN_AGENT = 'badook:open-agent';

/** A tap the chat wasn't listening for yet (still loading): `{ at, text }`, picked up as it starts. */
export const OPEN_PENDING = 'badook:agent-exec:open';

/** Opens the chat over the screen the host is on (it stays there); with `text`, sends it as theirs. */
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

/** A link to an event's agent (the former smart agent's page): the event's home, with the chat open. */
export const eventAgentHref = (id: string) => `/app/invitations/${id}?chat=open`;

/** And before there is an event (it creates one in the chat): the host's events, with the chat open. */
export const AGENT_START_HREF = '/app/invitations?chat=open';
