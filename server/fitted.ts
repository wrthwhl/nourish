// What Claude is told about a plan whose amounts the app worked out. For the connector and for Claude in the app.
import type { FittedDay } from './plan.ts';
import { StoreError } from './tables.ts';

/** A plan that does not fit is not shown: another dish first. */
export function refuseUnfit(days: FittedDay[]) {
  const bad = days.filter((x) => x.other);
  if (bad.length) throw new StoreError(400, `Nothing is suggested yet. Even with other amounts ${bad.map((x) => `${x.date} does not fit: ${x.line}`).join('. ')}. Choose another dish and try again. Only if no dish helps, send it again with fits_not: true`);
}
export const fittedText = (days: FittedDay[]) => days.flatMap((x) => [
  ...(x.amounts.length ? [`Amounts worked out for ${x.date}: ${x.amounts.map((a) => `${a.food} ${a.now} instead of ${a.was} (${a.meal})`).join(', ')}`] : []),
  ...(x.line ? [`${x.date}: ${x.line}`] : []),
]);
