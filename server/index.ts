import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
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
  LocalLlmBusyError,
  warmupLocalLlm,
} from './localLlm.ts';
import { isLocalOcrAvailable } from './localOcr.ts';
import {
  getLocalSttStatus,
  transcribeLocalAudio,
  warmupLocalStt,
} from './localStt.ts';

dotenv.config({ path: '.env.local' });
dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3001);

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

function extractApiKey(req: express.Request): string {
  const headerKey = req.header('x-gemini-api-key');
  if (headerKey && headerKey.trim()) return headerKey.trim();
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
}

function formatError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (err instanceof LocalLlmBusyError) {
    return { status: 429, message: err.message };
  }
  if (msg.includes('API key') || msg.includes('401') || msg.includes('403') || msg.includes('GEMINI_API_KEY')) {
    return { status: 401, message: msg };
  }
  if (msg.includes('429') || msg.toLowerCase().includes('quota') || msg.toLowerCase().includes('rate')) {
    return { status: 429, message: 'Gemini API の利用上限（レート制限）に達しました。少し待ってから再試行してください。' };
  }
  return { status: 500, message: msg || 'サーバーエラーが発生しました。' };
}

function shouldRouteToGemini(aiProvider: AiProvider | undefined, apiKey: string): boolean {
  return aiProvider === 'gemini' && Boolean(apiKey);
}

app.get('/api/health', (_req, res) => {
  const hfTts = getHfTtsStatus();
  const llm = getLocalLlmStatus();
  const stt = getLocalSttStatus();
  res.json({
    ok: true,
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
    hasHuggingFaceTts: true,
    hfTtsModel: hfTts.model,
    hfTtsReady: hfTts.ready,
    hfTtsReadyVoices: hfTts.readyVoices,
  });
});

app.post('/api/analyze', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const { aiProvider, subjectHint, pageImages, rawText, userFocusNote, model } = req.body as {
      aiProvider?: AiProvider;
      subjectHint?: Subject | 'auto';
      pageImages?: PageImageData[];
      rawText?: string;
      userFocusNote?: string;
      model?: string;
    };

    if ((!pageImages || pageImages.length === 0) && (!rawText || !rawText.trim())) {
      res.status(400).json({ error: '画像・PDF または問題テキストを入力してください。' });
      return;
    }

    // Input validation: limit page count and total payload size
    if (pageImages && pageImages.length > 10) {
      res.status(400).json({ error: 'ページ数は最大10ページまでです。' });
      return;
    }

    if (rawText && rawText.length > 50000) {
      res.status(400).json({ error: 'テキストが長すぎます（最大50,000文字）。' });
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
    const { status, message } = formatError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/generate-exam', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const { aiProvider, subject, difficulty, format, topic, model } = req.body as {
      aiProvider?: AiProvider;
      subject: Subject;
      difficulty: DifficultyLevel;
      format: QuestionFormatPreference;
      topic?: string;
      model?: string;
    };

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
    const { status, message } = formatError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/grade-and-commentary', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const { aiProvider, subject, title, blocks, questions, userAnswers, model } = req.body as {
      aiProvider?: AiProvider;
      subject: Subject;
      title: string;
      blocks: PassageBlock[];
      questions: ExamQuestion[];
      userAnswers: Record<string, string>;
      model?: string;
    };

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
    const { status, message } = formatError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/chat', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const {
      aiProvider,
      subject,
      sessionContextText,
      question,
      currentStepNumber,
      previousInteractionId,
      model,
    } = req.body as {
      aiProvider?: AiProvider;
      subject: Subject;
      sessionContextText: string;
      question: string;
      currentStepNumber?: number;
      previousInteractionId?: string;
      model?: string;
    };

    if (!question || !question.trim()) {
      res.status(400).json({ error: '質問内容を入力してください。' });
      return;
    }

    if (question.trim().length > 2000) {
      res.status(400).json({ error: '質問が長すぎます（最大2,000文字）。' });
      return;
    }

    if (sessionContextText && sessionContextText.length > 100000) {
      res.status(400).json({ error: 'セッションコンテキストが大きすぎます。' });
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
    const { status, message } = formatError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/tts', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const { text, voice, style } = req.body as {
      text: string;
      voice?: GeminiTtsVoice;
      style?: string;
    };

    if (!text || !text.trim()) {
      res.status(400).json({ error: '音声化するテキストが空です。' });
      return;
    }

    if (text.trim().length > 5000) {
      res.status(400).json({ error: '音声化するテキストが長すぎます（最大5,000文字）。' });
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
    const { status, message } = formatError(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/tts/hf', async (req, res) => {
  try {
    const { text, voice, speed, phase } = (req.body ?? {}) as {
      text?: string;
      voice?: HfTtsVoice;
      speed?: number;
      phase?: StepPhase;
    };

    if (!text || !text.trim()) {
      res.status(400).json({ error: '音声化するテキストが空です。' });
      return;
    }

    if (text.trim().length > 5000) {
      res.status(400).json({ error: '音声化するテキストが長すぎます（最大5,000文字）。' });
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
    const { status, message } = formatError(err);
    res.status(status).json({ error: message || 'Hugging Face TTS の音声生成に失敗しました。' });
  }
});

app.post('/api/tts/hf/warmup', (req, res) => {
  const { voice } = (req.body ?? {}) as { voice?: HfTtsVoice };
  warmupHfTts(normalizeHfVoice(voice), false);
  res.json(getHfTtsStatus());
});

app.post('/api/stt/local', async (req, res) => {
  try {
    const { audioBase64, language } = (req.body ?? {}) as {
      audioBase64?: string;
      language?: 'ja' | 'en' | 'auto';
    };
    if (!audioBase64 || !audioBase64.trim()) {
      res.status(400).json({ error: '音声データが空です。' });
      return;
    }
    const result = await transcribeLocalAudio({
      audioBase64,
      language: language ?? 'ja',
    });
    res.json(result);
  } catch (err) {
    const { status, message } = formatError(err);
    res.status(status).json({ error: message || 'ローカル音声認識に失敗しました。' });
  }
});

app.post('/api/stt/local/warmup', (_req, res) => {
  void warmupLocalStt();
  res.json(getLocalSttStatus());
});

app.post('/api/live-token', async (req, res) => {
  try {
    const apiKey = extractApiKey(req);
    const { liveModel } = (req.body ?? {}) as { liveModel?: string };

    const result = await createLiveEphemeralToken({
      apiKey,
      liveModel,
    });

    res.json(result);
  } catch (err) {
    const { status, message } = formatError(err);
    res.status(status).json({ error: message });
  }
});

// 404 handler for unknown API routes
app.use('/api', (_req, res) => {
  res.status(404).json({ error: '指定されたAPIエンドポイントが見つかりません。' });
});

// Global error handler
app.use((err: Error, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.message === 'Not allowed by CORS') {
    console.warn('[Express] CORS rejected origin:', req.headers.origin ?? '(none)');
    res.status(403).json({ error: 'Not allowed by CORS' });
    return;
  }
  console.error('[Express] Unhandled error:', err);
  const { status, message } = formatError(err);
  res.status(status).json({ error: message });
});

const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`[読解実況AI API] Listening on http://127.0.0.1:${PORT}`);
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
