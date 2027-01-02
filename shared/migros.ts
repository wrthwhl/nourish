// What has to change on the Migros list so that it fits the next shopping trip. Only worked out here: Claude reads and writes that list, Marco says OK.
import { toBuy } from './shopping.ts';
import type { ShoppingItem } from './schema.ts';
import type { Amount, Kitchen, Line } from './stock.ts';

/** A product on the Migros list, as its connector returns it. */
export type OnList = { migros_id: string; quantity: number };
type What = { ingredient_id: string; name: string };
/** `quantity`: what the product is set to there, with what Marco put there. 0: off the list. `ours`: how much of it is for Nourish, to be recorded. */
export type MigrosChange = What & { migros_id: string; was: number; quantity: number; ours: number; why: string };
export type MigrosView = {
  trip: { id: string; date: string; title: string } | null;
  add: MigrosChange[]; change: MigrosChange[]; take_off: MigrosChange[];
  /** Sent, but not all of it is there any more: maybe bought, maybe taken off. `missing` of `sent` packs. */
  gone: (What & { sent: number; sent_at: string; missing: number; still_needed: number })[];
  /** Needed, but without a product at Migros. */
  no_product: { ingredient_id: string | null; shopping_id: string | null; name: string; amount: Amount | null }[];
  /** Needed, but how many packs depends on the product or on meals without an answer. */
  packs_unknown: (What & { migros_id: string; amount: Amount; was: number; ours: number; why: string })[];
};

/** Packs for Nourish that were recorded, by ingredient. */
const sentOf = (rows: ShoppingItem[], id: string) => rows.filter((r) => r.ingredient_id === id && r.packs).reduce((s, r) => ({ packs: s.packs + r.packs!, at: s.at > r.sent_at! ? s.at : r.sent_at! }), { packs: 0, at: '' });

const packsFor = (l: Line): number | null => {
  if (l.packs) return l.packs;
  // Oil and the like: one pack.
  if (!l.buy) return 1;
  const whole = toBuy(l, l.buy);
  return whole.unit === 'pc' ? whole.amount : null;
};

export function migrosChanges(k: Pick<Kitchen, 'shopping'>, rows: ShoppingItem[], onList: OnList[]): MigrosView {
  const { trips, lines } = k.shopping;
  const trip = trips[0];
  const wanted = (trip?.lines ?? lines).filter((l) => l.why[0] !== 'no longer needed');
  const there = new Map<string, number>();
  for (const o of onList) there.set(o.migros_id, (there.get(o.migros_id) ?? 0) + o.quantity);
  const view: MigrosView = { trip: trip ? { id: trip.id, date: trip.date, title: trip.title } : null, add: [], change: [], take_off: [], gone: [], no_product: [], packs_unknown: [] };
  const all = new Map([...lines, ...wanted].filter((l) => l.ingredient_id).map((l) => [l.ingredient_id!, l]));

  for (const l of wanted) if (!l.migros_id && !(l.sent && !l.ingredient_id)) view.no_product.push({ ingredient_id: l.ingredient_id, shopping_id: l.ingredient_id ? null : l.shopping_id, name: l.name, amount: l.buy });
  for (const [ingredient_id, l] of all) {
    const { migros_id, name } = l;
    if (!migros_id) continue;
    const need = wanted.find((w) => w.ingredient_id === ingredient_id);
    const sent = sentOf(rows, ingredient_id);
    if (!need && !sent.packs) continue;
    const was = there.get(migros_id) ?? 0;
    const maybe = need && !need.buy && need.if_eaten;
    const packs = need ? (maybe ? null : packsFor(need)) : 0;
    const missing = Math.max(0, sent.packs - was);
    if (missing) {
      view.gone.push({ ingredient_id, name, sent: sent.packs, sent_at: sent.at, missing, still_needed: packs ?? 0 });
      continue;
    }
    // A piece at the till and a pack of three look the same from here.
    const pieces = need?.buy && !need.packs ? toBuy(need, need.buy) : null;
    if (maybe || (pieces && (pieces.unit !== 'pc' || pieces.amount !== sent.packs))) {
      view.packs_unknown.push({ ingredient_id, name, migros_id, amount: pieces ?? need!.if_eaten!, was, ours: sent.packs, why: maybe ? 'only if the open meals were eaten' : 'depends on how much is in a pack of this product' });
      continue;
    }
    const diff = packs! - sent.packs;
    if (!diff) continue;
    const quantity = was + diff;
    there.set(migros_id, quantity);
    const later = trips.slice(1).find((t) => t.lines.some((x) => x.ingredient_id === ingredient_id));
    const why = need ? need.why.slice(0, 2).join(', ') : later ? `needed for the trip on ${later.date}` : 'no longer needed';
    view[sent.packs === 0 ? 'add' : packs === 0 ? 'take_off' : 'change'].push({ ingredient_id, name, migros_id, was, quantity, ours: packs!, why });
  }
  return view;
}
