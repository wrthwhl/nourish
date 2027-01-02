// Talks to the API and keeps the last answers, so pages open at once and refresh in the background.
import { createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { keep, recall } from './keep.ts';

const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
export const changed = () => listeners.forEach((l) => l());
/** Copies from the phone. Only shown while there is no internet, or while it is very slow. */
const copies = new Map<string, unknown>();
const net = { offline: false, slow: false };
const peek = (path: string) => cache.get(path) ?? (net.offline || net.slow ? copies.get(path) : undefined);
const active = new Map<() => Promise<unknown>, string>();
/** Those of `useShared`: they leave the loading to the page. */
const shared = new WeakSet<() => Promise<unknown>>();
const SLOW = 3500;
export const NEEDS = 'This needs internet';
const NO_PAGE = 'This page needs internet';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const isOffline = () => net.offline;
export function setOffline(offline: boolean) {
  if (net.offline === offline) return;
  net.offline = offline;
  if (!offline) net.slow = false;
  changed();
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // The header asks the login service for a plain "401" instead of sending us to its login page.
  const headers = { ...init?.headers, 'X-Requested-With': 'XMLHttpRequest' };
  const lost = () => {
    setOffline(true);
    return new ApiError(0, 'No connection to Nourish');
  };
  const res = await fetch(`/api/${path}`, { ...init, headers, redirect: 'manual', signal: init?.signal ?? AbortSignal.timeout(init ? 20_000 : 15_000) }).catch(() => {
    throw lost();
  });
  const expired = res.status === 401 || res.type === 'opaqueredirect';
  if (expired !== loginExpired) {
    loginExpired = expired;
    changed();
  }
  if (expired) {
    setOffline(false);
    throw new ApiError(401, 'You need to log in again');
  }
  const data = await res.json().catch(() => null);
  // Cut off on the way, or not an answer from Nourish.
  if (res.ok && data === null) throw lost();
  setOffline(false);
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'Something went wrong');
  return data as T;
}

export async function load<T>(path: string): Promise<T> {
  const waiting = setTimeout(async () => {
    if (!(await copy(path))) return;
    net.slow = true;
    changed();
  }, SLOW);
  try {
    const data = await request<T>(path);
    if (net.slow) net.slow = false;
    cache.set(path, data);
    void keep(path, data);
    changed();
    return data;
  } catch (e) {
    if ((e as ApiError).status === 0 && (await copy(path))) changed();
    throw e;
  } finally {
    clearTimeout(waiting);
  }
}

/** Gets the copy from the phone, unless there is something newer. */
async function copy(path: string): Promise<boolean> {
  if (cache.has(path)) return false;
  const data = await recall(path);
  if (data !== undefined) copies.set(path, data);
  return data !== undefined;
}

/** Loads something for later, without showing it. */
export async function fetchCopy<T>(path: string): Promise<T> {
  const data = await request<T>(path);
  cache.set(path, data);
  await keep(path, data);
  return data;
}

/** Loads everything on the screen again. */
export const reloadShown = () => Promise.all([...active.keys()].map((f) => f()));

export async function save<T>(path: string, change: object, base_version: number): Promise<T> {
  if (net.offline) throw new ApiError(0, NEEDS);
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

/** `ms`: how long to wait, when Claude has to think first. */
export const send = <T = unknown>(path: string, body: object, ms?: number) => request<T>(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...(ms && { signal: AbortSignal.timeout(ms) }) });

/** Changes the plan, then loads what the page shows. */
export async function post<T = unknown>(path: string, body: object, reload: string[]): Promise<T> {
  try {
    return await send<T>(path, body);
  } finally {
    // Also after a refusal: then something newer is there to see.
    // The count of suggestions is on every page.
    if (!net.offline) await Promise.all([...new Set([...reload, ...([...active.values()].includes('suggestions') ? ['suggestions'] : [])])].map((p) => load(p).catch(() => {})));
  }
}

/** Set for a page that is drawn next to the one on the screen, such as tomorrow beside today. It shows what is known, and only asks the server for what is not. */
export const Beside = createContext(false);

export function useData<T>(path: string): { data?: T; error?: string } {
  const [, tick] = useState(0);
  const [error, setError] = useState<ApiError>();
  const beside = useContext(Beside);
  useEffect(() => {
    let live = true;
    const refresh = () =>
      load<T>(path).then(() => live && setError(undefined), (e: ApiError) => live && setError(e));
    const onChange = () => tick((n) => n + 1);
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    listeners.add(onChange);
    if (beside) {
      if (peek(path) === undefined) refresh();
      return () => { live = false; listeners.delete(onChange); };
    }
    document.addEventListener('visibilitychange', onVisible);
    active.set(refresh, path);
    refresh();
    return () => {
      live = false;
      listeners.delete(onChange);
      active.delete(refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path, beside]);
  const data = peek(path) as T | undefined;
  // Without internet the line on top already says it.
  return { data, error: error?.status !== 0 ? error?.message : data ? undefined : NO_PAGE };
}

/** Data that often belongs to the page as well. It is only loaded here when the page does not do it. Nothing without a path. */
export function useShared<T>(path: string): T | undefined {
  useChanges();
  useEffect(() => {
    if (!path) return;
    // Days and weeks beside each other ask for the same: then only the first of them loads it.
    const byPage = () => [...active].some(([f, p]) => p === path && !shared.has(f)) || [...active].find(([, p]) => p === path)?.[0] !== refresh;
    const refresh = async () => { if (!byPage()) await load<T>(path).catch(() => {}); };
    const onVisible = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    shared.add(refresh);
    active.set(refresh, path);
    if (!cache.has(path)) void refresh();
    return () => {
      active.delete(refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [path]);
  return peek(path) as T | undefined;
}

/** What was loaded before, without loading it. */
export function useCached<T>(path: string): T | undefined {
  useChanges();
  return peek(path) as T | undefined;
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
        if (live) setError((e as ApiError).status === 0 ? NO_PAGE : (e as Error).message);
      }
    })();
    return () => {
      live = false;
      listeners.delete(onChange);
    };
  }, [key]);
  const data: T[] = [];
  for (const path of paths) {
    const d = peek(path) as T | undefined;
    if (!d) break;
    data.push(d);
    if (done(d)) break;
  }
  return { data, error };
}

let loginExpired = false;

/** Draws again whenever something here changed. */
export function useChanges() {
  const [, tick] = useState(0);
  useEffect(() => {
    const onChange = () => tick((n) => n + 1);
    listeners.add(onChange);
    return () => void listeners.delete(onChange);
  }, []);
}
export function useLoginExpired(): boolean {
  useChanges();
  return loginExpired;
}
export function useNet(): { offline: boolean; slow: boolean } {
  useChanges();
  return net;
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
  // The page itself has to come from the internet, not from the phone. See sw.js.
  location.href = `${location.pathname}?login`;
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

/** State that survives closing the page, on this phone only. Give a function for a change that comes later, such as after saving: it gets what is there by then. */
export function useLocal<T extends object>(key: string, initial: T): [T, (v: T | ((now: T) => T)) => void] {
  const read = () => {
    try {
      return { ...initial, ...JSON.parse(localStorage.getItem(key) ?? '{}') } as T;
    } catch {
      return initial;
    }
  };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read() }));
  const value = state.key === key ? state.value : read();
  const now = useRef(value);
  now.current = value;
  return [value, (change) => {
    const v = typeof change === 'function' ? change(now.current) : change;
    now.current = v;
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
