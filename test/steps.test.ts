import assert from 'node:assert/strict';
import test from 'node:test';
import type { Step } from '../shared/schema.ts';
import { workProblems } from '../shared/schema.ts';
import { inTime, pagesOf, wholeTime } from '../shared/steps.ts';
import { Store } from '../server/db.ts';
import { emptySql } from '#empty-sql';

type Work = NonNullable<Step['work']>;
const s = (key: string, kind: Work['kind'], min: number, more: Partial<Work> = {}, phase: Step['phase'] = 'cook_now', text = key): Step => ({
  title: key, text, phase, timer_s: kind === 'hands' ? null : min * 60, components: [],
  work: { key, kind, min: kind === 'hands' ? min : null, estimate: false, after: [], place: '', hint: '', cues: [], evening: false, ...more },
});
const keys = (steps: Step[], list: number[]) => list.map((i) => steps[i]!.work!.key).join(' ');
const cut = (steps: Step[], skip?: number[]) => pagesOf(steps, skip)!.map((p) => keys(steps, p.steps));

// Rice takes longest, fish and greens start so that all is ready together.
const DINNER = [
  s('greens', 'free', 4, { place: 'pot 2' }), s('rice', 'free', 12, { place: 'pot' }), s('dry', 'hands', 1), s('fish', 'stay', 6, { place: 'pan', after: ['dry'] }),
  s('plate', 'hands', 2, {}, 'finish', 'Rice\nFish\nGreens'),
];

test('what takes longest starts first, and everything is ready together', () => {
  const list = inTime(DINNER)!;
  assert.deepEqual(list.map((j) => [j.key, j.start, j.end]), [['rice', 0, 12], ['dry', 5, 6], ['fish', 6, 12], ['greens', 8, 12], ['plate', 12, 14]]);
  assert.equal(wholeTime(DINNER), 14, 'what runs at the same time counts once');
  assert.deepEqual(cut(DINNER), ['rice', 'dry fish', 'greens', 'plate']);
});

test('after a timer starts the app knows whether to wait, and until when', () => {
  const [rice, fish, greens, plate] = pagesOf(DINNER)!;
  assert.deepEqual([rice!.wait, rice!.then, Math.round(rice!.gap)], ['free', { of: 1, left: 7 * 60 }, 5]);
  assert.deepEqual([fish!.wait, fish!.then], ['stay', { of: 3, left: 4 * 60 }]);
  assert.deepEqual([greens!.timer, greens!.then?.left], [0, 0], 'it rings');
  assert.equal(plate!.then, null);
});

test('never two things in one pan, and never two jobs for two hands', () => {
  const steps = [s('a', 'stay', 4, { place: 'pan' }), s('b', 'free', 5, { place: 'pan' }), s('c', 'hands', 3), s('plate', 'hands', 1, {}, 'finish')];
  const list = inTime(steps)!;
  for (const x of list) for (const y of list) if (x !== y && ((x.place && x.place === y.place) || (x.kind !== 'free' && y.kind !== 'free'))) assert.ok(x.end <= y.start + 0.01 || y.end <= x.start + 0.01, `${x.key} and ${y.key}`);
});

test('a page has at most three lines, and the line with the timer is the last', () => {
  const steps = [...['a', 'b', 'c', 'd'].map((k) => s(k, 'hands', 1)), s('sear', 'stay', 4, { after: ['a', 'b', 'c', 'd'] }), s('plate', 'hands', 1, {}, 'finish', 'x\ny\nz\nq')];
  const pages = pagesOf(steps)!;
  assert.ok(pages.every((p) => p.steps.length <= 3));
  assert.equal(pages[0]!.head, null, 'get ready');
  assert.equal(pages[1]!.steps.at(-1), 4);
  const many = pagesOf(['a', 'b', 'c', 'd', 'e'].map((k) => s(k, 'hands', 1)))!;
  assert.deepEqual(many.map((p) => p.steps.length), [3, 2]);
});

test('a step that is left out takes nothing with it', () => {
  const steps = [s('boil', 'free', 10), s('drain', 'hands', 1, { after: ['boil'] }), s('fry', 'stay', 3, { after: ['drain'] })];
  assert.deepEqual(cut(steps, [1]), ['boil', 'fry'], 'frying still waits for the boiling');
  assert.equal(inTime([...DINNER, { ...DINNER[0]!, work: undefined }]), null, 'one without its kind: nothing is put in order');
});

test('hours are not waited for', () => {
  const steps = [s('mix', 'hands', 5), s('chill', 'away', 90, { after: ['mix'] }), s('roll', 'hands', 10, { after: ['chill'] })];
  const pages = pagesOf(steps)!;
  assert.deepEqual(cut(steps), ['mix chill', 'roll']);
  assert.deepEqual([pages[0]!.wait, pages[0]!.gap], ['away', 90]);
});

test('random steps: each is on one page, after what it needs', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
  for (let round = 0; round < 200; round++) {
    const steps = Array.from({ length: 1 + random(9) }, (_, i) => s(`k${i}`, (['hands', 'stay', 'free'] as const)[random(3)]!, 1 + random(20), { place: ['', 'pan', 'pot', 'oven'][random(4)]!, after: Array.from({ length: i }, (_, j) => j).filter(() => !random(4)).map((j) => `k${j}`) }));
    const pages = pagesOf(steps)!;
    const order = pages.flatMap((p) => p.steps);
    assert.deepEqual([...order].sort((a, b) => a - b), steps.map((_, i) => i));
    steps.forEach((x, i) => x.work!.after.forEach((k) => assert.ok(order.indexOf(+k.slice(1)) < order.indexOf(i))));
  }
});

test('steps that do not fit are refused when saving, with the reason', () => {
  const says = (...steps: Step[]) => workProblems(steps).map((p) => p.message).join(' | ');
  assert.equal(says(...DINNER), '');
  assert.equal(says({ ...DINNER[0]!, work: undefined }), '', 'recipes without it keep working');
  assert.match(says(DINNER[0]!, { ...DINNER[1]!, work: undefined }), /all steps or to none/);
  assert.match(says({ ...s('a', 'hands', 2), timer_s: 120 }), /no timer/);
  assert.match(says({ ...s('a', 'stay', 2), timer_s: null }), /needs a timer/);
  assert.match(says({ ...s('a', 'stay', 2), timer_s: 30 }), /under one minute/);
  assert.match(says(s('a', 'hands', 2, { after: ['b'] })), /no step has that key/);
  assert.match(says(s('a', 'hands', 2, { after: ['b'] }), s('b', 'hands', 2, { after: ['a'] })), /waits for/);
  assert.match(says(s('a', 'hands', 2), s('soak', 'hands', 2, { after: ['a'], evening: true })), /evening before/);
  assert.match(says(s('a', 'free', 5, { cues: [{ left_s: 600, text: 'Nudge the tray' }] })), /before the timer starts/);
});

test('the kind of each step is kept with the recipe, and a long line is refused', () => {
  const store = new Store(emptySql());
  const egg = s('boil', 'free', 7, { place: 'pot', hint: 'Yolk just soft', estimate: true, cues: [{ left_s: 60, text: 'Get cold water' }] });
  const made = store.saveRecipe({ id: 'egg', title: 'Egg', steps: [egg, s('peel', 'hands', 1, { after: ['boil'] })] }, null);
  assert.deepEqual(made.steps[0]!.work, egg.work);
  assert.deepEqual(store.everyRecipe().get('egg')!.steps, made.steps);
  assert.throws(() => store.saveRecipe({ id: 'egg', steps: [{ ...egg, text: 'Boil it '.repeat(20) }] }, made.version), /too long for one line/);
  const plain = store.saveRecipe({ id: 'egg', steps: [{ ...egg, work: undefined }] }, made.version);
  assert.ok(!('work' in plain.steps[0]!));
});
