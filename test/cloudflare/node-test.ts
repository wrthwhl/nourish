// Collects the tests, so they can run inside Cloudflare's engine, which has no node:test.
type Test = [name: string, run: () => unknown];
export const tests: Test[] = [];
export const befores: (() => unknown)[] = [];
export const test = (name: string, run: () => unknown) => void tests.push([name, run]);
export const beforeEach = (run: () => unknown) => void befores.push(run);
