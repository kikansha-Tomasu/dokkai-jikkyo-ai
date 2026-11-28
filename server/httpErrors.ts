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
/** Only an explicit HTTP 429 status context is trustworthy for untagged upstream errors;
 *  bare numbers like "position 429" or words like "quota" appear in unrelated errors. */
const EXPLICIT_429_PATTERN =
  /(?:\b(?:(?:status(?:\s*code)?|http(?:\/\d(?:\.\d)?)?|error|upstream)\s*[:=]?\s*429|429\s+too\s+many\s+requests)\b|\(429\))/i;
const GEMINI_AUTH_PATTERN = /api[_\s-]?key|gemini_api_key|unauthenticated/i;
const GEMINI_SOURCE = Symbol('geminiSource');

/** Marks SDK errors at their source so unrelated 4xx errors are not blamed on Gemini. */
export function tagGeminiError(err: unknown): void {
  if (err && typeof err === 'object' && !('name' in err && err.name === 'HttpError')) {
    try {
      Object.defineProperty(err, GEMINI_SOURCE, { value: true });
    } catch {
      // Frozen errors cannot be tagged; they fall back to the neutral message.
    }
  }
}

function isGeminiError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as Record<symbol, unknown>)[GEMINI_SOURCE]);
}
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
  // Only errors originating from the Gemini SDK receive Gemini-specific
  // guidance. A local Hugging Face 429 or a disk error must not be blamed on
  // the user's Gemini API key.
  const fromGemini = isGeminiError(err);
  if (fromGemini && GEMINI_AUTH_PATTERN.test(message)) {
    return { status: 401, message: GEMINI_AUTH_MESSAGE };
  }
  if (type === 'entity.parse.failed') {
    return { status: 400, message: 'リクエストのJSON形式が正しくありません。' };
  }
  if (rawStatus === 413 || type === 'entity.too.large') {
    return { status: 413, message: 'リクエストが大きすぎます。' };
  }
  if (fromGemini && (rawStatus === 401 || rawStatus === 403)) {
    return { status: rawStatus, message: GEMINI_AUTH_MESSAGE };
  }
  if (fromGemini && (rawStatus === 429 || GEMINI_LIMIT_PATTERN.test(message))) {
    return {
      status: 429,
      message: 'Gemini API の利用上限（レート制限）に達しました。少し待ってから再試行してください。',
    };
  }
  if (rawStatus === 429 || EXPLICIT_429_PATTERN.test(message)) {
    return {
      status: 429,
      message: 'リクエストが多すぎます。少し待ってから再試行してください。',
    };
  }
  if (typeof rawStatus === 'number' && rawStatus >= 400 && rawStatus < 500) {
    return { status: rawStatus, message: UNKNOWN_CLIENT_ERROR_MESSAGE };
  }
  return { status: 500, message: fallbackMessage };
}
