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
  const res = await fetch(`/api/${path}`, init).catch(() => {
    throw new ApiError(0, 'No connection to Nourish');
  });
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
