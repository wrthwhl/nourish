// The way to Claude, only where there is a key. The SDK is larger than the rest of the app and the app starts often, so it is loaded on first use.
import type { Client } from './ask.ts';

export type ClaudeSettings = { ANTHROPIC_API_KEY?: string; /** Only for tests and the demo. */ ANTHROPIC_BASE_URL?: string };

export function claude({ ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL }: ClaudeSettings): Client | null {
  if (!apiKey) return null;
  // Asks tries again itself: the SDK would also do it after a paid answer got lost.
  const sdk = async () => new (await import('@anthropic-ai/sdk')).default({ apiKey, baseURL: ANTHROPIC_BASE_URL || 'https://api.anthropic.com', maxRetries: 0 });
  let client: ReturnType<typeof sdk> | undefined;
  const create = async (...args: Parameters<Client['beta']['messages']['create']>) => (await (client ??= sdk())).beta.messages.create(...args);
  return { beta: { messages: { create } } } as unknown as Client;
}

/** The status when Claude's side said no, undefined in it when there was no answer at all. null for any other error. */
export async function failed(e: unknown): Promise<{ status?: number } | null> {
  const { APIError } = await import('@anthropic-ai/sdk');
  return e instanceof APIError ? { status: e.status } : null;
}
