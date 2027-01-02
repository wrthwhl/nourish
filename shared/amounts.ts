// Scaling and showing amounts. Formatting rules come from the "Kitchen recipes" page.
import type { Unit } from './schema.ts';

export const TSP_ML = 5;

export const scale = (amount: number, base: number, servings: number) => (amount * servings) / base;
/** The amount to store when someone types an amount while looking at `servings`. */
export const unscale = (shown: number, base: number, servings: number) => +((shown * base) / servings).toFixed(4);

const trim = (x: number, digits = 1) => String(+x.toFixed(digits));

function fraction(x: number, step: number): string {
  const r = Math.round(x / step) * step;
  const whole = Math.floor(r + 1e-9);
  const quarters = Math.round((r - whole) * 4);
  return (whole > 0 || quarters === 0 ? String(whole) : '') + ['', '¼', '½', '¾'][quarters];
}

/**
 * A note of a food that only counts it, such as "2 slices", for `by` times the amount it was written for: "about 1 slice". Anything else stays as it is.
 * Without this it would name the slices of the recipe next to another amount.
 */
export function noteFor(note: string, by: number): string {
  const [, n, word] = note.match(/^(\d+(?:\.\d+)?) (slice|piece|pack)s?$/i) ?? [];
  if (!n || Math.abs(by - 1) < 0.005) return note;
  const q = +n * by;
  const near = Math.round(q * 2) / 2;
  if (!near) return q > 0 ? `less than half a ${word}` : '';
  return `${Math.abs(q - near) < 0.02 ? '' : 'about '}${fraction(near, 0.25)} ${word}${near > 1 ? 's' : ''}`;
}

const weight = (q: number, small: string, big: string) =>
  q >= 1000 ? `${trim(q / 1000, 3)} ${big}` : `${q < 10 ? trim(q) : Math.round(q)} ${small}`;

export function formatAmount(q: number, unit: Unit): string {
  switch (unit) {
    case 'g':
      return weight(q, 'g', 'kg');
    case 'ml':
      return weight(q, 'ml', 'l');
    case 'pc':
      return q > 0 && q < 0.25 ? `${trim(q, 2)} pc` : `${fraction(q, 0.25)} pc`;
    case 'pinch':
      return q <= 1 ? 'a pinch' : `${Math.round(q)} pinches`;
    case 'tsp':
    case 'tbsp': {
      let tsp = unit === 'tbsp' ? q * 3 : q;
      if (tsp > 0 && tsp < 0.2) return 'a pinch';
      const tbsp = tsp / 3;
      const neat = Math.abs(tbsp * 4 - Math.round(tbsp * 4)) < 0.05;
      return tsp >= 3 && (unit === 'tbsp' || neat) ? `${fraction(tbsp, 0.25)} tbsp` : `${fraction(tsp, 0.25)} tsp`;
    }
  }
}

/** "1 portion", "2½ portions". */
export function formatPortions(n: number): string {
  const quarters = Math.abs(n * 4 - Math.round(n * 4)) < 0.05;
  return `${quarters ? fraction(n, 0.25) : trim(n, 2)} ${n > 0 && n <= 1.005 ? 'portion' : 'portions'}`;
}
/** Of cooked dishes "pc" means portions. */
export const formatFood = (q: number, unit: Unit, component: boolean) => (component && unit === 'pc' ? formatPortions(q) : formatAmount(q, unit));

/** Grams for an amount, or null when the ingredient's weight per piece or teaspoon is unknown. */
export function toGrams(q: number, unit: Unit, per: { g_per_pc: number | null; g_per_tsp: number | null }): number | null {
  if (unit === 'g') return q;
  if (unit === 'pc') return per.g_per_pc === null ? null : q * per.g_per_pc;
  if (per.g_per_tsp === null) return null;
  const tsp = { tsp: q, tbsp: q * 3, ml: q / TSP_ML, pinch: q / 16 }[unit];
  return tsp * per.g_per_tsp;
}

export type TextPart = string | { key: string; amountOnly: boolean };

/** Splits step text into plain text and {item} references. */
export function splitText(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(/\{(\w+)(#?)\}/g)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    parts.push({ key: m[1]!, amountOnly: m[2] === '#' });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}

const UNIT = /^\s*(g|kg|ml|l|pc|pcs|tsp|tbsp|gram|grams|pinch|pieces?)\b/i;
/** Places in step text where the reader would see a unit or a name twice, such as "100 g g" or "175 g Magerquark quark". */
export function doubled(text: string, names: Record<string, string>): string[] {
  const parts = splitText(text);
  return parts.flatMap((p, i) => {
    const after = parts[i + 1];
    if (typeof p === 'string' || typeof after !== 'string') return [];
    const ref = `{${p.key}${p.amountOnly ? '#' : ''}}`;
    if (UNIT.test(after)) return [`"${ref}${after.match(UNIT)![0]}" already contains the unit`];
    const name = (names[p.key] ?? '').toLowerCase();
    // The next two words, up to the end of the phrase. "{mushrooms} and brown" says something new.
    const next = after.match(/^[^.,;:()]*/)![0].split(/\b(?:and|or)\b/)[0]!.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 2);
    const word = !p.amountOnly && next.find((w) => (w.length > 3 ? name.includes(w) : w.length === 3 && name.split(/[^\p{L}]+/u).includes(w)));
    return word ? [`"${ref} ${next.slice(0, next.indexOf(word) + 1).join(' ')}" already contains the name "${names[p.key]}"; use {${p.key}#}`] : [];
  });
}

/** Keys of the foods a step mentions. */
export const stepKeys = (text: string): string[] => [...new Set(splitText(text).flatMap((p) => (typeof p === 'string' ? [] : [p.key])))];

/** Foods ticked off while cooking: the steps in which each was used, -1 for all of it at once. Without a step all of it is. */
export const tickOff = (used: Record<string, number[]>, key: string, step = -1): Record<string, number[]> => {
  const before = used[key] ?? [];
  return { ...used, [key]: step === -1 || before.includes(-1) ? [-1] : [...new Set([...before, step])] };
};

/**
 * Nothing to do in this step: it is about foods of the recipe, and this meal leaves out every one of them.
 * `needed`: foods cooked for later in the same step, which keep it even when none of it is for this meal.
 */
export const nothingLeft = (text: string, items: { key: string; amount: number }[], needed: string[] = []): boolean => {
  const keys = stepKeys(text);
  return keys.length > 0 && keys.every((k) => !needed.includes(k) && items.find((i) => i.key === k)?.amount === 0);
};
