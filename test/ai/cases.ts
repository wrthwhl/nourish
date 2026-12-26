// The shape of a case for Claude. The cases themselves come from a real kitchen and are not in the repository:
// they are in private/ai-cases.ts, and run on backups in data/.
import { existsSync } from 'node:fs';
import type { Answer, Checked } from '../../server/ask.ts';
import type { App } from '../../server/ask-context.ts';

export type Case = {
  id: string; title: string; backup: string;
  /** The moment it happens. */
  now: string;
  /** null for a change the app noticed by itself. */
  meal: string | null;
  /** Brings the plan into the state from before the change. */
  setup?: (app: App) => void;
  question: string;
  good: string;
  /** What is wrong with an answer Nourish accepted. */
  wrong: (answer: Answer, result: Checked, app: App) => string[];
};

const file = new URL('../../private/ai-cases.ts', import.meta.url);
if (!existsSync(file)) throw new Error('private/ai-cases.ts is missing: it has to export CASES and MORE_RULES');
/** MORE_RULES: preferences that are not in the planning rules yet. */
export const { CASES, MORE_RULES }: { CASES: Case[]; MORE_RULES: string[] } = await import(file.href);
