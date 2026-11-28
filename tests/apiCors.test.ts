import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.DISABLE_API_RATE_LIMIT = '1';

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

describe('CORS and request-ID boundaries', () => {
  it('rejects unknown origins in development instead of reflecting them', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const body = (await res.json()) as { error?: string; requestId?: string };
    expect(body.error).toBeTruthy();
    expect(body.requestId).toBeTruthy();
  });

  it('allows local dev origins including Vite fallback ports', async () => {
    for (const origin of [
      'http://127.0.0.1:5173',
      'http://localhost:4173',
      'http://localhost:5174',
      'http://127.0.0.1:4174',
      'http://[::1]:5173',
    ]) {
      const res = await fetch(`${baseUrl}/api/health`, { headers: { origin } });
      expect(res.status).toBe(200);
      expect(res.headers.get('access-control-allow-origin')).toBe(origin);
    }
  });

  it('rejects lookalike origins that merely start with localhost', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { origin: 'http://localhost.evil.example:5173' },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('replaces malformed client request IDs with a generated one', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { 'x-request-id': 'bad id with junk' },
    });
    const id = res.headers.get('x-request-id') ?? '';
    expect(id).not.toContain('bad id');
    expect(id).toMatch(/^[A-Za-z0-9._~-]{1,64}$/);
  });

  it('returns a requestId in 404 JSON bodies', async () => {
    const res = await fetch(`${baseUrl}/api/nope`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error?: string; requestId?: string };
    expect(body.requestId).toBeTruthy();
    expect(res.headers.get('x-request-id')).toBe(body.requestId);
  });
});
