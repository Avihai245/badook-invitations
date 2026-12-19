/**
 * Window event that opens the agent chat from any screen (`window.dispatchEvent(new Event(OPEN_AGENT))`);
 * with `detail: { text }` (a CustomEvent) the text is sent as the host's message, as if typed in the
 * chat. Its own module, so a button elsewhere doesn't bring the chat's code into its page.
 */
export const OPEN_AGENT = 'badook:open-agent';

/** Where "the smart agent" of an event opens: the editor's live preview with the chat open. */
export const eventAgentHref = (id: string) => `/app/invitations/${id}/edit?chat=open`;

/** And before there is an event (it creates one in the chat): the host's events, with the chat open. */
export const AGENT_START_HREF = '/app/invitations?chat=open';
