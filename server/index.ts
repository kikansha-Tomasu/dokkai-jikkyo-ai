import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import type { AiProvider } from '../shared/types.ts';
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
  parseAudioBase64,
  parseDifficulty,
  parseExamQuestions,
  parseFormat,
  parseGeminiVoice,
  parseHfVoice,
  parseOptionalEnumValue,
  parseOptionalNumber,
  parseOptionalString,
  parsePageImages,
  parsePassageBlocks,
  parseStepPhase,
  parseSubject,
  parseSubjectHint,
  parseUserAnswers,
  requireJsonObject,
} from './httpValidation.ts';
import { RateLimiter, type RateLimitRule } from './rateLimit.ts';

/** Hosting platforms may normalize NODE_ENV casing/whitespace. Every guard
 *  (CORS, trust proxy, logging, dotenv isolation) must share one decision. */
export function normalizeNodeEnv(nodeEnv: string | undefined): string {
  return (nodeEnv ?? '').trim().toLowerCase();
}

export function isTestEnv(nodeEnv: string | undefined): boolean {
  return normalizeNodeEnv(nodeEnv) === 'test';
}

/** Secure by default: only an explicitly opted-in development/test runtime may
 *  use the permissive loopback CORS fallback. A missing or unrecognized
 *  NODE_ENV is treated as production, so a forgotten deployment variable can
 *  never silently unlock cross-origin access. */
export function isProductionEnv(nodeEnv: string | undefined): boolean {
  const value = normalizeNodeEnv(nodeEnv);
  return value !== 'development' && value !== 'test';
}

/** Snapshot the runtime value before dotenv. A developer's .env.local must
 *  supply API settings, never silently downgrade the process to development
 *  and re-enable permissive CORS. */
const RUNTIME_NODE_ENV = process.env.NODE_ENV;

export function loadEnvironmentFiles(runtimeNodeEnv: string | undefined = process.env.NODE_ENV): void {
  if (isTestEnv(runtimeNodeEnv) || process.env.API_SKIP_DOTENV === '1') return;
  dotenv.config({ path: '.env.local' });
  dotenv.config();
  if (runtimeNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = runtimeNodeEnv;
}
loadEnvironmentFiles(RUNTIME_NODE_ENV);

const app = express();
const PORT = Number(process.env.PORT || 3001);
const startedAt = Date.now();

type RequestWithId = express.Request & { requestId?: string };

function positiveIntEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

const IS_PRODUCTION = isProductionEnv(process.env.NODE_ENV);

export function parseTrustProxy(value: string | undefined): boolean | number | string {
  if (!value) return false;
  const normalized = value.trim();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  if (/^\d+$/.test(normalized)) return Number(normalized);
  if (['loopback', 'linklocal', 'uniquelocal'].includes(normalized.toLowerCase())) {
    return normalized.toLowerCase();
  }
  const [address, prefix, ...extra] = normalized.split('/');
  const family = isIP(address);
  if (
    family &&
    extra.length === 0 &&
    (prefix === undefined || (/^\d+$/.test(prefix) && Number(prefix) <= (family === 4 ? 32 : 128)))
  ) {
    return normalized;
  }
  // Express throws on arbitrary strings such as "garbage"; ignore bad config.
  console.warn(`[reader] Invalid TRUST_PROXY value ignored: ${JSON.stringify(normalized)}`);
  return false;
}

/** `true` trusts every X-Forwarded-For header, so a public client could bypass
 *  rate limits. Production requires an explicit hop count or proxy IP. */
export function resolveTrustProxy(
  value: string | undefined,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean | number | string {
  const parsed = parseTrustProxy(value);
  if (isProductionEnv(nodeEnv) && parsed === true) {
    console.error(
      '[reader] TRUST_PROXY=true is rejected in production (spoofable X-Forwarded-For); using false.',
    );
    return false;
  }
  return parsed;
}

app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY));

const RATE_LIMIT_WINDOW_MS = positiveIntEnv('RATE_LIMIT_WINDOW_MS', 60_000);
const RATE_LIMIT_RULES: Readonly<Record<string, RateLimitRule>> = {
  '/api/analyze': { limit: positiveIntEnv('RATE_LIMIT_ANALYZE', 20), windowMs: RATE_LIMIT_WINDOW_MS },
  '/api/generate-exam': {
    limit: positiveIntEnv('RATE_LIMIT_GENERATE', 20),
    windowMs: RATE_LIMIT_WINDOW_MS,
  },
  '/api/grade-and-commentary': {
    limit: positiveIntEnv('RATE_LIMIT_GRADE', 30),
    windowMs: RATE_LIMIT_WINDOW_MS,
  },
  '/api/chat': { limit: positiveIntEnv('RATE_LIMIT_CHAT', 60), windowMs: RATE_LIMIT_WINDOW_MS },
  '/api/tts': { limit: positiveIntEnv('RATE_LIMIT_TTS', 30), windowMs: RATE_LIMIT_WINDOW_MS },
  '/api/tts/hf': { limit: positiveIntEnv('RATE_LIMIT_HF_TTS', 30), windowMs: RATE_LIMIT_WINDOW_MS },
  // Warmup endpoints start model loads in child workers. They are cheap to
  // call but expensive to execute, so they need their own (stricter) budget.
  '/api/tts/hf/warmup': {
    limit: positiveIntEnv('RATE_LIMIT_HF_TTS_WARMUP', 10),
    windowMs: RATE_LIMIT_WINDOW_MS,
  },
  '/api/stt/local': { limit: positiveIntEnv('RATE_LIMIT_STT', 30), windowMs: RATE_LIMIT_WINDOW_MS },
  '/api/stt/local/warmup': {
    limit: positiveIntEnv('RATE_LIMIT_STT_WARMUP', 10),
    windowMs: RATE_LIMIT_WINDOW_MS,
  },
  '/api/live-token': {
    limit: positiveIntEnv('RATE_LIMIT_LIVE_TOKEN', 20),
    windowMs: RATE_LIMIT_WINDOW_MS,
  },
};
const rateLimiter = new RateLimiter(RATE_LIMIT_RULES);

/** Keep route normalization identical between the limiter and the pre-parser guard. */
function normalizedApiRoute(req: express.Request): string {
  return `${req.baseUrl}${req.path}`.replace(/\/+$/, '').toLowerCase();
}

// Reject unknown /api paths before body parsing so bogus requests cannot force
// 35 MB of JSON work for a route that only ends in a 404. New routes must be
// added here (or to RATE_LIMIT_RULES, which is included automatically).
const KNOWN_API_ROUTES = new Set([...Object.keys(RATE_LIMIT_RULES), '/api/health', '/api/ready']);

app.use((req, res, next) => {
  const request = req as RequestWithId;
  const incoming = req.header('x-request-id')?.trim() ?? '';
  request.requestId = /^[A-Za-z0-9._~-]{1,64}$/.test(incoming) ? incoming : randomUUID();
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

/** Production requires an explicit allowlist. Silently falling back to localhost
 *  would either reject every real browser or accept an unintended local origin. */
export function resolveAllowedOrigins(
  nodeEnv: string | undefined,
  rawOrigins: string | undefined,
): string[] {
  if (!isProductionEnv(nodeEnv)) return [];
  const entries = (rawOrigins ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    console.error(
      '[reader] CORS_ORIGINS is required in production; cross-origin API requests will be rejected.',
    );
    return [];
  }
  const allowed = new Set<string>();
  for (const [index, origin] of entries.entries()) {
    if (origin === '*') {
      console.error('[reader] CORS_ORIGINS="*" is ignored because credentials are enabled.');
      continue;
    }
    try {
      const url = new URL(origin);
      // Browsers serialize Origin without userinfo, path, query, default port or
      // uppercase host. Store the same serialized form or a valid config would
      // silently reject every real browser.
      if (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        !url.username &&
        !url.password
      ) {
        if (url.origin !== origin) {
          console.warn(`[reader] CORS_ORIGINS entry #${index + 1} normalized to ${url.origin}`);
        }
        allowed.add(url.origin);
        continue;
      }
    } catch {
      // handled below
    }
    // Log the entry position, not the raw value: a mistaken userinfo URL could
    // otherwise leak a credential into server logs.
    console.error(`[reader] Invalid CORS_ORIGINS entry #${index + 1} ignored`);
  }
  return [...allowed];
}

const ALLOWED_ORIGINS = resolveAllowedOrigins(process.env.NODE_ENV, process.env.CORS_ORIGINS);

/** Vite falls back to 5174/4174 when a port is busy, so allow any loopback port
 *  in development without reflecting arbitrary origins. */
function isDevLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// Simple request logging middleware (development only)
if (!IS_PRODUCTION) {
  app.use((req, _res, next) => {
    const start = Date.now();
    _res.on('finish', () => {
      const duration = Date.now() - start;
      if (req.path.startsWith('/api')) {
        const requestId = (req as RequestWithId).requestId ?? '-';
        console.log(`[API] ${requestId} ${req.method} ${req.path} ${_res.statusCode} ${duration}ms`);
      }
    });
    next();
  });
}

app.use(cors({
  origin: (origin, callback) => {
    // Only requests without an Origin header (curl, server-to-server) pass by
    // default. Browsers also send Origin for same-origin POST/fetch, so a
    // same-host UI behind a reverse proxy must be listed in CORS_ORIGINS.
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    if (!IS_PRODUCTION && isDevLoopbackOrigin(origin)) {
      return callback(null, true);
    }
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true,
}));
// The limiter must run before body parsing so malformed/oversized payloads
// cannot bypass it and consume CPU without being counted.
app.use('/api', (req, res, next) => {
  if (process.env.DISABLE_API_RATE_LIMIT === '1') return next();
  // Inside app.use('/api', ...) Express strips the mount prefix from req.path.
  // Express routing is case-insensitive and tolerates trailing slashes, so the
  // limiter key must be normalized the same way to prevent trivial bypasses.
  const route = normalizedApiRoute(req);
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

app.use('/api', (req, res, next) => {
  const route = normalizedApiRoute(req);
  if (
    !KNOWN_API_ROUTES.has(route) ||
    ((route === '/api/health' || route === '/api/ready') && req.method !== 'GET')
  ) {
    sendClientError(req, res, 404, '指定されたAPIエンドポイントが見つかりません。');
    return;
  }
  next();
});

function hasRequestBody(req: express.Request): boolean {
  const contentLength = req.headers['content-length'];
  if (contentLength !== undefined && Number(contentLength) > 0) return true;
  return req.headers['transfer-encoding'] !== undefined;
}

// Probe endpoints must stay cheap: skip the 35 MB JSON parser entirely and
// reject clients that try to smuggle a body into a GET request.
const jsonBodyParser = express.json({ limit: '35mb' });
app.use((req, res, next) => {
  const route = normalizedApiRoute(req);
  if (req.method === 'GET' && (route === '/api/health' || route === '/api/ready')) {
    if (hasRequestBody(req)) {
      sendClientError(req, res, 413, 'このエンドポイントはリクエストボディを受け付けません。');
      return;
    }
    next();
    return;
  }
  jsonBodyParser(req, res, next);
});

function extractApiKey(req: express.Request): string {
  const headerKey = req.header('x-gemini-api-key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

function redactSecrets(text: string, req: express.Request): string {
  const secrets = [
    req.header('x-gemini-api-key')?.trim(),
    process.env.GEMINI_API_KEY?.trim(),
    process.env.GOOGLE_API_KEY?.trim(),
  ].filter((value): value is string => Boolean(value && value.length >= 8));
  let redacted = text;
  for (const secret of secrets) {
    redacted = redacted.split(secret).join('[REDACTED]');
    const encoded = encodeURIComponent(secret);
    if (encoded !== secret) {
      redacted = redacted.split(encoded).join('[REDACTED]');
    }
  }
  redacted = redacted.replace(/AIza[0-9A-Za-z_-]{30,}/g, '[REDACTED]');
  return redacted.length > 2000 ? `${redacted.slice(0, 2000)}…` : redacted;
}

function logApiError(req: express.Request, status: number, clientMessage: string, err: unknown): void {
  const request = req as RequestWithId;
  const detail = err instanceof Error ? err.message : String(err ?? '');
  const stack = err instanceof Error && status >= 500 ? err.stack : undefined;
  console.error(
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: status >= 500 ? 'error' : 'warn',
      requestId: request.requestId ?? null,
      method: req.method,
      path: req.originalUrl.split('?')[0],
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
    const blocks = parsePassageBlocks(body.blocks);
    const questions = parseExamQuestions(body.questions);
    const userAnswers = parseUserAnswers(body.userAnswers);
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
app.use('/api', (req, res) => {
  sendClientError(req, res, 404, '指定されたAPIエンドポイントが見つかりません。');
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

if (!isTestEnv(process.env.NODE_ENV) && process.env.API_NO_LISTEN !== '1') {
  const HOST = process.env.HOST || '127.0.0.1';
  const server = app.listen(PORT, HOST, () => {
    console.log(`[読解実況AI API] Listening on http://${HOST}:${PORT}`);
    if (IS_PRODUCTION) {
      console.warn(
        '[reader] Rate limits are stored in memory: run one process or add edge/WAF rate limiting.',
      );
      if (normalizeNodeEnv(process.env.NODE_ENV) === '') {
        console.warn(
          '[reader] NODE_ENV is unset or empty; secure-by-default guards are active (loopback CORS disabled). Set NODE_ENV=development only for local development.',
        );
      }
    }
    // Serialize GPU warmups in isolated child workers so Express /api/health always responds in <2ms
    // and CUDA (TTS) + Vulkan (Local LLM) never contend on driver initialization.
    void warmupLocalLlm().finally(() => {
      warmupHfTts('F1', true);
    });
  });

  // Graceful shutdown: clean up child processes on SIGTERM/SIGINT
  let shuttingDown = false;
  function gracefulShutdown(signal: string): void {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[読解実況AI API] Received ${signal}, shutting down gracefully...`);

    // Force exit after 10 seconds if graceful shutdown fails
    const forceExitTimer = setTimeout(() => {
      console.error('[読解実況AI API] Forced shutdown after timeout.');
      process.exit(1);
    }, 10_000);

    const finish = async (): Promise<void> => {
      // Await disposal: fire-and-forget used to exit before children were killed,
      // and async import rejections escaped the old try/catch entirely.
      const results = await Promise.allSettled([
        import('./localLlm.ts').then((m) => m.disposeLocalLlm()),
        import('./localStt.ts').then((m) => m.disposeLocalStt()),
        import('./localOcr.ts').then((m) => m.shutdownOcrWorker()),
        import('./sbv2Bridge.ts').then((m) => m.shutdownSbv2Worker()),
      ]);
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          console.error(`[読解実況AI API] Worker disposal ${index} failed:`, result.reason);
        }
      });
      clearTimeout(forceExitTimer);
      console.log('[読解実況AI API] Shutdown complete.');
      process.exit(0);
    };

    server.close((err) => {
      if (err) console.error('[読解実況AI API] HTTP server close error:', err);
      else console.log('[読解実況AI API] HTTP server closed.');
      void finish();
    });
    server.closeIdleConnections?.();
  }

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
}
