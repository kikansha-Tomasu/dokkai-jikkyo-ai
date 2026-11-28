import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// A deployment that forgets NODE_ENV must not silently get development CORS.
// API_SKIP_DOTENV keeps a developer's .env.local from restoring dev values.
delete process.env.NODE_ENV;
process.env.API_SKIP_DOTENV = '1';
process.env.API_NO_LISTEN = '1';
process.env.CORS_ORIGINS = '';
process.env.TRUST_PROXY = 'true';
process.env.RATE_LIMIT_TTS = '1';
process.env.RATE_LIMIT_WINDOW_MS = '600000';
process.env.DISABLE_API_RATE_LIMIT = '0';

const { app, isProductionEnv } = await import('../server/index.ts');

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

describe('secure defaults when NODE_ENV is missing', () => {
  it('treats an unset NODE_ENV as production', () => {
    expect(process.env.NODE_ENV).toBeUndefined();
    expect(isProductionEnv(process.env.NODE_ENV)).toBe(true);
  });

  it('rejects the development loopback origin', async () => {
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:4173']) {
      const res = await fetch(`${baseUrl}/api/health`, { headers: { origin } });
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('still serves requests without an Origin header', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
  });

  it('refuses to trust spoofed X-Forwarded-For for rate limiting', async () => {
    const send = (ip: string) =>
      fetch(`${baseUrl}/api/tts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({}),
      });
    expect((await send('1.1.1.1')).status).toBe(400);
    expect((await send('2.2.2.2')).status).toBe(429);
  });
});
