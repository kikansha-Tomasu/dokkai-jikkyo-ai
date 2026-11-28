import { request, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_CHAT = '2';
process.env.RATE_LIMIT_HF_TTS_WARMUP = '2';
// Keep the fixed window stable for the whole test file (no wall-clock rollover).
process.env.RATE_LIMIT_WINDOW_MS = '600000';
delete process.env.DISABLE_API_RATE_LIMIT;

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

describe('HTTP rate limiting on mounted /api routes', () => {
  it('exposes limit headers and returns 429 with Retry-After after the limit', async () => {
    const responses: Response[] = [];
    for (let i = 0; i < 3; i += 1) {
      responses.push(
        await fetch(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({}),
        }),
      );
    }

    expect(responses[0].headers.get('x-ratelimit-limit')).toBe('2');
    expect(responses[0].headers.get('x-ratelimit-remaining')).toBe('1');
    expect(responses[1].headers.get('x-ratelimit-remaining')).toBe('0');
    expect(responses[0].status).toBe(400);
    expect(responses[1].status).toBe(400);

    expect(responses[2].status).toBe(429);
    expect(Number(responses[2].headers.get('retry-after'))).toBeGreaterThan(0);
    const body = (await responses[2].json()) as { error?: string; requestId?: string };
    expect(body.error).toContain('リクエストが多すぎます');
    expect(body.requestId).toBeTruthy();
  });

  it('shares one bucket for trailing-slash and case variants of the same route', async () => {
    for (const path of ['/api/chat/', '/API/chat', '/api/CHAT/']) {
      const res = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(429);
      expect(res.headers.get('x-ratelimit-limit')).toBe('2');
    }
  });

  it('counts malformed JSON bodies toward the rate limit', async () => {
    const responses: Response[] = [];
    for (let i = 0; i < 31; i += 1) {
      responses.push(
        await fetch(`${baseUrl}/api/tts/hf`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"broken":',
        }),
      );
    }
    expect(responses[0].status).toBe(400);
    expect(responses[0].headers.get('x-ratelimit-limit')).toBe('30');
    expect(responses[1].headers.get('x-ratelimit-remaining')).toBe('28');
    expect(responses[30].status).toBe(429);
  });

  it('rate-limits model warmup routes before they can start a model load', async () => {
    // Malformed JSON is rejected after the limiter, so the expensive warmup
    // handler is never reached while we verify the route's own budget.
    const responses: Response[] = [];
    for (let i = 0; i < 3; i += 1) {
      responses.push(
        await fetch(`${baseUrl}/api/tts/hf/warmup`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"broken":',
        }),
      );
    }
    expect(responses[0].headers.get('x-ratelimit-limit')).toBe('2');
    expect(responses[1].status).toBe(400);
    expect(responses[2].status).toBe(429);
    expect(Number(responses[2].headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('rejects unknown /api paths before parsing a large JSON body', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"broken":',
    });
    expect(res.status).toBe(404);
    // A body-parser error would have produced status 400 instead.
    expect(res.headers.get('x-ratelimit-limit')).toBeNull();
  });

  it('does not rate-limit an unconfigured route such as /api/health', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await fetch(`${baseUrl}/api/health`);
      expect(res.status).toBe(200);
      expect(res.headers.get('x-ratelimit-limit')).toBeNull();
    }
  });

  it('rejects a smuggled body on /api/health before any JSON parsing', async () => {
    const body = '{"broken":';
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        `${baseUrl}/api/health`,
        {
          method: 'GET',
          headers: {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
          },
        },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode ?? 0));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
    expect(status).toBe(413);
  });
});
