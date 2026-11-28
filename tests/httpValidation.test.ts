import { describe, expect, it } from 'vitest';
import { HttpError, formatError, tagGeminiError } from '../server/httpErrors.ts';
import { LocalLlmBusyError } from '../server/localLlm.ts';
import {
  parseAiProvider,
  parseArray,
  parseAudioBase64,
  parseGeminiVoice,
  parsePageImages,
  parseRecord,
  parseSubjectHint,
  requireJsonObject,
} from '../server/httpValidation.ts';

const validPage = {
  pageIndex: 0,
  dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
  width: 100,
  height: 200,
};

describe('HTTP error classification', () => {
  it('maps malformed JSON to 400 and oversized bodies to 413', () => {
    expect(formatError(Object.assign(new Error('Unexpected token'), {
      status: 400,
      type: 'entity.parse.failed',
    }))).toEqual({ status: 400, message: 'リクエストのJSON形式が正しくありません。' });

    expect(formatError(Object.assign(new Error('request entity too large'), {
      status: 413,
      type: 'entity.too.large',
    }))).toEqual({ status: 413, message: 'リクエストが大きすぎます。' });
  });

  it('does not treat the word "accurate" as a rate limit error', () => {
    expect(formatError(new Error('accurate result failed')).status).toBe(500);
  });

  it('keeps the local LLM overload status visible to the client', () => {
    expect(formatError(new LocalLlmBusyError('待ちジョブが多すぎます。'))).toEqual({
      status: 429,
      message: '待ちジョブが多すぎます。',
    });
  });

  it('preserves explicit client-safe messages and hides unknown details', () => {
    expect(formatError(new HttpError(400, '入力が不正です。'))).toEqual({
      status: 400,
      message: '入力が不正です。',
    });
    expect(formatError(new Error('secret internal detail')).message).toBe(
      'サーバーエラーが発生しました。',
    );
  });

  it('turns Gemini key/auth failures into actionable 401 guidance without echoing SDK details', () => {
    const missing = new Error(
      'GEMINI_API_KEY が設定されていません。AI・音声設定から入力してください。',
    );
    tagGeminiError(missing);
    const missingResult = formatError(missing);
    expect(missingResult.status).toBe(401);
    expect(missingResult.message).toContain('AI・音声設定');

    const invalid = Object.assign(
      new Error('Gemini API key not valid. Please pass a valid API key.'),
      { status: 400 },
    );
    tagGeminiError(invalid);
    const invalidResult = formatError(invalid);
    expect(invalidResult.status).toBe(401);
    expect(invalidResult.message).not.toContain('not valid');
  });

  it('does not blame Gemini for unrelated 4xx errors that merely mention keys or 429', () => {
    const hfQuota = new Error('Hugging Face ボイス埋め込みの利用上限 (429) に達しました');
    expect(formatError(hfQuota)).toEqual({
      status: 429,
      message: 'リクエストが多すぎます。少し待ってから再試行してください。',
    });
    expect(formatError(hfQuota).message).not.toContain('Gemini');

    const diskError = Object.assign(new Error('local disk quota exceeded'), { status: 400 });
    expect(formatError(diskError)).toEqual({
      status: 400,
      message: 'リクエストを処理できませんでした。',
    });

    const forbidden = Object.assign(new Error('forbidden'), { status: 403 });
    expect(formatError(forbidden)).toEqual({
      status: 403,
      message: 'リクエストを処理できませんでした。',
    });

    const overloaded = Object.assign(new Error('worker saturated'), { status: 429 });
    expect(formatError(overloaded)).toEqual({
      status: 429,
      message: 'リクエストが多すぎます。少し待ってから再試行してください。',
    });
  });

  it('uses a neutral message for unknown 4xx statuses', () => {
    expect(formatError(Object.assign(new Error('model not found'), { status: 404 }))).toEqual({
      status: 404,
      message: 'リクエストを処理できませんでした。',
    });
  });
});

describe('request body validation', () => {
  it('rejects non-object JSON bodies', () => {
    expect(() => requireJsonObject('bad')).toThrow(HttpError);
    expect(() => requireJsonObject([])).toThrow(HttpError);
    expect(requireJsonObject({})).toEqual({});
  });

  it('validates enum-like fields instead of trusting casts', () => {
    expect(parseSubjectHint(undefined)).toBe('auto');
    expect(parseSubjectHint('english')).toBe('english');
    expect(() => parseSubjectHint('invalid')).toThrow(HttpError);
    expect(() => parseAiProvider('admin')).toThrow(HttpError);
    expect(() => parseGeminiVoice('Evil')).toThrow(HttpError);
  });

  it('validates page images before they reach the renderer', () => {
    expect(parsePageImages([validPage])).toHaveLength(1);
    expect(() => parsePageImages('nope')).toThrow(HttpError);
    expect(() => parsePageImages([{ ...validPage, dataUrl: 'javascript:alert(1)' }])).toThrow(
      HttpError,
    );
    expect(() => parsePageImages([{ ...validPage, width: 0 }])).toThrow(HttpError);
  });

  it('validates collections and audio payloads', () => {
    expect(parseArray(undefined, 'blocks', 100)).toEqual([]);
    expect(() => parseArray({}, 'questions', 100)).toThrow(HttpError);
    expect(parseRecord(undefined, 'userAnswers')).toEqual({});
    expect(() => parseRecord([], 'userAnswers')).toThrow(HttpError);
    expect(parseAudioBase64('AAAA')).toBe('AAAA');
    expect(() => parseAudioBase64('not base64!')).toThrow(HttpError);
  });
});
