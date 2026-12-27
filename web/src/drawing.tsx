// Small drawings for dishes: a bowl with what is in it, or a box for food to store. In the style of the bowl in the menu.
import type { JSX } from 'preact';
import type { FoodKind } from '../../shared/drawing.ts';

// Each food is drawn around 0,0 and about 18 wide. What is below 6 is hidden behind the rim.
const FOOD: Record<FoodKind, JSX.Element> = {
  stew: <><path fill="#B5482F" d="M-9 8C-9-1-5-5 0-5s9 4 9 13z" /><circle fill="#2F2526" cx="-3" cy="0" r="1.900" /><circle fill="#E3A33B" cx="3.500" cy="1" r="1.900" /></>,
  fish: <><path fill="#F08A6B" d="M-9 7C-9-3-4-8 3-8c4 0 6 3 6 7v8z" /><path fill="none" stroke="#FFD9C9" d="M-4 5c0-5 2-8 6-9M1 6c0-4 1-5 4-6" /></>,
  prawn: <path fill="#F39A7C" d="M7 8C9-2 4-8-2-7c-5 1-7 5-6 8 2-3 5-3 7-1 2 3 1 5 0 8z" />,
  meat: <><path fill="#D99A5B" d="M-9 8c-1-8 2-14 8-14S9-3 9 8z" /><path fill="none" stroke="#8A5426" d="M-5 2l5-6M0 4l5-6" /></>,
  tofu: <><path fill="#F3E3BD" d="M-8-4L4-7l5 3v12H-8z" /><path fill="none" d="M-8-4l12 1 5-1M4-3V8" /></>,
  egg: <><path fill="#FFFDF6" d="M-8 8C-8-1-4-9 0-9S8-1 8 8z" /><circle fill="#F2B632" cy="1" r="4" /></>,
  pasta: <path fill="#F0CE74" d="M-9 8c0-8 3-12 9-12S9 0 9 8M-5 8c0-5 2-8 5-8s5 3 5 8" />,
  squash: <><path fill="#EE8D2E" d="M-8 8L-5-6C-1-9 3-8 6-5L8 8z" /><path fill="none" stroke="#B8611A" d="M-1 6l1-10" /></>,
  chocolate: <><path fill="#6B4027" d="M-7 8l-1-13 14-2 2 15z" /><path fill="none" stroke="#3E2416" d="M-8 1L7-1M-1-6l1 13" /></>,
  berry: <><circle fill="#4A5596" cx="-4" cy="1" r="5" /><circle fill="#4A5596" cx="4.500" cy="-2" r="5" /><path fill="none" d="M3-4l1.500 1.500L6-4" /></>,
  banana: <path fill="#F5CF45" d="M-8 6C0 5 4 0 4-8l3-1C10 1 6 9-2 11z" />,
  avocado: <><path fill="#7FA650" d="M-8 6C-8 0-4-9 0-9S8 0 8 6v4H-8z" /><circle fill="#8A5A34" cy="3" r="3.600" /></>,
  mushroom: <><path fill="#F1E4D2" d="M-3 0h6v9h-6z" /><path fill="#B98A62" d="M-9 1C-9-5-5-8 0-8s9 3 9 9z" /></>,
  broccoli: <><path fill="#A9CB79" d="M-3 0h6v9h-6z" /><path fill="#3F8F46" d="M-6 2a4 4 0 0 1-1-7 5 5 0 0 1 7-3 5 5 0 0 1 7 3 4 4 0 0 1-1 7z" /></>,
  pepper: <><path fill="#D8402F" d="M-7 8c-3-9 0-13 4-12q3-2 6 0c4-1 7 3 4 12z" /><path fill="none" stroke="#3F8F46" stroke-width="2.600" d="M0-4c0-2 1-3 2-4" /></>,
  lentil: <><path fill="#4B4038" d="M-9 8C-9 0-5-3 0-3s9 3 9 11z" /><path fill="none" stroke="#9C8A78" stroke-width="2" d="M-4 1h.1M1 0h.1M5 3h.1M-1 4h.1" /></>,
  bread: <><path fill="#C98B4B" d="M-7 9V0c-3-3-1-8 7-8s10 5 7 8v9z" /><path fill="none" stroke="#F1D3A4" d="M-3-3l2 3M2-4l2 3" /></>,
  rice: <><path fill="#FBF6E9" d="M-9 8C-9 0-5-5 0-5s9 5 9 13z" /><path fill="none" stroke="#C9BC9C" d="M-4 1l2-1M1-1l2 1M3 4l2-1" /></>,
  tomato: <><circle fill="#DF4A36" cy="1" r="7.500" /><path fill="none" stroke="#3F8F46" stroke-width="2" d="M-3-6l3 2 3-2" /></>,
  leaf: <><path fill="#4CAF50" d="M-2 9C-11 3-9-6-5-9c5 3 7 10 3 18z" /><path fill="#4CAF50" d="M0 9C-1 0 3-6 9-7c1 7-2 13-9 16z" /></>,
  pea: <><path fill="#7DBB4C" d="M-9 5C-6-4 2-9 9-8 8 1 1 7-7 8z" /><path fill="none" stroke="#3F7A2C" stroke-width="2.200" d="M-3 2h.1M1-1h.1M5-4h.1" /></>,
  cheese: <><path fill="#FFFDF4" d="M-8-2L1-7l8 4V8H-8z" /><path fill="none" d="M-8-2h11l6-1M3-2V8" /></>,
  cream: <path fill="#FBFBF7" d="M-9 8c-1-6 2-8 5-8 0-4 3-5 5-8 1 4 4 4 4 8 3 0 5 3 4 8z" />,
  orange: <><circle fill="#F39A2B" cy="1" r="8" /><path fill="none" stroke="#FFE0AE" d="M0-4V6M-4-2l8 6M4-2l-8 6" /></>,
  lime: <><circle fill="#A7CF4B" cy="1" r="7" /><path fill="none" stroke="#EEF7CF" d="M0-3V5M-4-1l8 4M4-1l-8 4" /></>,
};
// The most telling food is in the middle and in front.
const PLACE = [[24, 18.500], [12.500, 20.500], [35.500, 20.500]] as const;

/** Decoration: the title says what it is. */
export function Drawing({ foods, box = false, large = false }: { foods: FoodKind[]; box?: boolean; large?: boolean }) {
  const shown: FoodKind[] = foods.length ? foods : ['leaf'];
  const at = shown.length === 2 ? [[17.500, 19], [31, 20]] : PLACE;
  return (
    <svg class={large ? 'drawing large' : 'drawing'} viewBox="0 0 48 48" stroke="#14231D" stroke-width="1.600" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {box ? <path fill="#0A574F" d="M5 21h38v8H5z" /> : <ellipse fill="#0A574F" cx="24" cy="24" rx="20" ry="5" />}
      {shown.map((f, i) => <g key={f} transform={`translate(${at[i]![0]} ${at[i]![1]})`}>{FOOD[f]}</g>).reverse()}
      {box ? <path fill="#CFE3DD" d="M4 24h40v4h-2l-2 14a3 3 0 0 1-3 2H11a3 3 0 0 1-3-2L6 28H4z" />
        : <path fill="#0E7A6F" d="M3 24c12 5 30 5 42 0 0 11-8 20-21 20S3 35 3 24z" />}
    </svg>
  );
}
