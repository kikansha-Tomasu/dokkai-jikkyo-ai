import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'production';
process.env.API_NO_LISTEN = '1';
// Empty rather than deleted: dotenv only fills missing keys, so a developer
// .env.local must not silently restore an allowlist in a production test.
process.env.CORS_ORIGINS = '';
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

describe('production CORS fail-closed default', () => {
  it('rejects every cross-origin request when CORS_ORIGINS is missing', async () => {
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:4173', 'https://any.example']) {
      const res = await fetch(`${baseUrl}/api/health`, { headers: { origin } });
      expect(res.status).toBe(403);
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('rejects an Origin matching the API host when it is not allowlisted', async () => {
    // Browsers send Origin on same-origin POST/fetch too; a same-host UI behind
    // a reverse proxy must list its own origin in CORS_ORIGINS.
    const res = await fetch(`${baseUrl}/api/health`, { headers: { origin: baseUrl } });
    expect(res.status).toBe(403);
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('still serves requests without an Origin header (curl, server-to-server)', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
  });
});
