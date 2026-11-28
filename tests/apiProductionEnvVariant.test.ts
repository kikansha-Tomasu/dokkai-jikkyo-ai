import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Hosting platforms may emit NODE_ENV with different casing/whitespace. The
// production guards must not silently fall back to the permissive dev path.
process.env.NODE_ENV = ' Production ';
process.env.API_NO_LISTEN = '1';
process.env.CORS_ORIGINS = '';
process.env.TRUST_PROXY = 'true';
process.env.RATE_LIMIT_TTS = '1';
process.env.RATE_LIMIT_WINDOW_MS = '600000';
process.env.DISABLE_API_RATE_LIMIT = '0';

const { app } = await import('../server/index.ts');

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

describe('production guards with a non-canonical NODE_ENV', () => {
  it('still rejects the development loopback origin', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { origin: 'http://localhost:5173' },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('does not trust spoofed X-Forwarded-For to evade the limiter', async () => {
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
