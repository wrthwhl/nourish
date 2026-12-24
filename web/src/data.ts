// Talks to the API and keeps the last answers, so pages open at once and refresh in the background.
import { useEffect, useState } from 'preact/hooks';

const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((l) => l());

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // The header asks the login service for a plain "401" instead of sending us to its login page.
  const headers = { ...init?.headers, 'X-Requested-With': 'XMLHttpRequest' };
  const res = await fetch(`/api/${path}`, { ...init, headers, redirect: 'manual' }).catch(() => {
    throw new ApiError(0, 'No connection to Nourish');
  });
  const expired = res.status === 401 || res.type === 'opaqueredirect';
  if (expired !== loginExpired) {
    loginExpired = expired;
    changed();
  }
  if (expired) throw new ApiError(401, 'You need to log in again');
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) throw new ApiError(res.status, data?.error ?? 'Something went wrong');
  return data as T;
}

export async function load<T>(path: string): Promise<T> {
  const data = await request<T>(path);
  cache.set(path, data);
  changed();
  return data;
}

export async function save<T>(path: string, change: object, base_version: number): Promise<T> {
  const data = await request<T>(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...change, base_version }),
  });
  cache.set(path, data);
  changed();
  return data;
}

/** Forgets what other pages will load again, such as the shopping list until another day. */
export function forget(start: string) {
  for (const k of cache.keys()) if (k.startsWith(start)) cache.delete(k);
}

/** Changes the plan, then loads what the page shows. */
export async function post(path: string, body: object, reload: string[]): Promise<void> {
  try {
    await request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } finally {
    // Also after a refusal: then something newer is there to see.
    await Promise.all(reload.map((p) => load(p).catch(() => {})));
  }
}

export function useData<T>(path: string): { data?: T; error?: string } {
  const [, tick] = useState(0);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    const refresh = () =>
      load<T>(path).then(() => live && setError(undefined), (e: Error) => live && setError(e.message));
    const onChange = () => tick((n) => n + 1);
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    listeners.add(onChange);
    document.addEventListener('visibilitychange', onVisible);
    refresh();
    return () => {
      live = false;
      listeners.delete(onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path]);
  return { data: cache.get(path) as T | undefined, error };
}

/** Loads several answers one after another, so each stays a small request, until `done` says that no more are needed. */
export function useSeries<T>(paths: string[], done: (data: T) => boolean): { data: T[]; error?: string } {
  const [, tick] = useState(0);
  const [error, setError] = useState<string>();
  const key = paths.join(' ');
  useEffect(() => {
    let live = true;
    const onChange = () => tick((n) => n + 1);
    listeners.add(onChange);
    void (async () => {
      try {
        for (const path of paths) if (!live || done(await load<T>(path))) break;
        if (live) setError(undefined);
      } catch (e) {
        if (live) setError((e as Error).message);
      }
    })();
    return () => {
      live = false;
      listeners.delete(onChange);
    };
  }, [key]);
  const data: T[] = [];
  for (const path of paths) {
    const d = cache.get(path) as T | undefined;
    if (!d) break;
    data.push(d);
    if (done(d)) break;
  }
  return { data, error };
}

let loginExpired = false;

export function useLoginExpired(): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    const onChange = () => tick((n) => n + 1);
    listeners.add(onChange);
    return () => void listeners.delete(onChange);
  }, []);
  return loginExpired;
}

const TYPED = 'nourish.typed';
const typed = new Map<string, unknown>();
const kept: Record<string, unknown> = takeTyped();

function takeTyped() {
  try {
    const text = sessionStorage.getItem(TYPED) ?? '{}';
    sessionStorage.removeItem(TYPED);
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** Loading the page again opens the login. What was typed is put back afterwards. */
export function logInAgain() {
  try {
    sessionStorage.setItem(TYPED, JSON.stringify(Object.fromEntries(typed)));
  } catch {}
  location.reload();
}

/** Like useState, for unsaved input that must survive logging in again. */
export function useDraft<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    if (!(key in kept)) return initial;
    const v = kept[key] as T;
    delete kept[key];
    return v;
  });
  useEffect(() => {
    typed.set(key, value);
    return () => void typed.delete(key);
  }, [key, value]);
  return [value, setValue];
}

/** State that survives closing the page, on this phone only. */
export function useLocal<T>(key: string, initial: T): [T, (v: T) => void] {
  const read = () => {
    try {
      return { ...initial, ...JSON.parse(localStorage.getItem(key) ?? '{}') } as T;
    } catch {
      return initial;
    }
  };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read() }));
  const value = state.key === key ? state.value : read();
  return [value, (v) => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {}
    setState({ key, value: v });
  }];
}

/** Accepts "1,5" as well as "1.5". Empty means unknown (null), nonsense gives undefined. */
export function parseNumber(s: string): number | null | undefined {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}
