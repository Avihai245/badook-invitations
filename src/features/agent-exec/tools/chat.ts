import 'server-only';
import { z } from 'zod';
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

export const chatTools: ToolDef[] = [offerChoices, undoLastChange];
