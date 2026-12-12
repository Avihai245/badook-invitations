import 'server-only';
import { ask, type AiConfig, type Called } from '@/features/planning/server/ai';
import { ARRANGE_PROMPT, ARRANGE_SCHEMA, type ArrangeContext } from './arrange';
import { WORDS_PROMPT, WORDS_SCHEMA, type WordsUnit } from './words';

/**
 * The seating's AI (feature `seating_auto`): reads the host's wishes in words (words.ts), and an
 * instruction to change the plan itself (arrange.ts).
 */
export interface SeatingAi {
  readWords(input: { text: string; units: WordsUnit[]; locale: 'he' | 'en' }): Promise<Called>;
  arrange(input: { text: string; context: ArrangeContext; locale: 'he' | 'en' }): Promise<Called>;
}

const LANGUAGE = { he: 'Hebrew', en: 'English' } as const;

/**
 * A person is waiting for the answer, behind a host that cuts a request after about 30 seconds: all
 * the attempts together get this long, and then the answer is `{ status: 'error', error: 'timeout' }`.
 */
const WAIT = { budgetMs: 25_000 };

/** The seating's AI, or null when this deployment has none (the screen then doesn't offer it). */
export function seatingAi(config: AiConfig | null, fetchImpl: typeof fetch = fetch): SeatingAi | null {
  if (!config) return null;
  return {
    async readWords({ text, units, locale }) {
      const user = JSON.stringify({ language: LANGUAGE[locale], wishes: text, units });
      // a long list of units is a long prompt; the answer itself is short
      return ask(config, WORDS_PROMPT, user, WORDS_SCHEMA, 3_000, fetchImpl, WAIT);
    },
    async arrange({ text, context, locale }) {
      const user = JSON.stringify({ language: LANGUAGE[locale], instruction: text, ...context });
      // seating a whole group names many units, so the answer can be longer than a few rules
      return ask(config, ARRANGE_PROMPT, user, ARRANGE_SCHEMA, 6_000, fetchImpl, WAIT);
    },
  };
}
