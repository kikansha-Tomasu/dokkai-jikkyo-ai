/** Explicit client-safe HTTP error. Messages are safe to expose. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export type ErrorInfo = { status: number; message: string };

const GEMINI_LIMIT_PATTERN = /(?:^|\D)429(?:\D|$)|quota|rate\s*limit|レート制限|利用上限/i;
const GEMINI_AUTH_PATTERN = /api[_\s-]?key|gemini_api_key|unauthenticated/i;
const GEMINI_AUTH_MESSAGE =
  'API キーが未設定または無効です。画面右上の「AI・音声設定」からAPIキーを確認してください。';
const UNKNOWN_CLIENT_ERROR_MESSAGE = 'リクエストを処理できませんでした。';

/**
 * Classifies errors without leaking internal messages to clients.
 * Known client errors keep their safe message; everything else becomes a
 * generic 500 and is logged separately by the route handler.
 */
export function formatError(
  err: unknown,
  fallbackMessage = 'サーバーエラーが発生しました。',
): ErrorInfo {
  if (err instanceof HttpError) {
    return { status: err.status, message: err.message };
  }

  const record = (err && typeof err === 'object' ? err : {}) as {
    status?: unknown;
    statusCode?: unknown;
    type?: unknown;
    name?: unknown;
    message?: unknown;
  };
  const rawStatus =
    typeof record.status === 'number'
      ? record.status
      : typeof record.statusCode === 'number'
        ? record.statusCode
        : undefined;
  const type = typeof record.type === 'string' ? record.type : '';
  const name = typeof record.name === 'string' ? record.name : '';
  const message = typeof record.message === 'string' ? record.message : String(err ?? '');

  if (name === 'LocalLlmBusyError') {
    return { status: 429, message };
  }
  // Known key/auth failures keep actionable guidance. Return a fixed message
  // so SDK internals are never echoed to the client.
  if (GEMINI_AUTH_PATTERN.test(message)) {
    return { status: 401, message: GEMINI_AUTH_MESSAGE };
  }
  if (rawStatus === 400 || type === 'entity.parse.failed') {
    return { status: 400, message: 'リクエストのJSON形式が正しくありません。' };
  }
  if (rawStatus === 413 || type === 'entity.too.large') {
    return { status: 413, message: 'リクエストが大きすぎます。' };
  }
  if (rawStatus === 401 || rawStatus === 403) {
    return { status: rawStatus, message: GEMINI_AUTH_MESSAGE };
  }
  if (rawStatus === 429 || GEMINI_LIMIT_PATTERN.test(message)) {
    return {
      status: 429,
      message: 'Gemini API の利用上限（レート制限）に達しました。少し待ってから再試行してください。',
    };
  }
  if (typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 500) {
    return { status: rawStatus, message: UNKNOWN_CLIENT_ERROR_MESSAGE };
  }
  return { status: 500, message: fallbackMessage };
}
