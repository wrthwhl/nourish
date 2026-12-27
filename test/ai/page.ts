// The page for judging answers without knowing which model wrote them. It stays on this Mac: it shows real meals.
import { createHash } from 'node:crypto';
import { formatFood, splitText } from '../../shared/amounts.ts';
import type { MealView } from '../../server/plan.ts';
import type { Case } from './cases.ts';
import type { Run } from './state.ts';

export type Shown = Run & { case: string; model: string; i: number };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const food = (m: MealView, key: string) => {
  const i = m.recipe.items.find((x) => x.key === key);
  if (!i) return null;
  const box = m.recipe.cooked?.[key];
  const text = i.amount === 0 ? 'left out' : box && i.unit === 'g' ? `${formatFood(box.cooked_g, 'g', false)} cooked` : formatFood(i.amount, i.unit, !!i.component_id);
  return { text, name: m.recipe.names[key] ?? key };
};
const step = (m: MealView, text: string) => splitText(text).map((p) => {
  const f = typeof p === 'string' ? null : food(m, p.key);
  return typeof p === 'string' ? esc(p) : f ? `<b>${esc(p.amountOnly ? f.text : `${f.text} ${f.name}`)}</b>` : esc(`{${p.key}}`);
}).join('');

function compare(before: MealView | null, after: MealView): string {
  const keys = [...new Set([...(before?.recipe.items ?? []), ...after.recipe.items].map((i) => i.key))];
  const rows = keys.map((k) => ({ was: before && food(before, k), now: food(after, k) }))
    .map(({ was, now }) => ({ name: (now ?? was)!.name, was: was?.text ?? '', now: now?.text ?? 'left out' })).filter((r) => r.was !== r.now);
  return rows.length ? `<table>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="q">${esc(r.was || 'new')}</td><td>→ ${esc(r.now)}</td></tr>`).join('')}</table>` : '';
}

function answer(s: Shown, id: string): string {
  const { reply } = s;
  if (!reply.result) return `<p class="bad">${esc(reply.problem ?? 'No answer')}</p>`;
  const meals = reply.result.meals.map((m) => `
    <h4>${esc(m.after.recipe.title)}, ${esc(m.after.date)}</h4>${compare(m.before, m.after)}
    ${m.steps ? `<details><summary>New steps (${m.steps.length})</summary><ol>${m.steps.map((x) => `<li><b>${esc(x.title ?? '')}</b> ${step(m.after, x.text)}${x.timer_s ? ` <span class="q">${Math.round(x.timer_s / 6) / 10} min</span>` : ''}</li>`).join('')}</ol></details>` : ''}`).join('');
  const days = reply.result.days.map((d) => `<p class="q">${esc(d.date)}: ${Math.round(d.before.macros.totals.kcal)} → ${Math.round(d.after.macros.totals.kcal)} kcal, protein ${Math.round(d.before.macros.totals.protein_g)} → ${Math.round(d.after.macros.totals.protein_g)} g</p>`).join('');
  return `<p class="says">${reply.answer!.text ? esc(reply.answer!.text) : '<span class="q">(says nothing)</span>'}</p>${meals || '<p class="q">No change</p>'}${days}
    <div class="mark">${['good', 'usable', 'wrong'].map((v) => `<label><input type="radio" name="${id}" value="${v}"> ${v}</label>`).join('')}</div>`;
}

/** A name that says nothing about the model, and an order that is mixed but stays the same. */
export const hidden = (s: Shown) => createHash('sha256').update(`${s.case}/${s.model}/${s.i}/${s.reply.answer?.text ?? ''}`).digest('hex').slice(0, 6);

export function page(cases: Case[], shown: Shown[]): string {
  const sections = cases.map((c, n) => {
    const mine = shown.filter((s) => s.case === c.id);
    // One of each model side by side. Where a check failed, that answer: the weakest one counts.
    const first = [...new Set(mine.map((s) => s.model))].map((m) => mine.filter((s) => s.model === m).toSorted((a, b) => b.wrong.length - a.wrong.length || a.i - b.i)[0]!);
    const card = (s: Shown) => `<article>${answer(s, `${c.id}/${hidden(s)}`)}</article>`;
    const mix = (list: Shown[]) => list.toSorted((a, b) => (hidden(a) < hidden(b) ? -1 : 1)).map(card).join('');
    const rest = mine.filter((s) => !first.includes(s));
    return `<section><h2>${n + 1}. ${esc(c.title)}</h2><p>“${esc(c.question!)}”</p><p class="q">Good would be: ${esc(c.good)}</p>
      <div class="side">${mix(first)}</div>${rest.length ? `<details><summary>${rest.length} more answers</summary><div class="side">${mix(rest)}</div></details>` : ''}</section>`;
  }).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Claude's answers</title>
<style>
body{font:16px/1.45 system-ui;margin:0 auto;max-width:1100px;padding:16px 16px 90px;background:#faf8f4;color:#222}
section{border-top:1px solid #ccc;padding:8px 0 20px}.side{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(300px,1fr))}
article{background:#fff;border:1px solid #ddd;border-radius:10px;padding:12px}.says{font-size:17px}.q{color:#666}.bad{color:#a22}h4{margin:12px 0 4px}
table{border-collapse:collapse}td{padding:2px 10px 2px 0;vertical-align:top}summary{padding:10px 0;cursor:pointer}
.mark{display:flex;gap:6px;margin-top:12px}.mark label{border:1px solid #bbb;border-radius:8px;padding:10px 12px}
footer{position:fixed;inset:auto 0 0;background:#fff;border-top:1px solid #ccc;padding:12px 16px}button{font:inherit;padding:10px 16px}
</style>
<h1>Claude's answers</h1><p>Mark each answer in the two boxes of a case. The names of the models are hidden. More answers are below each case if you want to see them.</p>
${sections}
<footer><button id="copy">Copy my marks</button> <span id="done"></span><textarea id="out" hidden></textarea></footer>
<script>
const key = 'marks ' + location.pathname, marks = JSON.parse(localStorage.getItem(key) || '{}');
const count = () => { done.textContent = Object.keys(marks).length + ' marked'; };
for (const i of document.querySelectorAll('input')) {
  i.checked = marks[i.name] === i.value;
  i.onchange = () => { marks[i.name] = i.value; localStorage.setItem(key, JSON.stringify(marks)); count(); };
}
copy.onclick = async () => {
  const text = Object.entries(marks).map(([k, v]) => k + ' ' + v).join('\\n');
  try { await navigator.clipboard.writeText(text); done.textContent = 'Copied. Paste it into the chat.'; }
  catch { out.hidden = false; out.value = text; out.select(); }
};
count();
</script></html>`;
}
