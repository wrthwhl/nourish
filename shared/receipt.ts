// Takes a pasted receipt apart on the phone: only the names of products leave it. Shop, card, customer number, dates and prices stay there.
import { toGrams } from './amounts.ts';
import type { Ingredient } from './schema.ts';

/** `weighed_g`: what the scale said, for all of it. `each`: the size of one pack, if the name says it. */
export type Product = { text: string; count: number; weighed_g: number | null; each: { amount: number; unit: 'g' | 'ml' | 'pc' } | null };
/** What a product was recognised as. `item`: a line of the shopping list that is no food. `known`: confirmed before. */
export type Match = { text: string; ingredient_id: string | null; item: string | null; no_food: boolean; sure: boolean; known: boolean };
export type ReceiptView = { lines: Match[]; /** Why Claude did not look at some of them. */ problem: string | null };

export const MAX_LINES = 150;
export const MAX_NAME = 80;

const PRICE = /^-?\d{1,4}[.,]\d\d-?$/;
const NUMBER = /^-?\d+(?:[.,]\d+)?-?$/;
const num = (s: string) => Number(s.replace(',', '.'));
/** A line of numbers, units and tax letters only, such as "2 x 1.60" or "0.842 kg". */
const noName = (l: string) => !/\p{L}{2,}/u.test(l.replace(/(?<!\p{L})(kg|chf|eur|stk|fr|pro|je|per|à)(?!\p{L})/giu, ''));
const TOTAL = /^(sub|zwischen|end)?\s*-?(total|summe|gesamt\w*|zu (be)?zahlen|montant|totale)(?!\p{L})/iu;

/** What is never the name of a product. In doubt a line is left out: it can be added by hand, but not taken back once it was sent. */
const PRIVATE = [
  /(?<!\p{L})(cumulus\S*|supercard\S*|superpunkte|kundenkarte|karten?-?(nr|nummer)\S*|kunden?-?(nr|nummer)\S*|kunde|kundin|customer|member\w*|loyalty|konto\S*|iban|mastercard|visa|twint|maestro|postcard|postfinance|amex|debit\S*|kredit\S*|credit|contactless|kontaktlos|trx\S*|terminal\S*|autor\S*|aid|pan)(?!\p{L})/iu,
  /(?<!\p{L})(mwst\S*|ust\S*|uid|che-\S*|tva|iva|vat|tel\S*|telefon|fax|www\S*|https?\S*|quittung\S*|beleg\S*|bon-?(nr|nummer)\S*|receipt|kassen?\S*|filiale\S*|genossenschaft|öffnungszeiten|datum|uhr|danke|dank|merci|grazie|thank|bedient\S*|servi)(?!\p{L})/iu,
  /@|[x*•#]{4,}/iu,
  // Dates and times
  /(?<!\d)\d{1,2}[./]\d{1,2}[./]\d{2,4}(?!\d)|(?<!\d)\d{4}-\d\d-\d\d(?!\d)|(?<!\d)\d{1,2}:\d\d(?!\d)/,
  // Numbers of cards, customers and phones, also in groups
  /(?:\d[ .\-/]?){9,}/,
  // Addresses
  /\p{L}{2,}(strasse|straße|gasse|platz|weg|allee|ring)\s+\d+|(?<!\p{L})(str\.|rue|via|avenue|chemin|street|road)\s/iu,
  /^(ch-?|d-?)?\d{4,5}\s+\p{Lu}\p{L}+(\s+\d{1,2})?$/u,
];
export const isPrivate = (line: string): boolean => PRIVATE.some((p) => p.test(line));
/** Money back, deposits and bags are no food, and nothing to ask about. */
const NO_PRODUCT = /(?<!\p{L})(rabatt\S*|coupon\S*|gutschein\S*|bon|aktion|ersparnis|gespart|reduktion|rundung\S*|rückgeld|depot|pfand)(?!\p{L})/iu;

/** The size in a name: "500g", "1,5 l", "4x125 g", "10 Stk". */
function sizeOf(name: string): Product['each'] {
  const m = name.match(/(?<![\d.,])(?:(\d+)\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|gr?|l|dl|cl|ml|stk|stück|stueck|pcs?|pièces?|pezzi|er)(?!\p{L})/iu);
  if (!m) return null;
  const unit = m[3]!.toLowerCase();
  const [times, to] = ({ kg: [1000, 'g'], g: [1, 'g'], gr: [1, 'g'], l: [1000, 'ml'], dl: [100, 'ml'], cl: [10, 'ml'], ml: [1, 'ml'] } as Record<string, [number, 'g' | 'ml']>)[unit] ?? [1, 'pc' as const];
  const amount = +((m[1] ? +m[1] : 1) * num(m[2]!) * times).toFixed(3);
  return amount > 0 ? { amount, unit: to } : null;
}

/** One product from its line and the lines of numbers under it. null: there is no price, so it is none. */
function priced(line: string, under: string[]): Product | null {
  const words = line.split(/\s+/);
  // The letter for the tax, and signs for offers
  const cut = (w: string[]) => { while (w.length > 1 && /^([A-Z0-9]|[*+%-]|chf|eur|fr\.?)$/i.test(w.at(-1)!) && w.slice(0, -1).some((x) => PRICE.test(x))) w.pop(); return w; };
  cut(words);
  const numbers: string[] = [];
  while (words.length > 1 && NUMBER.test(words.at(-1)!)) numbers.unshift(words.pop()!);
  const own = numbers.some((n) => PRICE.test(n));
  const below = under.join(' ');
  if (!own) {
    // A number without a price belongs to the name.
    words.push(...numbers.splice(0));
    numbers.push(...below.split(/\s+/).filter((w) => NUMBER.test(w)));
  }
  const prices = numbers.filter((n) => PRICE.test(n));
  if (!prices.length || /^-|-$/.test(prices.at(-1)!)) return null;
  let count = 1;
  let weighed_g: number | null = null;
  const first = numbers.length > 1 ? numbers[0]! : '';
  if (/^\d{1,2}$/.test(first) && num(first) > 0) count = num(first);
  else if (/^\d{1,2}[.,]\d{3}$/.test(first)) weighed_g = Math.round(num(first) * 1000);
  else if (own && first && !PRICE.test(first)) words.push(first);
  const kg = below.match(/(\d+[.,]\d+)\s*kg(?!\p{L})/iu);
  const times = below.match(/(?<![\d.,])(\d{1,2})\s*(?:stk\s*)?[x×*]\s*\d/iu);
  if (kg) weighed_g = Math.round(num(kg[1]!) * 1000);
  else if (times) count = num(times[1]!);
  return named(words.join(' '), count, weighed_g);
}

function named(raw: string, count: number, weighed_g: number | null): Product | null {
  // Article numbers in front or behind
  const text = raw.replace(/(?<!\d)\d{6,}(?!\d)/g, ' ').replace(/\s+/g, ' ').replace(/^[\s*+\-–•.]+|[\s*+\-–•:,]+$/g, '').slice(0, MAX_NAME).trim();
  if (!/\p{L}{3,}/u.test(text) || isPrivate(text) || NO_PRODUCT.test(text)) return null;
  return { text, count, weighed_g, each: sizeOf(text) };
}

/** The products of a receipt, or of a list typed by hand when it has no prices at all. */
export function productsOf(receipt: string): Product[] {
  const lines = receipt.split(/\r?\n/).map((l) => l.replace(/[\t\u00a0]+/g, ' ').trim()).filter(Boolean);
  const groups: { line: string; under: string[] }[] = [];
  for (const line of lines) {
    if (!noName(line)) groups.push({ line, under: [] });
    else groups.at(-1)?.under.push(line);
  }
  const hasPrice = (g: { line: string; under: string[] }) => [g.line, ...g.under].some((l) => l.split(/\s+/).some((w) => PRICE.test(w)));
  const found: Product[] = [];
  if (groups.some(hasPrice)) {
    for (const g of groups) {
      // What comes after the total is about paying.
      if (TOTAL.test(g.line)) {
        if (found.length && hasPrice(g)) break;
        continue;
      }
      const p = priced(g.line, g.under);
      if (p) found.push(p);
    }
  } else {
    for (const { line } of groups) {
      if (isPrivate(line) || TOTAL.test(line)) continue;
      const m = line.match(/^(\d{1,2})\s*[x×*]?\s+(?!(?:kg|gr?|l|dl|cl|ml|stk)(?!\p{L}))(.*)$/iu);
      const p = named(m ? m[2]! : line, m ? Number(m[1]) : 1, null);
      if (p) found.push(p);
    }
  }
  // The same thing twice is one line.
  const sum = new Map<string, Product>();
  for (const p of found) {
    const old = sum.get(p.text);
    sum.set(p.text, old ? { ...old, count: old.count + p.count, weighed_g: p.weighed_g === null && old.weighed_g === null ? null : (old.weighed_g ?? 0) + (p.weighed_g ?? 0) } : p);
  }
  return [...sum.values()].slice(0, MAX_LINES);
}

/** How a name is remembered: capitals and spaces do not matter. */
export const nameKey = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/** What was bought of it: from the scale, from the name, or from the usual pack. null: the receipt does not say, so it is asked. */
export function boughtOf(p: Pick<Product, 'count' | 'weighed_g' | 'each'>, food: Pick<Ingredient, 'pack_g' | 'g_per_pc' | 'g_per_tsp'>): { amount: number; unit: 'g' | 'pc' } | null {
  if (p.weighed_g) return { amount: p.weighed_g, unit: 'g' };
  if (p.each?.unit === 'pc') return { amount: p.count * p.each.amount, unit: 'pc' };
  const one = p.each?.unit === 'g' ? p.each.amount : (p.each && toGrams(p.each.amount, 'ml', food)) || food.pack_g;
  return one ? { amount: Math.round(p.count * one), unit: 'g' } : null;
}
