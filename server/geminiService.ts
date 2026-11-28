import { GoogleGenAI, type GoogleGenAIInteraction } from '@google/genai';
import { ensureAllChoicesMarked } from '../shared/choiceMarking.ts';
import { HttpError, tagGeminiError } from './httpErrors.ts';
import {
  ANALYZE_RESPONSE_SCHEMA,
  CHAT_RESPONSE_SCHEMA,
  GENERATE_EXAM_RESPONSE_SCHEMA,
  GRADE_AND_COMMENTARY_RESPONSE_SCHEMA,
} from '../shared/schema.ts';
import type {
  CommentaryStep,
  DifficultyLevel,
  ExamQuestion,
  ExamSession,
  GeminiLiveModelId,
  GeminiModelId,
  GeminiTtsVoice,
  GeneratedExamDraft,
  PageImageData,
  PassageBlock,
  QuestionFormatPreference,
  QuestionGrade,
  ReadingMap,
  Subject,
} from '../shared/types.ts';
import {
  normalizeAnalyzedSession,
  normalizeGeneratedDraft,
  normalizeGrades,
  normalizeReadingMap,
  normalizeSteps,
  safeParseJson,
} from './normalizer.ts';
import {
  buildAnalyzeSystemPrompt,
  buildGenerateExamSystemPrompt,
  buildGradeAndCommentarySystemPrompt,
  buildTutorChatSystemPrompt,
  serializeExamForGradingPrompt,
} from './prompts.ts';

const ALLOWED_MODELS = new Set<GeminiModelId>([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
]);

export function resolveModel(requested?: string): GeminiModelId {
  const candidate = (requested || process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim() as GeminiModelId;
  return ALLOWED_MODELS.has(candidate) ? candidate : 'gemini-4-hydrogen';
}

function createClient(apiKey: string): GoogleGenAI {
  if (!apiKey || !apiKey.trim()) {
    throw new HttpError(
      401,
      'GEMINI_API_KEY が設定されていません。画面右上の「AI・音声設定」からAPIキーを入力してください。',
    );
  }
  return new GoogleGenAI({ apiKey: apiKey.trim() });
}

/** Tag SDK failures so only Gemini-originated 4xx errors get Gemini guidance. */
async function createTaggedInteraction(
  client: GoogleGenAI,
  params: Parameters<GoogleGenAI['interactions']['create']>[0],
): Promise<GoogleGenAIInteraction> {
  try {
    // All callers use structured text/audio responses, never streaming.
    return (await client.interactions.create(params)) as GoogleGenAIInteraction;
  } catch (err) {
    tagGeminiError(err);
    throw err;
  }
}

async function createTaggedAuthToken(
  client: GoogleGenAI,
  params: Parameters<GoogleGenAI['authTokens']['create']>[0],
): Promise<Awaited<ReturnType<GoogleGenAI['authTokens']['create']>>> {
  try {
    return await client.authTokens.create(params);
  } catch (err) {
    tagGeminiError(err);
    throw err;
  }
}

function stripDataUrlPrefix(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (match) {
    return { mimeType: match[1], base64: match[2].replace(/\s+/g, '') };
  }
  return { mimeType: 'image/png', base64: dataUrl.replace(/\s+/g, '') };
}

export async function analyzeUploadedExam(params: {
  apiKey: string;
  model?: string;
  subjectHint: Subject | 'auto';
  pageImages?: PageImageData[];
  rawText?: string;
  userFocusNote?: string;
}): Promise<ExamSession> {
  const model = resolveModel(params.model);
  const client = createClient(params.apiKey);
  const hasImages = Boolean(params.pageImages && params.pageImages.length > 0);
  const systemInstruction = buildAnalyzeSystemPrompt(params.subjectHint, hasImages);

  const inputParts: Array<Record<string, unknown>> = [];

  if (hasImages && params.pageImages) {
    inputParts.push({
      type: 'text',
      text: `以下は大学入試問題のページ画像（計${params.pageImages.length}ページ、pageIndexは 0〜${params.pageImages.length - 1}）です。文字起こし・設問構造化と同時に、各ページ画像上の正確な box_2d [ymin, xmin, ymax, xmax] (0〜1000正規化) を用いて思考順の読解・解答実況ステップを生成してください。${params.userFocusNote ? `\n受験生からの補足メモ: ${params.userFocusNote}` : ''}`,
    });

    for (const page of params.pageImages) {
      const { mimeType, base64 } = stripDataUrlPrefix(page.dataUrl);
      inputParts.push({
        type: 'text',
        text: `--- Page ${page.pageIndex} (${page.width}x${page.height}) ---`,
      });
      inputParts.push({
        type: 'image',
        data: base64,
        mime_type: mimeType,
      });
    }
  } else {
    inputParts.push({
      type: 'text',
      text: `以下の入試問題テキストを段落(p1, p2...)と設問(q1, q2...)に構造化し、受験トップ講師の思考順で記号を付けながら読解・解答実況を生成してください。${params.userFocusNote ? `\n受験生からの補足メモ: ${params.userFocusNote}` : ''}\n\n=== 入力問題 ===\n${params.rawText ?? ''}`,
    });
  }

  const interaction = await createTaggedInteraction(client, {
    model,
    system_instruction: systemInstruction,
    input: inputParts as never,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: ANALYZE_RESPONSE_SCHEMA,
    },
  });

  const outputText = interaction.output_text;
  if (!outputText) {
    throw new Error('AIから解析結果が返りませんでした。画像の鮮明さや内容を確認して再試行してください。');
  }

  const parsed = safeParseJson<Record<string, unknown>>(outputText);
  return normalizeAnalyzedSession(parsed, {
    subjectHint: params.subjectHint,
    pageImages: params.pageImages,
    usedModel: model,
  });
}

export async function generateOriginalExam(params: {
  apiKey: string;
  model?: string;
  subject: Subject;
  difficulty: DifficultyLevel;
  format: QuestionFormatPreference;
  topic?: string;
}): Promise<GeneratedExamDraft> {
  const model = resolveModel(params.model);
  const client = createClient(params.apiKey);
  const systemInstruction = buildGenerateExamSystemPrompt(
    params.subject,
    params.difficulty,
    params.format,
    params.topic,
  );

  const interaction = await createTaggedInteraction(client, {
    model,
    system_instruction: systemInstruction,
    input: `大学入試本番レベルの高品質なオリジナル問題を1題作成してください。テーマ希望: ${params.topic?.trim() || '入試頻出の良問テーマ'}`,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: GENERATE_EXAM_RESPONSE_SCHEMA,
    },
  });

  const outputText = interaction.output_text;
  if (!outputText) {
    throw new Error('AIから問題データが返りませんでした。もう一度お試しください。');
  }

  const parsed = safeParseJson<Record<string, unknown>>(outputText);
  return normalizeGeneratedDraft(parsed, {
    subject: params.subject,
    difficulty: params.difficulty,
    usedModel: model,
  });
}

export async function gradeAndGenerateCommentary(params: {
  apiKey: string;
  model?: string;
  subject: Subject;
  title: string;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  userAnswers: Record<string, string>;
}): Promise<{
  grades: QuestionGrade[];
  overallDiagnosis: string;
  steps: CommentaryStep[];
  readingMap: ReadingMap;
  usedModel: GeminiModelId;
}> {
  const model = resolveModel(params.model);
  const client = createClient(params.apiKey);
  const systemInstruction = buildGradeAndCommentarySystemPrompt(params.subject);
  const promptBody = serializeExamForGradingPrompt(
    params.title,
    params.blocks,
    params.questions,
    params.userAnswers,
  );

  const interaction = await createTaggedInteraction(client, {
    model,
    system_instruction: systemInstruction,
    input: promptBody,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: GRADE_AND_COMMENTARY_RESPONSE_SCHEMA,
    },
  });

  const outputText = interaction.output_text;
  if (!outputText) {
    throw new Error('AIから採点・実況解説データが返りませんでした。もう一度お試しください。');
  }

  const parsed = safeParseJson<Record<string, unknown>>(outputText);
  return {
    grades: normalizeGrades(parsed.grades, params.questions),
    overallDiagnosis:
      typeof parsed.overallDiagnosis === 'string'
        ? parsed.overallDiagnosis
        : 'お疲れさまでした！本文への記号付けと根拠確認の流れを実況リプレイで復習しましょう。',
    steps: ensureAllChoicesMarked(params.questions, normalizeSteps(parsed.steps, 0)),
    readingMap: normalizeReadingMap(parsed.readingMap),
    usedModel: model,
  };
}

const ALLOWED_VOICES = new Set<GeminiTtsVoice>(['Zephyr', 'Kore', 'Puck', 'Sadaltager']);

export async function askTutorChat(params: {
  apiKey: string;
  model?: string;
  subject: Subject;
  sessionContextText: string;
  question: string;
  currentStepNumber?: number;
  previousInteractionId?: string;
}): Promise<{
  reply: string;
  citedStepNumber?: number;
  citedQuote?: string;
  followUpSuggestions: string[];
  interactionId?: string;
}> {
  const model = resolveModel(params.model);
  const client = createClient(params.apiKey);
  const systemInstruction = buildTutorChatSystemPrompt(params.subject);

  const userInput = params.previousInteractionId
    ? `【現在見ているステップ: STEP ${params.currentStepNumber ?? 1}】\n受験生の質問: ${params.question}`
    : `${params.sessionContextText}\n\n【現在見ているステップ: STEP ${params.currentStepNumber ?? 1}】\n受験生の質問: ${params.question}`;

  const interaction = await createTaggedInteraction(client, {
    model,
    system_instruction: systemInstruction,
    input: userInput,
    previous_interaction_id: params.previousInteractionId || undefined,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: CHAT_RESPONSE_SCHEMA,
    },
  });

  const outputText = interaction.output_text;
  if (!outputText) {
    throw new Error('AI講師からの応答を取得できませんでした。');
  }

  const parsed = safeParseJson<{
    reply?: string;
    citedStepNumber?: number;
    citedQuote?: string;
    followUpSuggestions?: string[];
  }>(outputText);

  return {
    reply: parsed.reply?.trim() || 'ご質問ありがとうございます。該当箇所をもう一度確認してみましょう。',
    citedStepNumber:
      typeof parsed.citedStepNumber === 'number' && Number.isFinite(parsed.citedStepNumber)
        ? Math.max(1, Math.round(parsed.citedStepNumber))
        : undefined,
    citedQuote: typeof parsed.citedQuote === 'string' && parsed.citedQuote.trim() ? parsed.citedQuote.trim() : undefined,
    followUpSuggestions: Array.isArray(parsed.followUpSuggestions)
      ? parsed.followUpSuggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 3)
      : [],
    interactionId: interaction.id,
  };
}

export async function synthesizeTutorSpeech(params: {
  apiKey: string;
  text: string;
  voice?: GeminiTtsVoice;
  style?: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const client = createClient(params.apiKey);
  const voice: GeminiTtsVoice =
    params.voice && ALLOWED_VOICES.has(params.voice) ? params.voice : 'Zephyr';

  const trimmed = params.text.trim().slice(0, 800);
  if (!trimmed) {
    throw new Error('読み上げテキストが空です。');
  }

  const interaction = await createTaggedInteraction(client, {
    model: 'gemini-3.8-flash-tts',
    input: [
      {
        type: 'user_input',
        content: [
          {
            type: 'text',
            text: trimmed,
            annotations: [
              {
                type: 'speech_metadata',
                style:
                  params.style ||
                  'clear, warm, energetic Japanese university entrance exam instructor speaking naturally',
              },
            ],
          },
        ],
      },
    ] as never,
    response_format: {
      type: 'audio',
      mime_type: 'audio/wav',
    },
    generation_config: {
      speech_config: [{ voice }],
    } as never,
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error('Gemini TTS から音声データが返りませんでした。');
  }

  return {
    audioBase64: audio.data,
    mimeType: audio.mime_type || 'audio/wav',
  };
}

const ALLOWED_LIVE_MODELS = new Set<GeminiLiveModelId>([
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
]);

export function resolveLiveModel(requested?: string): GeminiLiveModelId {
  const candidate = (requested || 'gemini-3.8-live').trim() as GeminiLiveModelId;
  return ALLOWED_LIVE_MODELS.has(candidate) ? candidate : 'gemini-3.8-live';
}

/**
 * Provisions a short-lived Ephemeral Token via Gemini v1beta authTokens.create
 * so the browser can connect directly over WebSocket to Gemini 3.8 Live without
 * exposing a server-stored API key in client-side code.
 */
export async function createLiveEphemeralToken(params: {
  apiKey: string;
  liveModel?: string;
}): Promise<{
  token: string;
  expireTime: string;
  model: GeminiLiveModelId;
}> {
  if (!params.apiKey || !params.apiKey.trim()) {
    throw new HttpError(
      401,
      'GEMINI_API_KEY が未設定です。AI・音声設定からAPIキーを入力してください。',
    );
  }

  const model = resolveLiveModel(params.liveModel);
  const client = new GoogleGenAI({
    apiKey: params.apiKey.trim(),
    apiVersion: 'v1beta',
  });

  const expireTime = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  const newSessionExpireTime = new Date(Date.now() + 2 * 60 * 1000).toISOString();

  const authToken = await createTaggedAuthToken(client, {
    config: {
      uses: 1,
      expireTime,
      newSessionExpireTime,
    },
  });

  if (!authToken?.name) {
    throw new Error('Gemini Live エフェメラルトークンの発行に失敗しました。');
  }

  return {
    token: authToken.name,
    expireTime,
    model,
  };
}
