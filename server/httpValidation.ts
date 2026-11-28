import type {
  AiProvider,
  DifficultyLevel,
  ExamQuestion,
  GeminiTtsVoice,
  HfTtsVoice,
  PageImageData,
  PassageBlock,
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

function requiredString(
  value: unknown,
  field: string,
  maxLength: number,
  allowEmpty = true,
): string {
  if (typeof value !== 'string' || value.length > maxLength || (!allowEmpty && !value.trim())) {
    throw new HttpError(400, `${field} が不正です。`);
  }
  return value;
}

function optionalString(value: unknown, field: string, maxLength: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  return requiredString(value, field, maxLength);
}

function finiteNumber(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new HttpError(400, `${field} が不正です。`);
  }
  return value;
}

/**
 * The grading route serializes these arrays directly into prompts. Shallow
 * array checks used to let `null` or wrong-typed fields through and turn bad
 * client input into a 500, so validate the shape actually consumed there.
 */
export function parsePassageBlocks(value: unknown): PassageBlock[] {
  const raw = parseArray(value, 'blocks', 500);
  return raw.map((entry, index) => {
    const field = `blocks[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new HttpError(400, `${field} が不正です。`);
    }
    const block = entry as Record<string, unknown>;
    // Keep unknown fields intact: validation must not silently drop data that
    // other consumers (e.g. Kanbun rendering) may rely on.
    const parsed: PassageBlock = {
      ...(block as unknown as PassageBlock),
      id: requiredString(block.id, `${field}.id`, 200, false),
      text: requiredString(block.text, `${field}.text`, 100_000),
    };
    const label = optionalString(block.label, `${field}.label`, 500);
    if (label !== undefined) parsed.label = label;
    const readingAid = optionalString(block.readingAid, `${field}.readingAid`, 20_000);
    if (readingAid !== undefined) parsed.readingAid = readingAid;
    if (block.underlines !== undefined) {
      const underlines = parseArray(block.underlines, `${field}.underlines`, 200);
      parsed.underlines = underlines.map((item, underlineIndex) => {
        const itemField = `${field}.underlines[${underlineIndex}]`;
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          throw new HttpError(400, `${itemField} が不正です。`);
        }
        const underline = item as Record<string, unknown>;
        return {
          label: requiredString(underline.label, `${itemField}.label`, 500, false),
          quote: requiredString(underline.quote, `${itemField}.quote`, 5_000, false),
        };
      });
    }
    return parsed;
  });
}

export function parseExamQuestions(value: unknown): ExamQuestion[] {
  const raw = parseArray(value, 'questions', 200);
  return raw.map((entry, index) => {
    const field = `questions[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new HttpError(400, `${field} が不正です。`);
    }
    const q = entry as Record<string, unknown>;
    if (q.type !== 'choice' && q.type !== 'descriptive') {
      throw new HttpError(400, `${field}.type が不正です。`);
    }
    const parsed: ExamQuestion = {
      ...(q as unknown as ExamQuestion),
      id: requiredString(q.id, `${field}.id`, 200, false),
      numberLabel: requiredString(q.numberLabel, `${field}.numberLabel`, 200, false),
      type: q.type,
      prompt: requiredString(q.prompt, `${field}.prompt`, 30_000),
      points: finiteNumber(q.points, `${field}.points`, 0, 1000),
      modelAnswer: requiredString(q.modelAnswer, `${field}.modelAnswer`, 30_000),
      explanationSummary: requiredString(q.explanationSummary, `${field}.explanationSummary`, 30_000),
    };
    const maxChars = q.maxChars === undefined || q.maxChars === null
      ? undefined
      : finiteNumber(q.maxChars, `${field}.maxChars`, 0, 100_000);
    if (maxChars !== undefined) parsed.maxChars = maxChars;
    const correctChoiceId = optionalString(q.correctChoiceId, `${field}.correctChoiceId`, 200);
    if (correctChoiceId !== undefined) parsed.correctChoiceId = correctChoiceId;
    if (q.choices !== undefined) {
      parsed.choices = parseArray(q.choices, `${field}.choices`, 20).map((choice, choiceIndex) => {
        const choiceField = `${field}.choices[${choiceIndex}]`;
        if (!choice || typeof choice !== 'object' || Array.isArray(choice)) {
          throw new HttpError(400, `${choiceField} が不正です。`);
        }
        const c = choice as Record<string, unknown>;
        return {
          id: requiredString(c.id, `${choiceField}.id`, 200, false),
          label: requiredString(c.label, `${choiceField}.label`, 500),
          text: requiredString(c.text, `${choiceField}.text`, 10_000),
        };
      });
    }
    if (q.choiceBreakdowns !== undefined) {
      parsed.choiceBreakdowns = parseArray(q.choiceBreakdowns, `${field}.choiceBreakdowns`, 20).map(
        (breakdown, breakdownIndex) => {
          const bdField = `${field}.choiceBreakdowns[${breakdownIndex}]`;
          if (!breakdown || typeof breakdown !== 'object' || Array.isArray(breakdown)) {
            throw new HttpError(400, `${bdField} が不正です。`);
          }
          const b = breakdown as Record<string, unknown>;
          const verdict = b.verdict === 'correct' ? 'correct' : 'wrong';
          return {
            choiceId: requiredString(b.choiceId, `${bdField}.choiceId`, 200, false),
            verdict,
            reason: requiredString(b.reason, `${bdField}.reason`, 10_000),
          };
        },
      );
    }
    if (q.scoringRubric !== undefined) {
      parsed.scoringRubric = parseArray(q.scoringRubric, `${field}.scoringRubric`, 50).map(
        (rubric, rubricIndex) => {
          const rubricField = `${field}.scoringRubric[${rubricIndex}]`;
          if (!rubric || typeof rubric !== 'object' || Array.isArray(rubric)) {
            throw new HttpError(400, `${rubricField} が不正です。`);
          }
          const r = rubric as Record<string, unknown>;
          return {
            point: requiredString(r.point, `${rubricField}.point`, 1_000, false),
            weight: finiteNumber(r.weight, `${rubricField}.weight`, 0, 1000),
          };
        },
      );
    }
    return parsed;
  });
}

export function parseUserAnswers(value: unknown): Record<string, string> {
  const raw = parseRecord(value, 'userAnswers');
  const entries = Object.entries(raw);
  if (entries.length > 500) {
    throw new HttpError(400, 'userAnswers が多すぎます。');
  }
  const answers: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [key, answer] of entries) {
    if (
      key.length > 200 ||
      typeof answer !== 'string' ||
      answer.length > 30_000 ||
      key === '__proto__' ||
      key === 'constructor' ||
      key === 'prototype'
    ) {
      throw new HttpError(400, `userAnswers.${key} が不正です。`);
    }
    answers[key] = answer;
  }
  return answers;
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
      !/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\r\n]+$/i.test(dataUrl)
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
    return {
      pageIndex: Math.floor(page.pageIndex),
      dataUrl,
      width: page.width,
      height: page.height,
    };
  });
}

const MAX_AUDIO_BASE64_CHARS = Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 4;

export function parseAudioBase64(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HttpError(400, '音声データが空です。');
  }
  const compact = value.replace(/\s/g, '');
  if (compact.length > MAX_AUDIO_BASE64_CHARS) {
    throw new HttpError(400, '音声データが大きすぎます（最大10MB）。');
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    throw new HttpError(400, '音声データの形式が不正です。');
  }
  if (Buffer.from(compact, 'base64').byteLength > MAX_AUDIO_BYTES) {
    throw new HttpError(400, '音声データが大きすぎます（最大10MB）。');
  }
  return compact;
}
