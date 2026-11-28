import { describe, expect, it } from 'vitest';
import { ApiError, formatApiError, parseApiResponse } from '../src/lib/api.ts';

describe('formatApiError', () => {
  it('keeps the server message and adds Retry-After for 429', () => {
    expect(formatApiError(new ApiError(429, 'アクセスが集中しています。', 12))).toBe(
      'アクセスが集中しています。（約12秒後に再試行できます）',
    );
  });

  it('keeps other server messages unchanged', () => {
    expect(formatApiError(new ApiError(401, 'Gemini API キーを確認してください。'))).toBe(
      'Gemini API キーを確認してください。',
    );
  });

  it('translates network failures into an actionable message', () => {
    expect(formatApiError(new TypeError('Failed to fetch'))).toContain('サーバーに接続できません');
  });

  it('does not blame the network for unrelated TypeErrors', () => {
    expect(formatApiError(new TypeError('Cannot read properties of undefined'))).toBe(
      'Cannot read properties of undefined',
    );
  });

  it('translates timeout errors into a Japanese message', () => {
    const err = new Error('signal timed out');
    err.name = 'TimeoutError';
    expect(formatApiError(err)).toContain('タイムアウト');
  });

  it('falls back safely for unknown throws', () => {
    expect(formatApiError(null)).toBe('予期しないエラーが発生しました。');
  });
});

describe('parseApiResponse', () => {
  it('preserves status and Retry-After on non-JSON error bodies', async () => {
    const res = new Response('<html>bad gateway</html>', {
      status: 429,
      headers: { 'content-type': 'text/html', 'retry-after': '7' },
    });
    await expect(parseApiResponse(res, '既定のエラー')).rejects.toMatchObject({
      name: 'ApiError',
      status: 429,
      message: '既定のエラー',
      retryAfterSec: 7,
    });
  });

  it('prefers the server error message when the body is JSON', async () => {
    const res = new Response(JSON.stringify({ error: 'サーバー側の明示エラー' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    });
    await expect(parseApiResponse(res, '既定のエラー')).rejects.toMatchObject({
      status: 400,
      message: 'サーバー側の明示エラー',
      retryAfterSec: undefined,
    });
  });

  it('returns parsed JSON without error fields on success', async () => {
    const res = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    await expect(parseApiResponse(res, 'x')).resolves.toEqual({ ok: true });
  });
});
