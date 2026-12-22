// A stand-in for Cloudflare's login service: hands out its public key and makes logins to test with.
import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export type LoginService = Awaited<ReturnType<typeof loginService>>;

export async function loginService() {
  const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { publicKey, privateKey } = pair();
  const other = pair().privateKey;
  const keys = [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }];
  const server = createServer((req, res) => {
    res.statusCode = req.url === '/cdn-cgi/access/certs' ? 200 : 404;
    res.setHeader('content-type', 'application/json').end(JSON.stringify({ keys }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return {
    url,
    close: () => server.close(),
    token(changes: object = {}, { forged = false } = {}) {
      const now = Math.floor(Date.now() / 1000);
      const text = `${part({ alg: 'RS256', kid: 'k1', typ: 'JWT' })}.${part({ iss: url, aud: ['app'], email: 'me@example.com', iat: now, nbf: now, exp: now + 3600, ...changes })}`;
      return `${text}.${sign('sha256', Buffer.from(text), forged ? other : privateKey).toString('base64url')}`;
    },
  };
}
