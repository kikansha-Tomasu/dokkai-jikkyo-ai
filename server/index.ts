import { randomUUID } from 'node:crypto';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import type { AiProvider, ExamQuestion, PassageBlock } from '../shared/types.ts';
import {
  analyzeUploadedExam,
  askTutorChat,
  createLiveEphemeralToken,
  generateOriginalExam,
  gradeAndGenerateCommentary,
  resolveModel,
  synthesizeTutorSpeech,
} from './geminiService.ts';
import {
  getHfTtsStatus,
  normalizeHfVoice,
  synthesizeHuggingFaceSpeech,
  warmupHfTts,
} from './hfTts.ts';
import {
  analyzeExamLocally,
  askTutorChatLocally,
  generateExamLocally,
  getLocalLlmStatus,
  gradeAndCommentaryLocally,
  warmupLocalLlm,
} from './localLlm.ts';
import { isLocalOcrAvailable } from './localOcr.ts';
import {
  getLocalSttStatus,
  transcribeLocalAudio,
  warmupLocalStt,
} from './localStt.ts';
import { formatError } from './httpErrors.ts';
import {
  parseAiProvider,
  parseArray,
  parseAudioBase64,
  parseDifficulty,
  parseFormat,
  parseGeminiVoice,
  parseHfVoice,
  parseOptionalEnumValue,
  parseOptionalNumber,
  parseOptionalString,
  parsePageImages,
  parseRecord,
  parseStepPhase,
  parseSubject,
  parseSubjectHint,
  requireJsonObject,
} from './httpValidation.ts';
import { RateLimiter, type RateLimitRule } from './rateLimit.ts';

dotenv.config({ path: '.env.local' });
dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3001);
const startedAt = Date.now();

type RequestWithId = express.Request & { requestId?: string };

function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value) return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value;
}

app.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));

const RATE_LIMIT_RULES: Readonly<Record<string, RateLimitRule>> = {
  '/api/analyze': { limit: positiveIntEnv('RATE_LIMIT_ANALYZE', 20), windowMs: 60_000 },
  '/api/generate-exam': { limit: positiveIntEnv('RATE_LIMIT_GENERATE', 20), windowMs: 60_000 },
  '/api/grade-and-commentary': {
    limit: positiveIntEnv('RATE_LIMIT_GRADE', 30),
    windowMs: 60_000,
  },
  '/api/chat': { limit: positiveIntEnv('RATE_LIMIT_CHAT', 60), windowMs: 60_000 },
  '/api/tts': { limit: positiveIntEnv('RATE_LIMIT_TTS', 30), windowMs: 60_000 },
  '/api/tts/hf': { limit: positiveIntEnv('RATE_LIMIT_HF_TTS', 30), windowMs: 60_000 },
  '/api/stt/local': { limit: positiveIntEnv('RATE_LIMIT_STT', 30), windowMs: 60_000 },
  '/api/live-token': { limit: positiveIntEnv('RATE_LIMIT_LIVE_TOKEN', 20), windowMs: 60_000 },
};
const rateLimiter = new RateLimiter(RATE_LIMIT_RULES);

app.use((req, res, next) => {
  const request = req as RequestWithId;
  request.requestId = req.header('x-request-id')?.slice(0, 64) || randomUUID();
  res.setHeader('X-Request-ID', request.requestId);
  next();
});

// Defense-in-depth headers for the JSON API. CSP is intentionally omitted here:
// HTML is served by Vite, and inline styles / blob AudioWorklets / fonts would break.
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});

const ALLOWED_ORIGINS = process.env.NODE_ENV === 'production'
  ? (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim())
  : ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3001', 'http://127.0.0.1:3001'];

// Simple request logging middleware (development only)
if (process.env.NODE_ENV !== 'production') {
  app.use((req, _res, next) => {
    const start = Date.now();
    _res.on('finish', () => {
      const duration = Date.now() - start;
      if (req.path.startsWith('/api')) {
        console.log(`[API] ${req.method} ${req.path} ${_res.statusCode} ${duration}ms`);
      }
    });
    next();
  });
}

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (same-origin, curl, server-to-server)
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    // In development, allow any origin for convenience
    if (process.env.NODE_ENV !== 'production') return callback(null, true);
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
app.use(express.json({ limit: '35mb' }));

app.use('/api', (req, res, next) => {
  if (process.env.DISABLE_API_RATE_LIMIT === '1') return next();
  // Inside app.use('/api', ...) Express strips the mount prefix from req.path.
  const route = `${req.baseUrl}${req.path}`;
  const rule = RATE_LIMIT_RULES[route];
  if (!rule) return next();

  const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
  const result = rateLimiter.check(route, clientKey);
  res.setHeader('X-RateLimit-Limit', String(result.limit));
  res.setHeader('X-RateLimit-Remaining', String(result.remaining));
  if (result.allowed) return next();

  res.setHeader('Retry-After', String(result.retryAfterSec));
  sendClientError(
    req,
    res,
    429,
    'リクエストが多すぎます。少し待ってから再試行してください。',
    new Error(`rate limit exceeded for ${route}`),
  );
});

function extractApiKey(req: express.Request): string {
  const headerKey = req.header('x-gemini-api-key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

function redactSecrets(text: string, req: express.Request): string {
  const secrets = [
    req.header('x-gemini-api-key'),
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
  ].filter((value): value is string => Boolean(value && value.length >= 8));
  let redacted = text;
  for (const secret of secrets) {
    redacted = redacted.split(secret).join('[REDACTED]');
  }
  return redacted.length > 2000 ? `${redacted.slice(0, 2000)}…` : redacted;
}

function logApiError(req: express.Request, status: number, clientMessage: string, err: unknown): void {
  const request = req as RequestWithId;
  const detail = err instanceof Error ? err.message : String(err ?? '');
  const stack = err instanceof Error && status >= 500 ? err.stack : undefined;
  console.error(
    JSON.stringify({
      level: status >= 500 ? 'error' : 'warn',
      requestId: request.requestId ?? null,
      method: req.method,
      path: req.path,
      status,
      clientMessage,
      detail: redactSecrets(detail, req),
      hasApiKeyHeader: Boolean(req.header('x-gemini-api-key')),
      ...(stack ? { stack: redactSecrets(stack, req) } : {}),
    }),
  );
}

function sendError(
  req: express.Request,
  res: express.Response,
  err: unknown,
  fallbackMessage = 'サーバーエラーが発生しました。',
): void {
  const { status, message } = formatError(err, fallbackMessage);
  logApiError(req, status, message, err);
  res.status(status).json({ error: message, requestId: (req as RequestWithId).requestId ?? null });
}

/** Explicit client errors go through the same structured logging as sendError. */
function sendClientError(
  req: express.Request,
  res: express.Response,
  status: number,
  message: string,
  err: unknown = new Error(message),
): void {
  logApiError(req, status, message, err);
  res.status(status).json({ error: message, requestId: (req as RequestWithId).requestId ?? null });
}

function shouldRouteToGemini(aiProvider: AiProvider | undefined, apiKey: string): boolean {
  return aiProvider === 'gemini' && Boolean(apiKey);
}

function healthPayload() {
  const hfTts = getHfTtsStatus();
  const llm = getLocalLlmStatus();
  const stt = getLocalSttStatus();
  const dependencies = [
    ['localLlm', llm.error],
    ['localStt', stt.error],
    ['hfTts', hfTts.error],
  ] as const;
  const degraded = dependencies.filter(([, error]) => Boolean(error)).map(([name]) => name);

  return {
    ok: true,
    status: degraded.length === 0 ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    version: process.env.APP_VERSION || '1.0.0',
    degradedDependencies: degraded,
    hasServerApiKey: Boolean((process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim()),
    defaultModel: resolveModel(),
    hasLocalAi: true,
    localAiReady: llm.ready,
    localLlmAvailable: llm.available,
    localLlmLoading: llm.loading,
    localLlmQueued: llm.queuedJobs,
    localLlmActive: llm.activeJobs,
    localLlmError: llm.error,
    localLlmModel: llm.modelName,
    localLlmGpu: llm.gpuDevice,
    localOcrAvailable: isLocalOcrAvailable(),
    localSttAvailable: stt.available,
    localSttReady: stt.ready,
    localSttLoading: stt.loading,
    localSttModel: stt.model,
    localSttError: stt.error,
    hasHuggingFaceTts: true,
    hfTtsModel: hfTts.model,
    hfTtsReady: hfTts.ready,
    hfTtsReadyVoices: hfTts.readyVoices,
    hfTtsError: hfTts.error,
  };
}

app.get('/api/health', (_req, res) => {
  res.json(healthPayload());
});

// Readiness stays cheap: it must not block on dependency inspection.
app.get('/api/ready', (_req, res) => {
  res.json({
    ready: true,
    ok: true,
    timestamp: new Date().toISOString(),
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    version: process.env.APP_VERSION || '1.0.0',
  });
});

app.post('/api/analyze', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const body = requireJsonObject(req.body);
    const aiProvider = parseAiProvider(body.aiProvider);
    const subjectHint = parseSubjectHint(body.subjectHint);
    const pageImages = parsePageImages(body.pageImages);
    const rawText = parseOptionalString(body.rawText, 'rawText', 50_000);
    const userFocusNote = parseOptionalString(body.userFocusNote, 'userFocusNote', 2_000);
    const model = parseOptionalString(body.model, 'model', 100);

    if ((!pageImages || pageImages.length === 0) && (!rawText || !rawText.trim())) {
      sendClientError(req, res, 400, '画像・PDF または問題テキストを入力してください。');
      return;
    }

    const session = shouldRouteToGemini(aiProvider, apiKey)
      ? await analyzeUploadedExam({
          apiKey,
          model,
          subjectHint: subjectHint || 'auto',
          pageImages,
          rawText,
          userFocusNote,
        })
      : await analyzeExamLocally({
          subjectHint: subjectHint || 'auto',
          pageImages,
          rawText,
          userFocusNote,
        });

    res.json({ session });
  } catch (err) {
    sendError(req, res, err);
  }
});

app.post('/api/generate-exam', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const body = requireJsonObject(req.body);
    const aiProvider = parseAiProvider(body.aiProvider);
    const subject = parseSubject(body.subject);
    const difficulty = parseDifficulty(body.difficulty);
    const format = parseFormat(body.format);
    const topic = parseOptionalString(body.topic, 'topic', 2_000);
    const model = parseOptionalString(body.model, 'model', 100);

    const draft = shouldRouteToGemini(aiProvider, apiKey)
      ? await generateOriginalExam({
          apiKey,
          model,
          subject: subject || 'modern_jp',
          difficulty: difficulty || 'kyotsu',
          format: format || 'mixed',
          topic,
        })
      : await generateExamLocally({
          subject: subject || 'modern_jp',
          difficulty: difficulty || 'kyotsu',
          format: format || 'mixed',
          topic,
        });

    res.json({ draft });
  } catch (err) {
    sendError(req, res, err);
  }
});

app.post('/api/grade-and-commentary', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const body = requireJsonObject(req.body);
    const aiProvider = parseAiProvider(body.aiProvider);
    const subject = parseSubject(body.subject);
    const title = parseOptionalString(body.title, 'title', 500) ?? '';
    const blocks = parseArray(body.blocks, 'blocks', 500) as PassageBlock[];
    const questions = parseArray(body.questions, 'questions', 200) as ExamQuestion[];
    const userAnswers = parseRecord(body.userAnswers, 'userAnswers') as Record<string, string>;
    const model = parseOptionalString(body.model, 'model', 100);

    const result = shouldRouteToGemini(aiProvider, apiKey)
      ? await gradeAndGenerateCommentary({
          apiKey,
          model,
          subject,
          title,
          blocks,
          questions,
          userAnswers: userAnswers || {},
        })
      : await gradeAndCommentaryLocally({
          subject,
          title,
          blocks,
          questions,
          userAnswers: userAnswers || {},
        });

    res.json(result);
  } catch (err) {
    sendError(req, res, err);
  }
});

app.post('/api/chat', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const body = requireJsonObject(req.body);
    const aiProvider = parseAiProvider(body.aiProvider);
    const subject = parseSubject(body.subject);
    const sessionContextText =
      parseOptionalString(body.sessionContextText, 'sessionContextText', 100_000) ?? '';
    const question = parseOptionalString(body.question, 'question', 2_000)?.trim();
    const currentStepNumber = parseOptionalNumber(body.currentStepNumber, 'currentStepNumber', 0, 100);
    const previousInteractionId = parseOptionalString(
      body.previousInteractionId,
      'previousInteractionId',
      100,
    );
    const model = parseOptionalString(body.model, 'model', 100);

    if (!question) {
      sendClientError(req, res, 400, '質問内容を入力してください。');
      return;
    }

    const result = shouldRouteToGemini(aiProvider, apiKey)
      ? await askTutorChat({
          apiKey,
          model,
          subject: subject || 'modern_jp',
          sessionContextText: sessionContextText || '',
          question: question.trim(),
          currentStepNumber,
          previousInteractionId,
        })
      : await askTutorChatLocally({
          subject: subject || 'modern_jp',
          sessionContextText: sessionContextText || '',
          question: question.trim(),
          currentStepNumber,
        });

    res.json(result);
  } catch (err) {
    sendError(req, res, err);
  }
});

app.post('/api/tts', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const body = requireJsonObject(req.body);
    const voice = parseGeminiVoice(body.voice);
    const style = parseOptionalString(body.style, 'style', 500);
    const text = parseOptionalString(body.text, 'text', 5_000)?.trim();

    if (!text) {
      sendClientError(req, res, 400, '音声化するテキストが空です。');
      return;
    }

    const audio = await synthesizeTutorSpeech({
      apiKey,
      text,
      voice,
      style,
    });

    res.json(audio);
  } catch (err) {
    sendError(req, res, err);
  }
});

app.post('/api/tts/hf', async (req, res) => {
  try {
    const body = requireJsonObject(req.body);
    const text = parseOptionalString(body.text, 'text', 5_000)?.trim();
    const voice = parseHfVoice(body.voice);
    const speed = parseOptionalNumber(body.speed, 'speed', 0.5, 2);
    const phase = parseStepPhase(body.phase);

    if (!text) {
      sendClientError(req, res, 400, '音声化するテキストが空です。');
      return;
    }

    const audio = await synthesizeHuggingFaceSpeech({
      text,
      voice,
      speed,
      phase,
    });

    res.json(audio);
  } catch (err) {
    sendError(req, res, err, 'Hugging Face TTS の音声生成に失敗しました。');
  }
});

app.post('/api/tts/hf/warmup', (req, res) => {
  try {
    const body = requireJsonObject(req.body);
    const voice = parseHfVoice(body.voice);
    warmupHfTts(normalizeHfVoice(voice), false);
    res.json(getHfTtsStatus());
  } catch (err) {
    sendError(req, res, err);
  }
});

app.post('/api/stt/local', async (req, res) => {
  try {
    const body = requireJsonObject(req.body);
    const audioBase64 = parseAudioBase64(body.audioBase64);
    const language = parseOptionalEnumValue(body.language, ['ja', 'en', 'auto'], 'language', 'ja');
    const result = await transcribeLocalAudio({
      audioBase64,
      language,
    });
    res.json(result);
  } catch (err) {
    sendError(req, res, err, 'ローカル音声認識に失敗しました。');
  }
});

app.post('/api/stt/local/warmup', (_req, res) => {
  void warmupLocalStt();
  res.json(getLocalSttStatus());
});

app.post('/api/live-token', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const body = requireJsonObject(req.body);
    const liveModel = parseOptionalString(body.liveModel, 'liveModel', 100);

    const result = await createLiveEphemeralToken({
      apiKey,
      liveModel,
    });

    res.json(result);
  } catch (err) {
    sendError(req, res, err);
  }
});

// 404 handler for unknown API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: '指定されたAPIエンドポイントが見つかりません。' });
});

// Global error handler
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.message === 'Not allowed by CORS') {
    sendClientError(req, res, 403, 'Not allowed by CORS', err);
    return;
  }
  sendError(req, res, err);
});

/** Exported for route-level tests; importing this module in test mode never binds a port. */
export { app };

if (process.env.NODE_ENV !== 'test') {
  const HOST = process.env.HOST || '127.0.0.1';
  const server = app.listen(PORT, HOST, () => {
    console.log(`[読解実況AI API] Listening on http://${HOST}:${PORT}`);
    // Serialize GPU warmups in isolated child workers so Express /api/health always responds in <2ms
    // and CUDA (TTS) + Vulkan (Local LLM) never contend on driver initialization.
    void warmupLocalLlm().finally(() => {
      warmupHfTts('F1', true);
    });
  });

  // Graceful shutdown: clean up child processes on SIGTERM/SIGINT
  function gracefulShutdown(signal: string): void {
    console.log(`[読解実況AI API] Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      console.log('[読解実況AI API] HTTP server closed.');
      // Dispose of child workers
      try {
        void import('./localLlm.ts').then((m) => m.disposeLocalLlm());
      } catch {
        // ignore
      }
      try {
        void import('./localStt.ts').then((m) => m.disposeLocalStt());
      } catch {
        // ignore
      }
      try {
        void import('./localOcr.ts').then((m) => m.shutdownOcrWorker());
      } catch {
        // ignore
      }
      try {
        void import('./sbv2Bridge.ts').then((m) => m.shutdownSbv2Worker());
      } catch {
        // ignore
      }
      console.log('[読解実況AI API] Shutdown complete.');
      process.exit(0);
    });

    // Force exit after 10 seconds if graceful shutdown fails
    setTimeout(() => {
      console.error('[読解実況AI API] Forced shutdown after timeout.');
      process.exit(1);
    }, 10000);
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}
