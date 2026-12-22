// Decides who is asking. Used on Cloudflare only. A missing setting always means: refused.
import { verifyWithJwks } from 'hono/jwt';

export type AuthSettings = {
  /** Address of the Cloudflare login service, and the id of this app there. */
  TEAM?: string;
  AUD?: string;
  /** Email addresses that may log in, comma-separated. */
  OWNERS?: string;
  /** Fingerprints (SHA-256) of the two keys for the connector. */
  CLAUDE_KEY_SHA256?: string;
  MAC_KEY_SHA256?: string;
  /** Address ranges Claude's key works from, comma-separated. */
  CLAUDE_FROM?: string;
};
export type Who = 'owner' | 'claude' | 'mac';

/** The keys open only /mcp, the login opens everything else. */
export async function whoIs(req: Request, env: AuthSettings): Promise<Who | null> {
  return new URL(req.url).pathname === '/mcp' ? keyHolder(req, env) : loggedIn(req, env);
}

async function keyHolder(req: Request, env: AuthSettings): Promise<Who | null> {
  const sent = req.headers.get('authorization') ?? '';
  const key = sent.match(/^Bearer (\S+)$/i)?.[1];
  if (!key) {
    // Only the form, never the value.
    if (sent) console.warn('Key refused, unexpected form:', sent.split(/\s/).map((p) => (/^(bearer|basic)$/i.test(p) ? p : `${p.length} characters`)).join(' + '));
    return null;
  }
  const print = await fingerprint(key);
  if (env.MAC_KEY_SHA256 && print === env.MAC_KEY_SHA256) return 'mac';
  if (!env.CLAUDE_KEY_SHA256 || print !== env.CLAUDE_KEY_SHA256) {
    console.warn(`Key refused: ${key.length} characters, fingerprint ${print.slice(0, 8)}, Claude's is ${env.CLAUDE_KEY_SHA256?.slice(0, 8) ?? 'not set'}`);
    return null;
  }
  const from = req.headers.get('cf-connecting-ip') ?? '';
  if (list(env.CLAUDE_FROM).some((range) => inRange(from, range))) return 'claude';
  console.warn('Right key for Claude, but from an address that is not Anthropic\'s:', from);
  return null;
}

async function loggedIn(req: Request, env: AuthSettings): Promise<Who | null> {
  const token = req.headers.get('cf-access-jwt-assertion');
  if (!token || !env.TEAM || !env.AUD) return null;
  try {
    const login = await verifyWithJwks(token, {
      jwks_uri: `${env.TEAM}/cdn-cgi/access/certs`,
      allowedAlgorithms: ['RS256'],
      verification: { iss: env.TEAM, aud: env.AUD },
    }, { cf: { cacheTtl: 300 } } as RequestInit);
    const email = typeof login.email === 'string' ? login.email.toLowerCase() : '';
    return email && list(env.OWNERS).includes(email) ? 'owner' : null;
  } catch (e) {
    console.warn('Login refused:', (e as Error).name);
    return null;
  }
}

export async function fingerprint(key: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** IPv4 only, e.g. inRange('10.0.0.7', '10.0.0.0/8'). */
export function inRange(address: string, range: string): boolean {
  const [base = '', bits = '32'] = range.split('/');
  const a = toNumber(address);
  const b = toNumber(base);
  const size = 2 ** (32 - Number(bits));
  return a !== null && b !== null && size >= 1 && Math.floor(a / size) === Math.floor(b / size);
}

function toNumber(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) < 256)) return null;
  return parts.reduce((n, p) => n * 256 + Number(p), 0);
}

const list = (s = '') => s.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
