import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

process.env.NODE_ENV = 'production';
process.env.API_NO_LISTEN = '1';
process.env.CORS_ORIGINS = 'https://allowed.example';
process.env.TRUST_PROXY = 'not-a-proxy-config';
process.env.RATE_LIMIT_TTS = '1';
process.env.RATE_LIMIT_WINDOW_MS = '600000';
// Explicit '0' instead of delete: dotenv only fills missing keys and production
// mode still reads .env/.env.local, so a developer file must not disable the limiter.
process.env.DISABLE_API_RATE_LIMIT = '0';

const { app, isProductionEnv, isTestEnv, parseTrustProxy, resolveAllowedOrigins, resolveTrustProxy } =
  await import('../server/index.ts');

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

  it('normalizes NODE_ENV so casing or whitespace cannot bypass production guards', () => {
    expect(isProductionEnv('production')).toBe(true);
    expect(isProductionEnv('Production')).toBe(true);
    expect(isProductionEnv(' production ')).toBe(true);
    // Secure by default: missing/unknown values must never unlock dev CORS.
    expect(isProductionEnv(undefined)).toBe(true);
    expect(isProductionEnv('')).toBe(true);
    expect(isProductionEnv('staging')).toBe(true);
    expect(isProductionEnv('development')).toBe(false);
    expect(isProductionEnv('test')).toBe(false);
    expect(isTestEnv(' TEST ')).toBe(true);
    expect(resolveTrustProxy('true', 'Production')).toBe(false);
    expect(resolveAllowedOrigins('Production', undefined)).toEqual([]);
  });

  it('requires an allowlist and rejects spoofable proxy config when NODE_ENV is missing', () => {
    expect(resolveAllowedOrigins(undefined, undefined)).toEqual([]);
    expect(resolveAllowedOrigins('  ', 'http://localhost:5173')).toEqual([
      'http://localhost:5173',
    ]);
    expect(resolveTrustProxy('true', undefined)).toBe(false);
    expect(resolveTrustProxy('1', undefined)).toBe(1);
  });

  it('refuses to trust arbitrary X-Forwarded-For in production', () => {
    expect(resolveTrustProxy('true', 'production')).toBe(false);
    expect(resolveTrustProxy('1', 'production')).toBe(1);
    expect(resolveTrustProxy('203.0.113.5', 'production')).toBe('203.0.113.5');
    // Development can still opt into the permissive value for local debugging.
    expect(resolveTrustProxy('true', 'development')).toBe(true);
  });

  it('requires an explicit production CORS allowlist and ignores wildcards', () => {
    expect(resolveAllowedOrigins('production', undefined)).toEqual([]);
    expect(resolveAllowedOrigins('production', '')).toEqual([]);
    expect(resolveAllowedOrigins('production', '*, https://allowed.example, ftp://bad.example')).toEqual([
      'https://allowed.example',
    ]);
    expect(resolveAllowedOrigins('development', undefined)).toEqual([]);
  });

  it('normalizes configured origins to the serialized form browsers send', () => {
    expect(
      resolveAllowedOrigins(
        'production',
        'https://allowed.example/, HTTPS://ALLOWED.EXAMPLE, https://allowed.example:443',
      ),
    ).toEqual(['https://allowed.example']);

    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnLog = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveAllowedOrigins('production', 'https://user:secret@allowed.example')).toEqual([]);
    const logged = [...errorLog.mock.calls, ...warnLog.mock.calls].flat().join(' ');
    expect(logged).not.toContain('secret');
    errorLog.mockRestore();
    warnLog.mockRestore();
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
