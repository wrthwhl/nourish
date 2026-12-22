import type { Gap, Macros } from '../../shared/macros.ts';
import type { Nutrient } from '../../shared/schema.ts';

export const NUTRIENT: Record<Nutrient, [label: string, unit: string]> = {
  kcal: ['Energy', 'kcal'], protein_g: ['Protein', 'g'], fat_g: ['Fat', 'g'], carbs_g: ['Carbs', 'g'], fibre_g: ['Fibre', 'g'], sodium_mg: ['Sodium', 'mg'],
};

/** `factor` turns the per-serving totals into what the title says. */
export function MacroCard({ perServing: { totals, gaps }, title, note, factor = 1 }: { perServing: Macros; title: string; note?: string; factor?: number }) {
  return (
    <section class="card">
      <h2>{title}{note && <span class="quiet"> · {note}</span>}</h2>
      <dl class="macros">
        {(Object.keys(NUTRIENT) as Nutrient[]).map((n) => (
          <div key={n}>
            <dt>{NUTRIENT[n][0]}</dt>
            <dd>{gaps.some((g) => g.nutrients.includes(n)) && '≥ '}{Math.round(totals[n] * factor)} {NUTRIENT[n][1]}</dd>
          </div>
        ))}
      </dl>
      <NotCounted gaps={gaps} />
    </section>
  );
}

const targets: Nutrient[] = ['kcal', 'protein_g', 'fat_g', 'carbs_g'];
const GapList = ({ gaps }: { gaps: Gap[] }) => (
  <ul>{gaps.map((g, i) => <li key={i}>{g.name}: {g.reason}{g.nutrients.length > 0 && g.nutrients.length < 6 && ` (${g.nutrients.map((n) => NUTRIENT[n][0].toLowerCase()).join(', ')})`}</li>)}</ul>
);

/** Foods that only lack fibre or sodium are folded away, so the others stand out. */
export function NotCounted({ gaps }: { gaps: Gap[] }) {
  const main = gaps.filter((g) => !g.nutrients.length || g.nutrients.some((n) => targets.includes(n)));
  const rest = gaps.filter((g) => !main.includes(g));
  return (
    <>
      {main.length > 0 && <div class="gaps"><b>Not counted</b><GapList gaps={main} /></div>}
      {rest.length > 0 && <details class="gaps"><summary>Fibre or sodium not counted ({rest.length})</summary><GapList gaps={rest} /></details>}
    </>
  );
}
