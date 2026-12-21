import 'server-only';
import { z } from 'zod';
import { AGENT_START_HREF, eventAgentHref } from '../client/events';
import { defineTool, UNDO_LAST, type ToolDef } from '../server/registry';

const Hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'a colour as #rrggbb');

/**
 * Options the host picks with one tap, in the chat itself (docs/chat-agent/ANALYSIS-2.md): colours for a
 * section, a few wordings of a line, two layouts, which event. The chat draws them as buttons (with
 * swatches for a palette); a tap sends the choice's reply as the host's next message, and the agent goes
 * on from it. Nothing changes until then.
 */
const offerChoices = defineTool({
  name: 'offer_choices',
  group: 'core',
  label: 'מכין אפשרויות',
  description:
    'Shows the host 2-6 options as buttons in the chat, so they choose with one tap instead of typing or opening a screen: colour combinations (give each its swatches, the #rrggbb colours it would apply), wordings of a text, layouts, designs, which event. Each reply is the exact message the host sends by tapping it; write it as the host would, specific enough for you to act on without asking again (e.g. "רקע ורוד עתיק #F3E1DC לאזור לוח הזמנים"). Use it whenever the host asks for ideas or a decision is a matter of taste; then wait for the pick. Add a last option like "משהו אחר" only when useful. Nothing is changed by this tool.',
  risk: 'R0',
  input: z.strictObject({
    question: z
      .string()
      .min(1)
      .max(120)
      .describe('The card title, in the host\'s language, e.g. "איזה רקע?"'),
    choices: z
      .array(
        z.strictObject({
          label: z.string().min(1).max(40).describe('The button text, short'),
          reply: z.string().min(1).max(300).describe('What the host sends by tapping it'),
          swatches: z.array(Hex).max(6).optional().describe('The colours this option applies'),
        }),
      )
      .min(2)
      .max(6),
  }),
  run: async (_ctx, { question, choices }) => ({
    ok: true,
    data: {
      shown: choices.length,
      note: 'The host sees the buttons. Wait for their pick; do not apply anything yet.',
    },
    card: { title: question, choices },
  }),
});

const undoLastChange = defineTool({
  name: UNDO_LAST,
  group: 'core',
  label: 'מבטל את השינוי',
  description:
    'Undoes the latest change made in this conversation (the same as the undo button on its card): when the host says "בטל", "תחזיר כמו שהיה", "לא, הקודם היה יותר טוב". Run it again to go one more step back. If the draft changed since (newer_change), put back the earlier values yourself with edit_invitation.',
  risk: 'R1',
  input: z.strictObject({}),
  // never runs: the turn handles it (it needs the thread's actions, which tools don't see)
  run: async () => ({ ok: false, error: 'not_here' }),
});

/** The studio page of an event (the agent beside its invitation), or before there is one. */
export const studioHref = (invitationId: string | null) =>
  invitationId ? eventAgentHref(invitationId) : AGENT_START_HREF;

const openStudio = defineTool({
  name: 'open_studio',
  group: 'core',
  label: 'פותח את הסטודיו',
  description:
    "From the bubble (the small chat window): moves this conversation to the studio page, where the host sees the invitation beside the chat and every change as it happens, and their request goes on there (you get it again there, from the conversation). Call it as soon as the host asks to make or change anything, with the event (in view or named) if there is one; then say in a few words that you're opening the studio, and do nothing more in this turn. In the studio before there is an event, call it to move to an existing event's studio when the host means one.",
  risk: 'R0',
  input: z.strictObject({
    invitationId: z
      .uuid()
      .optional()
      .describe('The event it is about (in view, or from list_events); default: the event in view'),
  }),
  run: async (ctx, { invitationId }) => {
    const id = invitationId ?? ctx.invitationId ?? null;
    // another account's event is "not found", like one that doesn't exist
    const own = id ? await ctx.deps.db.get(id, ctx.userId).catch(() => null) : null;
    if (id && !own) return { ok: false, error: 'not_found', message: 'No such event in this account.' };
    if (own?.status === 'archived')
      return {
        ok: false,
        error: 'archived',
        message:
          'This event is in the archive: nothing in it can change. The host can bring it back from the events list first.',
      };
    const href = studioHref(own ? id : null);
    return { ok: true, data: { opening: href }, open: { href, carryOn: true } };
  },
});

export const chatTools: ToolDef[] = [offerChoices, undoLastChange, openStudio];
