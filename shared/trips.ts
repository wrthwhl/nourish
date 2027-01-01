// Shopping trips: tasks in the plan with a day and maybe a time. What is missing goes onto the last one before it is needed. Only calculated.
import { usualTime } from './plan.ts';
import type { Meal, Task } from './schema.ts';

/** Without a time a trip covers dinner that day, so what is eaten from here on. */
const EVENING = '17:00';
/** Whether food bought on this trip is there for this meal. `time`: when the meal is, if that was set. */
export function covers(trip: Pick<Task, 'date' | 'time' | 'position'>, meal: Pick<Meal, 'date' | 'role' | 'position'>, time?: string): boolean {
  if (trip.date !== meal.date) return trip.date < meal.date;
  if (trip.time && time) return time > trip.time;
  const usual = time ?? usualTime(meal.role);
  return !trip.time && usual ? usual >= EVENING : meal.position > trip.position;
}
/** The last trip in time, as its place in the list. -1: none. `trips` are in order. */
export const tripFor = (trips: Pick<Task, 'date' | 'time' | 'position'>[], meal: Pick<Meal, 'date' | 'role' | 'position'>, time?: string): number => trips.findLastIndex((t) => covers(t, meal, time));
