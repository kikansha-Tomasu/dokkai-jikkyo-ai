import type {
  AiProvider,
  DifficultyLevel,
  GeminiTtsVoice,
  HfTtsVoice,
  PageImageData,
  QuestionFormatPreference,
  StepPhase,
  Subject,
} from '../shared/types.ts';
import { HttpError } from './httpErrors.ts';

const SUBJECTS: readonly Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];
const DIFFICULTIES: readonly DifficultyLevel[] = [
  'kyotsu',
  'march_kankandoritsu',
  'sokei_kyutei',
  'todai_kyodai',
];
const FORMATS: readonly QuestionFormatPreference[] = ['choice', 'descriptive', 'mixed'];
const PROVIDERS: readonly AiProvider[] = ['local', 'gemini'];
const HF_VOICES: readonly HfTtsVoice[] = ['F1', 'F2', 'M1', 'M2'];
const GEMINI_VOICES: readonly GeminiTtsVoice[] = ['Zephyr', 'Kore', 'Puck', 'Sadaltager'];
const PHASES: readonly StepPhase[] = ['strategy', 'reading', 'solving', 'review'];

// express.json already caps the whole body at 35 MB; this per-page bound only
// rejects payloads that cannot be decoded into a usable image (~19 MB binary).
const MAX_IMAGE_DATA_URL_CHARS = 26_000_000;
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

function optionalEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
  field: string,
): T {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new HttpError(400, `${field} の値が不正です。`);
}

export function parseOptionalEnumValue<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
  fallback: T,
): T {
  return optionalEnum(value, allowed, fallback, field);
}

export function requireJsonObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'JSON オブジェクトを送信してください。');
  }
  return body as Record<string, unknown>;
}

export function parseSubject(value: unknown, fallback: Subject = 'modern_jp'): Subject {
  return optionalEnum(value, SUBJECTS, fallback, 'subject');
}

export function parseSubjectHint(value: unknown): Subject | 'auto' {
  return optionalEnum(value, ['auto', ...SUBJECTS], 'auto', 'subjectHint');
}

export function parseDifficulty(value: unknown): DifficultyLevel {
  return optionalEnum(value, DIFFICULTIES, 'kyotsu', 'difficulty');
}

export function parseFormat(value: unknown): QuestionFormatPreference {
  return optionalEnum(value, FORMATS, 'mixed', 'format');
}

export function parseAiProvider(value: unknown): AiProvider {
  return optionalEnum(value, PROVIDERS, 'local', 'aiProvider');
}

export function parseGeminiVoice(value: unknown): GeminiTtsVoice | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return optionalEnum(value, GEMINI_VOICES, GEMINI_VOICES[0], 'voice');
}

export function parseHfVoice(value: unknown): HfTtsVoice | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return optionalEnum(value, HF_VOICES, HF_VOICES[0], 'voice');
}

export function parseStepPhase(value: unknown): StepPhase | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return optionalEnum(value, PHASES, PHASES[0], 'phase');
}

export function parseOptionalString(
  value: unknown,
  field: string,
  maxLength: number,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new HttpError(400, `${field} は文字列で指定してください。`);
  if (value.length > maxLength) {
    throw new HttpError(400, `${field} が長すぎます（最大${maxLength}文字）。`);
  }
  return value;
}

export function parseOptionalNumber(
  value: unknown,
  field: string,
  min: number,
  max: number,
): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new HttpError(400, `${field} の値が不正です。`);
  }
  return value;
}

export function parseArray(value: unknown, field: string, maxItems: number): unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, `${field} は配列で指定してください。`);
  if (value.length > maxItems) {
    throw new HttpError(400, `${field} が多すぎます（最大${maxItems}件）。`);
  }
  return value;
}

export function parseRecord(
  value: unknown,
  field: string,
): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, `${field} はオブジェクトで指定してください。`);
  }
  return value as Record<string, unknown>;
}

export function parsePageImages(value: unknown): PageImageData[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw new HttpError(400, 'pageImages は配列で指定してください。');
  }
  if (value.length > 10) {
    throw new HttpError(400, 'ページ数は最大10ページまでです。');
  }

  return value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new HttpError(400, `pageImages[${index}] が不正です。`);
    }
    const page = entry as Record<string, unknown>;
    const dataUrl = page.dataUrl;
    if (
      typeof dataUrl !== 'string' ||
      dataUrl.length > MAX_IMAGE_DATA_URL_CHARS ||
      !/^data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]+$/.test(dataUrl)
    ) {
      throw new HttpError(400, `pageImages[${index}].dataUrl が不正です。`);
    }
    if (
      typeof page.pageIndex !== 'number' ||
      !Number.isFinite(page.pageIndex) ||
      page.pageIndex < 0
    ) {
      throw new HttpError(400, `pageImages[${index}].pageIndex が不正です。`);
    }
    if (
      typeof page.width !== 'number' ||
      !Number.isFinite(page.width) ||
      page.width <= 0 ||
      typeof page.height !== 'number' ||
      !Number.isFinite(page.height) ||
      page.height <= 0
    ) {
      throw new HttpError(400, `pageImages[${index}] のサイズが不正です。`);
    }
    return page as unknown as PageImageData;
  });
}

export function parseAudioBase64(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, '音声データが空です。');
  }
  const compact = value.replace(/\s/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new HttpError(400, '音声データの形式が不正です。');
  }
  if (Buffer.from(compact, 'base64').byteLength > MAX_AUDIO_BYTES) {
    throw new HttpError(400, '音声データが大きすぎます（最大10MB）。');
  }
  return compact;
}
