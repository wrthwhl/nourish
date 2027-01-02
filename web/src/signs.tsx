// Small signs that stand for a word: the kind of a meal, gym or rest, and the four values. Each says its word to a screen reader.
import type { ComponentChildren } from 'preact';
import type { Check } from '../../shared/plan.ts';

const Svg = ({ children }: { children: ComponentChildren }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>;
const ROLE: [RegExp, ComponentChildren][] = [
  [/breakfast/i, <path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 4v5M9.500 6.500 12 4l2.500 2.500M4.500 11.500l1.500 1M19.500 11.500l-1.500 1" />],
  [/coffee/i, <path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.500h1.500a2.500 2.500 0 0 1 0 5H16M8.500 3v2.500M12.500 3v2.500" />],
  [/smoothie/i, <path d="M6.500 8h11l-1.500 13H8zM12 8l1.500-5H17" />],
  [/lunch|brunch/i, <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.600 5.600 7 7M17 17l1.400 1.400M18.400 5.600 17 7M7 17l-1.400 1.400" /></>],
  [/dinner/i, <path d="M20 14.200A8.200 8.200 0 0 1 9.800 4a8.200 8.200 0 1 0 10.200 10.200z" />],
  [/dessert/i, <path d="M4 11h16M5 11l2 9h10l2-9M7 11a5 5 0 0 1 10 0" />],
  [/snack/i, <path d="M12 8c-2-1.800-7-1.300-7 4 0 4.500 3 8 5 8 1 0 1.300-.5 2-.5s1 .5 2 .5c2 0 5-3.500 5-8 0-5.300-5-5.800-7-4zM12 8c0-2 1-4 3-4.500" />],
];
const roleSign = (role: string) => ROLE.find(([r]) => r.test(role))?.[1];
export const hasSign = (role: string) => !!roleSign(role);
/** The kind of a meal. Nothing for one with a name of its own. */
export function RoleSign({ role, silent }: { role: string; /** The word stands next to it. */ silent?: boolean }) {
  const sign = roleSign(role);
  return sign ? <span class="sign role" {...(!silent && { role: 'img', 'aria-label': role, title: role })}><Svg>{sign}</Svg></span> : null;
}

/** This for that: what Claude or the app suggests. Always violet, and nothing else is. */
export const SwapSign = ({ silent }: { silent?: boolean }) => <span class="sign swap" {...(!silent && { role: 'img', 'aria-label': 'Suggestion', title: 'Suggestion' })}><Svg><path d="M4 9h15M15 5l4 4-4 4M20 16H5M9 12l-4 4 4 4" /></Svg></span>;

const KIND = {
  gym: <path d="M7 6v12M3.500 9v6M17 6v12M20.500 9v6M7 12h10" />,
  rest: <path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3M5 11a2 2 0 0 0-2 2v5h18v-5a2 2 0 0 0-4 0v1H7v-1a2 2 0 0 0-2-2zM5 18v2M19 18v2" />,
};
export const KindSign = ({ type, silent }: { type: 'gym' | 'rest'; silent?: boolean }) => <span class="sign kind" {...(!silent && { role: 'img', 'aria-label': `${type} day`, title: `${type} day` })}><Svg>{KIND[type]}</Svg></span>;

const LETTER: Record<Check['nutrient'], [string, string]> = { kcal: ['', 'kcal'], protein_g: ['P', 'protein'], fat_g: ['F', 'fat'], carbs_g: ['C', 'carbs'] };
/** A flame for calories, otherwise the first letter. */
export const ValueSign = ({ n, silent }: { n: Check['nutrient']; silent?: boolean }) => <span class="sign value" {...(silent ? { 'aria-hidden': true } : { role: 'img', 'aria-label': LETTER[n][1], title: LETTER[n][1] })}>{LETTER[n][0] || <Svg><path d="M12 3c.5 3.500 5.500 5.500 5.500 11a5.500 5.500 0 0 1-11 0c0-2 1-3.500 2-4.500.3 1.500 1 2.300 2 2.500-.5-3.500 0-6.500 1.500-9z" /></Svg>}</span>;
/** The four values with a target, in their order. */
export const VALUES = Object.keys(LETTER) as Check['nutrient'][];
export const valueName = (n: Check['nutrient']) => LETTER[n][1];
