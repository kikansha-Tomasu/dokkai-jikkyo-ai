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

function postJson(path: string, body: unknown): Promise<Response> {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('API route boundary validation', () => {
  it('returns 400 for malformed JSON instead of a raw 500', async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"question":',
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('JSON');
  });

  it('returns 413 for an oversized body instead of a raw 500', async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question: 'x'.repeat(36 * 1024 * 1024) }),
    });
    expect(res.status).toBe(413);
  });

  it('rejects non-JSON content types with 400 rather than crashing', async () => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'question=hello',
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('JSON');
  });

  it('validates analyze inputs before they reach the AI worker', async () => {
    const invalidSubject = await postJson('/api/analyze', {
      subjectHint: 'admin',
      rawText: '問題文',
    });
    expect(invalidSubject.status).toBe(400);

    const invalidPage = await postJson('/api/analyze', {
      pageImages: [{ pageIndex: 0, dataUrl: 'javascript:alert(1)', width: 10, height: 10 }],
    });
    expect(invalidPage.status).toBe(400);
  });

  it('validates enums and array shapes on generation and grading routes', async () => {
    const invalidSubject = await postJson('/api/generate-exam', { subject: 'admin' });
    expect(invalidSubject.status).toBe(400);

    const invalidBlocks = await postJson('/api/grade-and-commentary', {
      subject: 'modern_jp',
      blocks: 'not-an-array',
    });
    expect(invalidBlocks.status).toBe(400);
  });

  it('validates audio payloads before invoking the STT worker', async () => {
    const res = await postJson('/api/stt/local', { audioBase64: '!!!not-base64!!!' });
    expect(res.status).toBe(400);
  });

  it('exposes dependency status and a readiness endpoint', async () => {
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    expect(health.ok).toBe(true);
    expect(health.status).toBe('ok');
    expect(health).toHaveProperty('degradedDependencies');
    expect(health).toHaveProperty('localSttError');
    expect(health).toHaveProperty('hfTtsError');
    expect(health).toHaveProperty('timestamp');

    const ready = await fetch(`${baseUrl}/api/ready`);
    expect(ready.status).toBe(200);
    expect((await ready.json()).ready).toBe(true);
  });
});
