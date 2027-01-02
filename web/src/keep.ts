// Copies of the last answers on this device, for when there is no internet.
const STORE = 'nourish-data';
const CHOICE = 'nourish.copies';
/** What is worth keeping. The rest needs internet. */
const WANTED = /^(plan|meals|recipes|tasks)\/|^(kitchen|ingredients|often|supplements|recipes|planning|prep|today|suggestions)$/;
const address = (path: string) => `/copies/${path}`;
const store = () => caches.open(STORE);

/** The copies open without the login. So only the installed app keeps them by itself, any other browser when Marco turns it on there. */
export function keeping(): boolean {
  try {
    if (!('caches' in globalThis)) return false;
    const choice = localStorage.getItem(CHOICE);
    return choice ? choice === 'on' : matchMedia('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

export async function keep(path: string, data: unknown): Promise<void> {
  if (!keeping() || !WANTED.test(path)) return;
  try {
    await (await store()).put(address(path), new Response(JSON.stringify(data)));
  } catch {} // No room: then it is only there with internet.
}

export async function recall(path: string): Promise<unknown> {
  if (!keeping()) return undefined;
  try {
    return await (await (await store()).match(address(path)))?.json();
  } catch {
    return undefined;
  }
}

/** Removes copies nobody needs any more, such as last week's. */
export async function keepOnly(paths: Set<string>): Promise<void> {
  const s = await store();
  for (const r of await s.keys()) if (!paths.has(decodeURI(new URL(r.url).pathname).slice(address('').length))) await s.delete(r);
}

/** Everything of Nourish on this device, also timers and an open prep session. Nothing is kept afterwards. */
export async function removeAll(): Promise<void> {
  await caches.delete(STORE);
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(CHOICE, 'off');
}
export const keepAgain = () => localStorage.setItem(CHOICE, 'on');
