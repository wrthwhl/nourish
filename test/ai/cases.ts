// The shape of a case for Claude. The cases themselves come from a real kitchen and are not in the repository:
// they are in private/ai-cases.ts, and run on backups in data/.
import { existsSync } from 'node:fs';
import type { Answer, Checked } from '../../server/ask.ts';
import type { App } from '../../server/ask-context.ts';
import type { MealView } from '../../server/plan.ts';

export type Case = {
  id: string; title: string; backup: string;
  /** The moment it happens. */
  now: string;
  /** null for problems the app notices by itself after `setup`. Then it also writes the question. */
  meal: string | null;
  /** Brings the plan into the state from before the change. */
  setup?: (app: App) => void;
  question?: string;
  good: string;
  /** What is wrong with an answer Nourish accepted. */
  wrong: (answer: Answer, result: Checked, app: App) => string[];
};

/** What came of a conversation. Suggestions are accepted at the end, so that they can be judged like changes. */
export type Talked = {
  answers: string[]; text: string;
  /** Saved at once, and only suggested. */
  saved: string[]; suggested: string[];
  meals: { before: MealView | null; after: MealView | null }[];
  /** All meals of the day the case is about, changed or not. */
  day: { before: MealView[]; after: MealView[] };
  /** What is left at home, by food: before and after, only where it differs. A level such as "low" instead of a number. */
  stock: Record<string, { before: number | string | null; after: number | string | null }>;
  /** New and removed on the shopping list, by food or name. */
  list: { added: string[]; removed: string[] };
};
export type Spoken = Pick<Case, 'id' | 'title' | 'backup' | 'now' | 'setup' | 'good'> & { path: string; step?: string; /** One message after the other. */ say: string[]; wrong: (t: Talked, app: App) => string[] };

const file = new URL('../../private/ai-cases.ts', import.meta.url);
if (!existsSync(file)) throw new Error('private/ai-cases.ts is missing: it has to export CASES, SPOKEN and MORE_RULES');
/** MORE_RULES: preferences that are not in the planning rules yet. */
export const { CASES, SPOKEN, MORE_RULES }: { CASES: Case[]; SPOKEN: Spoken[]; MORE_RULES: string[] } = await import(file.href);
