import { createDemoGeneratedDraft, createDemoSession } from '@/data/demoExams.ts';
import { answerInDemoTutor, buildSessionTutorContext, type TutorAnswer } from '@/lib/demoTutor.ts';
import { apiUrl, isDemoOnlyStaticHost } from '@/lib/environment.ts';
import { gradeExamLocally } from '@/lib/grading.ts';
import type {
  AppSettings,
  CommentaryStep,
  DifficultyLevel,
  ExamQuestion,
  ExamSession,
  GeminiTtsVoice,
  GeneratedExamDraft,
  HfTtsVoice,
  PageImageData,
  PassageBlock,
  QuestionFormatPreference,
  QuestionGrade,
  ReadingMap,
  StepPhase,
  Subject,
} from '@shared/types.ts';

/** Carries HTTP status and retry hints through local fallbacks. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Single response contract for every endpoint: non-2xx becomes ApiError even
 * when the proxy returns HTML, and Retry-After survives to the UI.
 */
export async function parseApiResponse<T>(
  res: Response,
  fallbackMessage: string,
): Promise<T & { error?: string }> {
  let data: (T & { error?: string }) | null = null;
  try {
    data = (await res.json()) as T & { error?: string };
  } catch {
    // Non-JSON proxy responses must not surface as a raw SyntaxError.
  }
  if (!res.ok) {
    const retryAfter = Number(res.headers.get('retry-after'));
    throw new ApiError(
      res.status,
      data?.error || fallbackMessage,
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
    );
  }
  if (!data) throw new ApiError(res.status, fallbackMessage);
  return data;
}

/** Japanese, actionable text for error banners. */
export function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 429 && err.retryAfterSec) {
      return `${err.message}（約${err.retryAfterSec}秒後に再試行できます）`;
    }
    return err.message;
  }
  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) {
    return 'サーバーに接続できません。ネットワークとAPIサーバーの起動状態を確認してください。';
  }
  if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return 'サーバーからの応答がタイムアウトしました。時間をおいて再試行してください。';
  }
  if (err instanceof SyntaxError) {
    return 'サーバーから不正な応答を受信しました。時間をおいて再試行してください。';
  }
  return err instanceof Error && err.message ? err.message : '予期しないエラーが発生しました。';
}

export interface ServerHealth {
  /** True once the async /api/health check has settled (success or failure). */
  checked?: boolean;
  ok: boolean;
  hasServerApiKey: boolean;
  defaultModel: string;
  hasLocalAi?: boolean;
  localAiReady?: boolean;
  localLlmAvailable?: boolean;
  localLlmLoading?: boolean;
  /** Number of analysis jobs waiting for the single local GPU worker. */
  localLlmQueued?: number;
  /** Number of GPU jobs currently running (including this session's job). */
  localLlmActive?: number;
  localLlmError?: string | null;
  localLlmModel?: string;
  localLlmGpu?: string;
  localOcrAvailable?: boolean;
  localSttAvailable?: boolean;
  localSttReady?: boolean;
  localSttLoading?: boolean;
  localSttModel?: string;
  hasHuggingFaceTts?: boolean;
  hfTtsModel?: string;
  hfTtsReady?: boolean;
  hfTtsReadyVoices?: HfTtsVoice[];
}

/** Central guard: static demo builds never issue server requests. */
function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (isDemoOnlyStaticHost) {
    throw new ApiError(503, 'この GitHub Pages 版ではサーバー機能を利用できません。');
  }
  return fetch(apiUrl(path), init);
}

export async function checkServerHealth(): Promise<ServerHealth> {
  if (isDemoOnlyStaticHost) {
    return {
      checked: true,
      ok: false,
      hasServerApiKey: false,
      defaultModel: 'gemini-4-hydrogen',
    };
  }
  try {
    const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(5_000)
      : undefined;
    const res = await apiFetch('/api/health', signal ? { signal } : undefined);
    if (!res.ok) throw new Error('health check failed');
    return { ...(await res.json() as ServerHealth), checked: true };
  } catch {
    return {
      checked: true,
      ok: false,
      hasServerApiKey: false,
      defaultModel: 'gemini-4-hydrogen',
    };
  }
}

/** True when Gemini Cloud API is explicitly selected AND an API key is configured. */
export function shouldUseLiveApi(settings: AppSettings, health: ServerHealth): boolean {
  if (isDemoOnlyStaticHost) return false;
  if (settings.preferDemoMode) return false;
  if (settings.aiProvider !== 'gemini') return false;
  return Boolean(settings.apiKey.trim() || health.hasServerApiKey);
}

/**
 * True when backend AI (API-free Local AI by default, or optional Gemini API) should handle requests.
 * Works out-of-the-box with ZERO API key whenever the local server is running.
 */
export function shouldUseServerAi(settings: AppSettings, health: ServerHealth): boolean {
  if (isDemoOnlyStaticHost) return false;
  if (settings.preferDemoMode) return false;
  if (settings.aiProvider === 'gemini') {
    return Boolean(settings.apiKey.trim() || health.hasServerApiKey);
  }
  // While the async health check is still pending, try the real server. Falling
  // back to demo mode here would silently replace the user's own exam with fake data.
  if (health.checked === false) return true;
  return health.ok !== false;
}

function buildHeaders(settings: AppSettings, forceGeminiKey = false): HeadersInit {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if ((forceGeminiKey || settings.aiProvider === 'gemini') && settings.apiKey.trim()) {
    headers['x-gemini-api-key'] = settings.apiKey.trim();
  }
  return headers;
}

export async function analyzeExamRequest(params: {
  settings: AppSettings;
  health: ServerHealth;
  subjectHint: Subject | 'auto';
  pageImages?: PageImageData[];
  rawText?: string;
  userFocusNote?: string;
}): Promise<{ session: ExamSession; usedDemoFallback: boolean }> {
  if (!shouldUseServerAi(params.settings, params.health)) {
    const fallbackSubject: Subject =
      params.subjectHint === 'auto' ? 'modern_jp' : params.subjectHint;
    const demo = createDemoSession(fallbackSubject);
    if (params.pageImages && params.pageImages.length > 0) {
      demo.pageImages = params.pageImages;
    }
    return { session: demo, usedDemoFallback: true };
  }

  const res = await apiFetch('/api/analyze', {
    method: 'POST',
    headers: buildHeaders(params.settings),
    body: JSON.stringify({
      aiProvider: params.settings.aiProvider,
      subjectHint: params.subjectHint,
      pageImages: params.pageImages,
      rawText: params.rawText,
      userFocusNote: params.userFocusNote,
      model: params.settings.model,
    }),
  });

  const data = await parseApiResponse<{ session?: ExamSession }>(
    res,
    '問題の解析に失敗しました。',
  );
  if (!data.session) throw new ApiError(res.status, '問題の解析に失敗しました。');
  return { session: data.session, usedDemoFallback: false };
}

export async function generateExamRequest(params: {
  settings: AppSettings;
  health: ServerHealth;
  subject: Subject;
  difficulty: DifficultyLevel;
  format: QuestionFormatPreference;
  topic?: string;
}): Promise<{ draft: GeneratedExamDraft; usedDemoFallback: boolean }> {
  if (!shouldUseServerAi(params.settings, params.health)) {
    const draft = createDemoGeneratedDraft(
      params.subject,
      params.difficulty,
      params.format,
      params.topic,
    );
    return { draft, usedDemoFallback: true };
  }

  const res = await apiFetch('/api/generate-exam', {
    method: 'POST',
    headers: buildHeaders(params.settings),
    body: JSON.stringify({
      aiProvider: params.settings.aiProvider,
      subject: params.subject,
      difficulty: params.difficulty,
      format: params.format,
      topic: params.topic,
      model: params.settings.model,
    }),
  });

  const data = await parseApiResponse<{ draft?: GeneratedExamDraft }>(res, 'AI作問に失敗しました。');
  if (!data.draft) throw new ApiError(res.status, 'AI作問に失敗しました。');
  return { draft: data.draft, usedDemoFallback: false };
}

export async function gradeAndCommentaryRequest(params: {
  settings: AppSettings;
  health: ServerHealth;
  draft: GeneratedExamDraft;
  userAnswers: Record<string, string>;
}): Promise<{
  grades: QuestionGrade[];
  overallDiagnosis: string;
  steps: CommentaryStep[];
  readingMap: ReadingMap;
  usedModel: string;
}> {
  if (!shouldUseServerAi(params.settings, params.health) || params.draft.precomputedSteps) {
    const local = gradeExamLocally(params.draft.questions, params.userAnswers);
    const demoBase = createDemoSession(params.draft.subject);
    const baseSteps = params.draft.precomputedSteps ?? demoBase.steps;

    const personalizedSteps = baseSteps.map((step) => {
      if (step.phase !== 'solving' || !step.relatedQuestionId) return step;
      const g = local.grades.find((gr) => gr.questionId === step.relatedQuestionId);
      if (!g) return step;
      const prefix =
        g.status === 'correct'
          ? '【あなたの解答：見事正解！】'
          : g.status === 'partial'
            ? `【あなたの解答：部分点 ${g.earnedPoints}/${g.maxPoints}点】`
            : g.status === 'unanswered'
              ? '【あなたの解答：未回答】'
              : '【あなたの解答：惜しい！ここを要チェック】';
      return {
        ...step,
        monologue: `${prefix} ${step.monologue}`,
      };
    });

    return {
      grades: local.grades,
      overallDiagnosis: local.overallDiagnosis,
      steps: personalizedSteps,
      readingMap: params.draft.precomputedReadingMap ?? demoBase.readingMap,
      usedModel: params.draft.usedModel ?? 'ローカル採点＋実況解説',
    };
  }

  const res = await apiFetch('/api/grade-and-commentary', {
    method: 'POST',
    headers: buildHeaders(params.settings),
    body: JSON.stringify({
      aiProvider: params.settings.aiProvider,
      subject: params.draft.subject,
      title: params.draft.title,
      blocks: params.draft.blocks as PassageBlock[],
      questions: params.draft.questions as ExamQuestion[],
      userAnswers: params.userAnswers,
      model: params.settings.model,
    }),
  });

  const data = await parseApiResponse<{
    grades?: QuestionGrade[];
    overallDiagnosis?: string;
    steps?: CommentaryStep[];
    readingMap?: ReadingMap;
    usedModel?: string;
  }>(res, '採点と実況解説の生成に失敗しました。');

  if (!data.grades || !data.steps || !data.readingMap) {
    throw new ApiError(res.status, '採点と実況解説の生成に失敗しました。');
  }

  return {
    grades: data.grades,
    overallDiagnosis: data.overallDiagnosis ?? '',
    steps: data.steps,
    readingMap: data.readingMap,
    usedModel: data.usedModel ?? 'ローカルAI',
  };
}

export async function askTutorChatRequest(params: {
  settings: AppSettings;
  health: ServerHealth;
  session: ExamSession;
  question: string;
  currentStepIndex: number;
  previousInteractionId?: string;
}): Promise<TutorAnswer> {
  if (!shouldUseServerAi(params.settings, params.health)) {
    return answerInDemoTutor(params.session, params.question, params.currentStepIndex);
  }

  const currentStep = params.session.steps[params.currentStepIndex];
  try {
    const res = await apiFetch('/api/chat', {
      method: 'POST',
      headers: buildHeaders(params.settings),
      body: JSON.stringify({
        aiProvider: params.settings.aiProvider,
        subject: params.session.subject,
        sessionContextText: buildSessionTutorContext(params.session),
        question: params.question,
        currentStepNumber: currentStep?.stepNumber ?? 1,
        previousInteractionId: params.previousInteractionId,
        model: params.settings.model,
      }),
    });

    const data = await parseApiResponse<Partial<TutorAnswer>>(
      res,
      'AI講師への質問送信に失敗しました。',
    );
    if (!data.reply) {
      throw new ApiError(res.status, 'AI講師への質問送信に失敗しました。');
    }

    return {
      reply: data.reply,
      citedStepNumber: data.citedStepNumber,
      citedQuote: data.citedQuote,
      followUpSuggestions: data.followUpSuggestions ?? [],
      interactionId: data.interactionId,
    };
  } catch (err) {
    // Overload is actionable: never hide a 429 behind the offline tutor fallback.
    if (err instanceof ApiError && err.status === 429) throw err;
    // Graceful fallback to context-aware local rule tutor if local LLM isn't loaded yet
    if (params.settings.aiProvider !== 'gemini') {
      return answerInDemoTutor(params.session, params.question, params.currentStepIndex);
    }
    throw err;
  }
}

export async function fetchHuggingFaceTtsAudio(params: {
  text: string;
  voice?: HfTtsVoice;
  speed?: number;
  phase?: StepPhase;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  durationSec?: number;
  model?: string;
}> {
  const res = await apiFetch('/api/tts/hf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: params.text,
      voice: params.voice ?? 'F1',
      speed: params.speed ?? 1.03,
      phase: params.phase,
    }),
  });

  const data = await parseApiResponse<{
    audioBase64?: string;
    mimeType?: string;
    durationSec?: number;
    model?: string;
  }>(res, 'ローカル音声の生成に失敗しました。');
  if (!data.audioBase64) {
    throw new ApiError(res.status, 'ローカル音声の生成に失敗しました。');
  }
  return {
    audioBase64: data.audioBase64,
    mimeType: data.mimeType || 'audio/wav',
    durationSec: data.durationSec,
    model: data.model,
  };
}

export async function warmupHuggingFaceVoice(voice: HfTtsVoice): Promise<void> {
  try {
    await apiFetch('/api/tts/hf/warmup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voice }),
    });
  } catch {
    // Non-fatal background warmup
  }
}

export async function transcribeLocalAudioRequest(params: {
  audioBase64: string;
  language?: 'ja' | 'en' | 'auto';
}): Promise<{ text: string; durationSec: number; model: string; device: string }> {
  const res = await apiFetch('/api/stt/local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64: params.audioBase64,
      language: params.language ?? 'ja',
    }),
  });

  const data = await parseApiResponse<{
    text?: string;
    durationSec?: number;
    model?: string;
    device?: string;
  }>(res, 'ローカル音声認識に失敗しました。');
  return {
    text: (data.text ?? '').trim(),
    durationSec: data.durationSec ?? 0,
    model: data.model ?? 'openai/whisper-small',
    device: data.device ?? 'cpu',
  };
}

export function warmupLocalSttRequest(): void {
  try {
    void apiFetch('/api/stt/local/warmup', { method: 'POST' }).catch(() => undefined);
  } catch {
    // Static demo builds have no STT worker to warm up.
  }
}

export async function fetchGeminiTtsAudio(params: {
  settings: AppSettings;
  text: string;
  voice?: GeminiTtsVoice;
  style?: string;
}): Promise<{ audioBase64: string; mimeType: string }> {
  const res = await apiFetch('/api/tts', {
    method: 'POST',
    headers: buildHeaders(params.settings, true),
    body: JSON.stringify({
      text: params.text,
      voice: params.voice ?? params.settings.geminiTtsVoice,
      style: params.style,
    }),
  });

  const data = await parseApiResponse<{ audioBase64?: string; mimeType?: string }>(
    res,
    'Gemini TTS の音声生成に失敗しました。',
  );
  if (!data.audioBase64) {
    throw new ApiError(res.status, 'Gemini TTS の音声生成に失敗しました。');
  }
  return {
    audioBase64: data.audioBase64,
    mimeType: data.mimeType || 'audio/wav',
  };
}

export async function requestLiveEphemeralToken(params: {
  settings: AppSettings;
}): Promise<{
  token: string;
  expireTime: string;
  model: 'gemini-3.8-live' | 'gemini-3.8-live-extended-thinking';
}> {
  const res = await apiFetch('/api/live-token', {
    method: 'POST',
    headers: buildHeaders(params.settings, true),
    body: JSON.stringify({
      liveModel: params.settings.liveModel,
    }),
  });

  const data = await parseApiResponse<{
    token?: string;
    expireTime?: string;
    model?: 'gemini-3.8-live' | 'gemini-3.8-live-extended-thinking';
  }>(res, 'Gemini Live セッションの認証トークン取得に失敗しました。');

  if (!data.token || !data.model) {
    throw new ApiError(res.status, 'Gemini Live セッションの認証トークン取得に失敗しました。');
  }

  return {
    token: data.token,
    expireTime: data.expireTime ?? '',
    model: data.model,
  };
}
