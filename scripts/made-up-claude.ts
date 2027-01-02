// A made-up Claude for the demo and the tests, costs nothing. It suggests half of every food of the open meal, and saves "150 g" of a food at home as eaten.
import type { Answer } from '../server/ask.ts';
import { RECEIPT_INSTRUCTIONS, type ReceiptAnswer } from '../server/receipts.ts';

type Step = NonNullable<Answer['meals'][number]['steps']>[number];
export function half(context: string): Answer {
  const at = context.search(/^# The meal the user (asks about|has open)/m);
  if (at < 0) return next(context);
  const own = context.slice(at);
  const id = own.match(/\[meal ([\w-]+)\]/)?.[1];
  const amounts = [...own.matchAll(/^(\w+): (\d+(?:\.\d+)?) (?:g|ml|portions?)\b/gm)].map((m) => ({ key: m[1]!, amount: Math.round(+m[2]! * 50) / 100 }));
  const steps = [...own.matchAll(/^- (.*?) \((\w+)(?:, timer (\d+) s)?\): (.*(?:\n(?!- |#).+)*)/gm)].map((m): Step => ({ title: m[1]!, phase: m[2] as Step['phase'], timer_s: m[3] ? +m[3] : null, text: m[4]! }));
  if (steps.length) steps.at(-1)!.text += ' Serve it on a small plate.';
  if (!id || !amounts.length) return { text: 'Made-up answer: it is fine as it is.', meals: [] };
  return { text: 'Made-up answer: half of everything, on a small plate.', meals: [{ id, date: null, role: null, title: null, recipe_id: null, amounts, add: [], steps: steps.length ? steps : null }] };
}

/** Without an open meal: less of the first food of the next planned meal without steps. */
function next(context: string): Answer {
  const plan = context.slice(context.indexOf('# Plan'), context.search(/^# (Steps|Pantry)/m));
  const [, id, key, amount] = plan.match(/^- .*?\[meal ([\w-]+)\](?!.* recipe ).*, planned: .*?\. (\w+): (\d+)/m) ?? [];
  if (!id) return { text: 'Made-up answer: nothing planned can be changed.', meals: [] };
  return { text: 'Made-up answer: have less of this later.', meals: [{ id, date: null, role: null, title: null, recipe_id: null, amounts: [{ key: key!, amount: Math.round(+amount! / 2) }], add: [], steps: null }] };
}

type Block = { type: string; [key: string]: unknown };
/** What it does when it is talked to: one round with a tool, then a sentence. */
function talk(messages: { content: Block[] }[]): Block[] {
  const last = messages.at(-1)!.content;
  const tried = messages.at(-2)?.content.find((b) => b.type === 'tool_use')?.name;
  if (last[0]!.type === 'tool_result') return [{ type: 'text', text: last.some((b) => b.is_error) ? 'Made-up answer: that did not work.' : tried === 'change_meals' ? last.length > 1 ? 'Made-up answer: one suggestion for each day, nothing is changed yet.' : 'Made-up answer: this is a suggestion, nothing is changed yet.' : 'Made-up answer: done. Have a look.' }];
  const [context, said] = last.map((b) => String(b.text)) as [string, string];
  const words = said.split('\n').at(-1)!;
  const use = (name: string, input: object): Block[] => [{ type: 'thinking', thinking: '', signature: 'made-up' }, { type: 'tool_use', id: `tool_${messages.length}`, name, input }];
  if (words.startsWith('Plan the empty day')) {
    // Every second day is a gym day. The app works out the amounts.
    const plan = context.slice(context.indexOf('# Plan'), context.indexOf('# Pantry'));
    const empty = [...plan.matchAll(/^\w+ (\d{4}-\d\d-\d\d)([^\n]*)((?:\n(?!\n).*)*)/gm)].filter((d) => !d[3]!.includes('[meal '));
    const dish = (date: string, role: string, recipe_id: string) => ({ date, role, recipe_id });
    return [{ type: 'thinking', thinking: '', signature: 'made-up' }, ...empty.map(([, date, kind], i): Block => {
      const gym = kind!.includes('gym') || (kind!.includes('not chosen') && i % 2 === 0);
      const food = (key: string, id: string, amount: number) => ({ key, food: id, amount, unit: 'g', state: 'as_sold' });
      return { type: 'tool_use', id: `tool_${messages.length}_${i}`, name: 'change_meals', input: {
        reason: gym ? 'A gym day with chicken and rice after training' : 'A rest day with lentils and a light dinner', asked: false, kinds: kind!.includes('not chosen') ? [{ date, type: gym ? 'gym' : 'rest' }] : [], fits_not: true,
        meals: [dish(date!, 'Breakfast', gym ? 'overnight-oats' : 'eggs-on-toast'), dish(date!, 'Lunch', gym ? 'salmon-squash' : 'lentil-feta-bowl'),
          { date, role: 'Snack', title: 'Yoghurt with walnuts', recipe_id: 'none', add: [food('y', 'yoghurt', 200), food('w', 'walnuts', 20)] }, dish(date!, 'Dinner', gym ? 'chicken-rice-bowl' : 'salmon-squash')],
      } };
    })];
  }
  const foods = [...context.slice(context.indexOf('# Pantry')).matchAll(/^([^\n[]+) \[([\w-]+)\]/gm)];
  const heard = words.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  const food = foods.find((f) => heard.some((w) => f[1]!.toLowerCase().includes(w)));
  const amount = words.match(/(\d+)/)?.[1];
  if (food && amount) return use('log_food', { foods: [{ food: food[2], amount: +amount }] });
  const { meals, text } = half(context);
  return meals.length ? use('change_meals', { reason: 'Half of what is weighed', asked: false, meals }) : [{ type: 'text', text }];
}

/** German words on a receipt, for the foods of the made-up kitchen. */
const WORDS: Record<string, string> = { milch: 'milk', joghurt: 'yoghurt', quark: 'quark', eier: 'egg', banane: 'banana', heidelbeer: 'blueberries', peperoni: 'bell-pepper', spinat: 'spinach', lachs: 'salmon', poulet: 'chicken', linsen: 'lentils', reis: 'rice', brot: 'bread', limette: 'lime', avocado: 'avocado', feta: 'feta', olivenöl: 'olive-oil', tomaten: 'tomatoes', haferflocken: 'oats' };
function receipt(question: string): ReceiptAnswer {
  const foods = new Set([...question.matchAll(/ \[([\w-]+)\]$/gm)].map((m) => m[1]!));
  return { lines: [...question.slice(question.indexOf('# Receipt')).matchAll(/^(\d+)\. (.*)$/gm)].map(([, n, text]) => {
    const word = Object.keys(WORDS).find((w) => text!.toLowerCase().includes(w) && foods.has(WORDS[w]!));
    const no_food = /papier|seife|putz|tasche|shampoo/i.test(text!);
    return { n: +n!, food: no_food || !word ? null : WORDS[word]!, no_food, sure: no_food || (!!word && !/drink|dessert|geräuchert/i.test(text!)) };
  }) };
}

/** The whole answer to one request, as Claude would send it. */
export function reply(r: any) {
  const content: Block[] = r.tools ? talk(r.messages) : [{ type: 'text', text: JSON.stringify(r.system === RECEIPT_INSTRUCTIONS ? receipt(r.messages[0].content[0].text) : half(r.messages[0].content[0].text)) }];
  return {
    id: 'msg', type: 'message', role: 'assistant', model: r.model, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null,
    content, usage: { input_tokens: 10_000, output_tokens: 500 },
  };
}
