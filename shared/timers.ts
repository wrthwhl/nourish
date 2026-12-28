// What a running timer has to say about whether it will be heard. A web app cannot see the volume, silent mode or Do Not Disturb.

/** `known`: Nourish will send a notification to this phone. `asked`: when it sent the quiet one that shows whether they arrive. */
export type Running = { end: number; done: boolean; known?: boolean; asked?: number; arrived?: boolean };
export type Doubt = 'off' | 'offline' | 'late' | 'unheard' | 'untested' | 'fine';

/** A quiet notification that takes longer than this may not come at all. */
export const SLOW_CHECK = 10_000;

/** The worst that is true of any of them. null: not known yet, or nothing to say. `heard`: the answer after the last alarm test. */
export function doubt(timers: Running[], online: boolean, heard: boolean | undefined, now: number): Doubt | null {
  const running = timers.filter((t) => !t.done);
  if (!running.length) return null;
  if (running.some((t) => t.known === false)) return 'off';
  if (!online) return 'offline';
  const checked = running.filter((t) => t.asked !== undefined);
  if (checked.some((t) => !t.arrived && now - t.asked! > SLOW_CHECK)) return 'late';
  if (!checked.length || checked.some((t) => !t.arrived)) return null;
  return heard === undefined ? 'untested' : heard ? 'fine' : 'unheard';
}
