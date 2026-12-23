// Collects the tests, so they can run inside Cloudflare's engine, which has no node:test.
type Test = [name: string, run: () => unknown, before: () => unknown];
export const tests: Test[] = [];
/** Each file sets up its own data, before its tests. */
let before: () => unknown = () => {};
export const test = (name: string, run: () => unknown) => void tests.push([name, run, before]);
export const beforeEach = (run: () => unknown) => void (before = run);
