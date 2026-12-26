// Turns speech into text with a model at Cloudflare. The sound is passed on and never saved.
import { Buffer } from 'node:buffer';
import { withoutSupplements, type App } from './ask-context.ts';
import { StoreError } from './tables.ts';

/** Cloudflare's models, as the binding offers them. */
export type Ear = { run(model: string, input: object): Promise<unknown> };
const MODEL = '@cf/openai/whisper-large-v3-turbo';
/** Half a minute is far below this in every format phones record. */
export const MAX_SOUND = 1_000_000;
/** The model reads about 220 tokens of the hint, German words need many. */
const HINT_LETTERS = 500;

/** Names of the food at home, without brands and never a supplement. */
export function foodNames({ plan }: App): string[] {
  const clean = withoutSupplements(plan.supplements().supplements.map((s) => s.name));
  return [...new Set(plan.kitchen().foods.map((f) => clean(f.name.replace(/\s*\(.*?\)/g, '')).trim()).filter(Boolean))];
}

/** The names in one line, so that German names in an English sentence are understood. */
export function hintFor(app: App): string {
  let hint = '';
  for (const n of foodNames(app)) if (hint.length + n.length + 2 <= HINT_LETTERS) hint += `${hint && ', '}${n}`;
  return hint;
}

export async function transcribe(ear: Ear, sound: ArrayBuffer, hint: string): Promise<string> {
  if (!sound.byteLength) throw new StoreError(400, 'There is no sound');
  if (sound.byteLength > MAX_SOUND) throw new StoreError(400, 'This recording is too long');
  try {
    const r = await ear.run(MODEL, { audio: Buffer.from(sound).toString('base64'), language: 'en', vad_filter: true, ...(hint && { initial_prompt: hint }) });
    return String((r as { text?: string } | null)?.text ?? '').trim();
  } catch (e) {
    const { message } = e as Error;
    console.error('Speech:', message);
    throw new StoreError(503, /\b3036\b|daily free allocation/.test(message) ? "Today's free speech recognition is used up" : 'Speech recognition does not answer. Try again');
  }
}
