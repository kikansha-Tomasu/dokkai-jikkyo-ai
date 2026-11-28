import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'production';
process.env.API_NO_LISTEN = '1';
process.env.CORS_ORIGINS = 'https://allowed.example';
process.env.TRUST_PROXY = 'not-a-proxy-config';
process.env.RATE_LIMIT_TTS = '1';
process.env.RATE_LIMIT_WINDOW_MS = '600000';
// Explicit '0' instead of delete: dotenv only fills missing keys and production
// mode still reads .env/.env.local, so a developer file must not disable the limiter.
process.env.DISABLE_API_RATE_LIMIT = '0';

const { app, parseTrustProxy } = await import('../server/index.ts');

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
    server.once('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('failed to bind test server');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

describe('production API configuration', () => {
  it('parses trusted proxy hops, IPs and named ranges', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('203.0.113.5')).toBe('203.0.113.5');
    expect(parseTrustProxy('10.0.0.0/8')).toBe('10.0.0.0/8');
    expect(parseTrustProxy('not-a-proxy-config')).toBe(false);
  });

  it('allows only configured CORS origins', async () => {
    const allowed = await fetch(`${baseUrl}/api/health`, {
      headers: { origin: 'https://allowed.example' },
    });
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://allowed.example');

    const denied = await fetch(`${baseUrl}/api/health`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(denied.status).toBe(403);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('ignores an invalid TRUST_PROXY value and does not key buckets by X-Forwarded-For', async () => {
    const first = await fetch(`${baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '1.1.1.1' },
      body: JSON.stringify({}),
    });
    const second = await fetch(`${baseUrl}/api/tts`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '2.2.2.2' },
      body: JSON.stringify({}),
    });
    expect(first.status).toBe(400);
    expect(second.status).toBe(429);
  });
});
