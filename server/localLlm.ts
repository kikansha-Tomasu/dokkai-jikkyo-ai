import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { GbnfJsonSchema } from 'node-llama-cpp';
import {
  ensureAllChoicesMarked,
  pickDecisiveChoicePhrase,
} from '../shared/choiceMarking.ts';
import {
  getExamBlueprint,
  resolveQuestionTypesForFormat,
  type ExamBlueprint,
} from '../shared/examBlueprints.ts';
import { DIFFICULTY_META, SUBJECT_META } from '../shared/techniques.ts';
import type {
  Annotation,
  ChoiceBreakdown,
  CommentaryStep,
  DifficultyLevel,
  ExamQuestion,
  ExamSession,
  GeneratedExamDraft,
  PageImageData,
  PassageBlock,
  QuestionFormatPreference,
  QuestionGrade,
  ReadingMap,
  Subject,
} from '../shared/types.ts';
import {
  buildLocalFallbackExamDraft,
  buildLocalFallbackGrading,
  buildLocalHeuristicSession,
  detectSubjectFromText,
} from './localFallback.ts';
import {
  enrichSessionWithOcrBoxes,
  extractExamOcrFromPages,
  isLocalOcrAvailable,
  type OcrPageResult,
} from './localOcr.ts';
import {
  normalizeGeneratedDraft,
  safeParseJson,
} from './normalizer.ts';

const LLM_CACHE_DIR = path.resolve(process.cwd(), '.hf-cache', 'llm');
const PREFERRED_MODEL_FILE = 'Qwen2.5-7B-Instruct-Q4_K_M.gguf';
const WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'llmWorker.mjs');
const JP_STRICT_RULE =
  '出力は必ず自然な日本語のみ（英語問題の本文・引用を除く）とし、中国語の簡体字・繁体字は一切混ぜないこと。';

interface PendingWorkerReq {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let workerProc: ChildProcessWithoutNullStreams | null = null;
let workerReadyPromise: Promise<void> | null = null;
let llmReady = false;
let llmLoading = false;
let llmGpuDevice = '';
let llmLastError: string | null = null;
let nextReqId = 1;
const pendingReqs = new Map<number, PendingWorkerReq>();

/** Distinguishable failures so the UI can explain why local AI degraded. */
export class LocalLlmBusyError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = 'LocalLlmBusyError';
  }
}
export class LocalLlmTimeoutError extends Error {
  constructor(message?: string) {
    super(message);
    this.name = 'LocalLlmTimeoutError';
  }
}

// Serial queue so only one prompt runs on the GPU at a time
let llmQueue: Promise<unknown> = Promise.resolve();
/** Jobs enqueued but not yet started (used by /api/health for user-facing progress). */
let waitingLlmJobs = 0;
/** Currently executing GPU prompt, including warmup. */
let activeLlmJobs = 0;
/** Backpressure: never let an unbounded pile of prompts accumulate. */
const MAX_WAITING_LLM_JOBS = 8;

/**
 * All GPU work (prompts and warmup) shares one FIFO queue. Counters are kept
 * separately so /api/health can distinguish "waiting" from "my job is running".
 */
function enqueueLlmJob<T>(execute: () => Promise<T>): Promise<T> {
  if (waitingLlmJobs >= MAX_WAITING_LLM_JOBS) {
    return Promise.reject(
      new LocalLlmBusyError('ローカルAIへの解析リクエストが集中しています。少し待ってからもう一度お試しください。'),
    );
  }
  waitingLlmJobs += 1;
  const run = async (): Promise<T> => {
    waitingLlmJobs = Math.max(0, waitingLlmJobs - 1);
    activeLlmJobs += 1;
    try {
      return await execute();
    } finally {
      activeLlmJobs = Math.max(0, activeLlmJobs - 1);
    }
  };
  const job = llmQueue.then(run, run);
  llmQueue = job.catch(() => undefined);
  return job;
}

/** Slow GPUs can raise the worker-side analyze budget without touching source. */
export function getAnalyzeTimeoutMs(): number {
  const configured = Number(process.env.LOCAL_LLM_ANALYZE_TIMEOUT_MS);
  return Number.isFinite(configured) && configured >= 1000
    ? Math.min(configured, 600_000)
    : 140_000;
}

function rejectAllPending(reason: string): void {
  for (const [, entry] of pendingReqs) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  pendingReqs.clear();
}

export function resolveLocalLlmModelPath(): string | null {
  const envPath = (process.env.LOCAL_LLM_MODEL_PATH || '').trim();
  if (envPath && fs.existsSync(envPath)) {
    return envPath;
  }

  const preferred = path.join(LLM_CACHE_DIR, PREFERRED_MODEL_FILE);
  if (fs.existsSync(preferred) && fs.statSync(preferred).size > 500_000_000) {
    return preferred;
  }

  if (fs.existsSync(LLM_CACHE_DIR)) {
    const candidates = fs
      .readdirSync(LLM_CACHE_DIR)
      .filter((f) => f.toLowerCase().endsWith('.gguf'))
      .map((f) => path.join(LLM_CACHE_DIR, f))
      .filter((p) => {
        try {
          return fs.statSync(p).size > 500_000_000;
        } catch {
          return false;
        }
      });
    if (candidates.length > 0) return candidates[0];
  }

  return null;
}

export function isLocalLlmAvailable(): boolean {
  return resolveLocalLlmModelPath() !== null && fs.existsSync(WORKER_SCRIPT);
}

export function getLocalLlmStatus(): {
  available: boolean;
  ready: boolean;
  loading: boolean;
  modelName: string;
  gpuDevice: string;
  error: string | null;
  queuedJobs: number;
  activeJobs: number;
} {
  const modelPath = resolveLocalLlmModelPath();
  const modelName = modelPath
    ? path.basename(modelPath).replace(/\.gguf$/i, '')
    : 'Qwen2.5-7B-Instruct (未ダウンロード)';
  return {
    available: isLocalLlmAvailable(),
    ready: llmReady,
    loading: llmLoading,
    modelName,
    gpuDevice: llmGpuDevice,
    error: llmLastError,
    queuedJobs: waitingLlmJobs,
    activeJobs: activeLlmJobs,
  };
}

/** Exported for boot-recovery tests; production callers use sendWorkerCommand(). */
export function ensureWorker(): Promise<void> {
  if (workerProc && !workerProc.killed && workerReadyPromise) {
    return workerReadyPromise;
  }
  if (!fs.existsSync(WORKER_SCRIPT)) {
    return Promise.reject(new Error('server/llmWorker.mjs が見つかりません。'));
  }

  llmLastError = null;
  const proc = spawn(process.execPath, [WORKER_SCRIPT], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  workerProc = proc;

  workerReadyPromise = new Promise<void>((resolve, reject) => {
    let settled = false;
    const bootTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        // A timed-out boot used to leave the rejected promise cached forever,
        // disabling this subsystem until a full server restart. Kill the slow
        // child and clear the cache so the next request can respawn it.
        if (workerProc === proc) {
          proc.kill();
          workerProc = null;
          workerReadyPromise = null;
        }
        reject(new Error('Local LLM worker boot timed out.'));
      }
    }, 30_000);

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as Record<string, unknown>;
        if (msg.event === 'ready') {
          if (!settled) {
            settled = true;
            clearTimeout(bootTimer);
            resolve();
          }
          return;
        }
        const id = typeof msg.id === 'number' ? msg.id : undefined;
        if (id !== undefined) {
          const entry = pendingReqs.get(id);
          if (entry) {
            pendingReqs.delete(id);
            clearTimeout(entry.timer);
            if (typeof msg.gpuDevice === 'string' && msg.gpuDevice) {
              llmGpuDevice = msg.gpuDevice;
            }
            if (msg.ok) {
              entry.resolve(msg);
            } else {
              const workerMessage = String(msg.error || 'Local LLM worker error');
              // Worker-side timeouts are the common case; classify them explicitly
              // so the UI does not mislabel them as a generic analysis failure.
              if (/^(timeout after|GPU throughput too low)/i.test(workerMessage)) {
                entry.reject(new LocalLlmTimeoutError(workerMessage));
              } else {
                entry.reject(new Error(workerMessage));
              }
            }
          }
        }
      } catch {
        // Ignore non-JSON lines
      }
    });

    proc.stdin?.on?.('error', () => {
      // Handled via write callback and process exit listener
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text && text.includes('[Local LLM Worker]')) {
        console.log(text);
      }
    });

    proc.on('exit', (code) => {
      rl.close();
      const reason = `Local LLM worker exited (code=${code ?? 'null'})`;
      clearTimeout(bootTimer);
      if (!settled) {
        settled = true;
        reject(new Error(reason));
      }
      // The boot timeout clears cached state before kill() emits exit. Ignore
      // that late event so it cannot tear down a replacement worker.
      if (workerProc !== proc) return;
      llmLastError = reason;
      llmReady = false;
      llmLoading = false;
      workerProc = null;
      workerReadyPromise = null;
      rejectAllPending(reason);
    });

    proc.on('error', (err) => {
      rl.close();
      clearTimeout(bootTimer);
      if (!settled) {
        settled = true;
        reject(err);
      }
      if (workerProc !== proc) return;
      llmLastError = err.message;
      llmReady = false;
      llmLoading = false;
      workerProc = null;
      workerReadyPromise = null;
      rejectAllPending(err.message);
    });
  });

  return workerReadyPromise;
}

async function sendWorkerCommand(
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  await ensureWorker();
  if (!workerProc || workerProc.killed || !workerProc.stdin.writable) {
    throw new Error('Local LLM worker stdin is not writable');
  }

  const proc = workerProc;
  const id = nextReqId++;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingReqs.delete(id);
      const reason = `Local LLM worker timed out after ${timeoutMs}ms`;
      if (workerProc === proc) {
        llmLastError = reason;
        llmReady = false;
        llmLoading = false;
        workerProc = null;
        workerReadyPromise = null;
        rejectAllPending(reason);
        try {
          proc.kill();
        } catch {
          // Ignore kill errors on already exited process
        }
      }
      reject(new LocalLlmTimeoutError(reason));
    }, timeoutMs);

    pendingReqs.set(id, { resolve, reject, timer });
    proc.stdin.write(`${JSON.stringify({ ...payload, id })}\n`, (err) => {
      if (err) {
        clearTimeout(timer);
        if (pendingReqs.delete(id)) {
          reject(err);
        }
      }
    });
  });
}

let warmupPromise: Promise<boolean> | null = null;

export async function warmupLocalLlm(): Promise<boolean> {
  const modelPath = resolveLocalLlmModelPath();
  if (!modelPath || !fs.existsSync(WORKER_SCRIPT)) return false;
  if (llmReady) return true;
  if (warmupPromise) return warmupPromise;
  let run: Promise<boolean> | null = null;
  run = (async (): Promise<boolean> => {
    try {
      const runWarmup = async (): Promise<boolean> => {
        // A queued prompt may have already readied the model while we waited.
        if (llmReady) return true;
        llmLoading = true;
        try {
          await sendWorkerCommand({ cmd: 'warmup', modelPath }, 120_000);
          llmReady = true;
          return true;
        } finally {
          llmLoading = false;
        }
      };
      // Share the GPU queue with prompts; otherwise warmup can time out behind a long inference.
      return await enqueueLlmJob(runWarmup);
    } catch (err) {
      llmLastError = err instanceof Error ? err.message : String(err);
      console.warn('[Local LLM] Background warmup skipped:', llmLastError);
      return false;
    } finally {
      if (warmupPromise === run) {
        warmupPromise = null;
      }
    }
  })();
  warmupPromise = run;
  return run;
}

async function runStructuredJsonPrompt<T>(params: {
  systemPrompt: string;
  userPrompt: string;
  schema: GbnfJsonSchema;
  maxTokens: number;
  temperature?: number;
  timeoutMs?: number;
  /** Absolute epoch deadline, including time spent waiting in the GPU queue. */
  deadlineMs?: number;
  probeAfterMs?: number;
  minCharsAtProbe?: number;
}): Promise<{ data: T; modelLabel: string }> {
  const modelPath = resolveLocalLlmModelPath();
  if (!modelPath) {
    throw new Error('ローカルLLMモデル（.hf-cache/llm/*.gguf）が見つかりません。');
  }
  const modelLabel = path.basename(modelPath).replace(/\.gguf$/i, '');

  const execute = async (): Promise<{ data: T; modelLabel: string }> => {
    llmLoading = !llmReady;
    try {
      const baseTimeoutMs = params.timeoutMs ?? 120_000;
      if (params.deadlineMs !== undefined && params.deadlineMs <= Date.now()) {
        throw new LocalLlmTimeoutError('ローカルAIの解析待ち時間が上限を超えました。');
      }
      // Queue wait must consume the same budget as inference, not add to it.
      const timeoutMs =
        params.deadlineMs === undefined
          ? baseTimeoutMs
          : Math.min(baseTimeoutMs, Math.max(1, params.deadlineMs - Date.now()));
      const res = await sendWorkerCommand(
        {
          cmd: 'prompt_json',
          modelPath,
          systemPrompt: params.systemPrompt,
          userPrompt: params.userPrompt,
          schema: params.schema,
          maxTokens: params.maxTokens,
          temperature: params.temperature ?? 0.2,
          timeoutMs,
          probeAfterMs: params.probeAfterMs,
          minCharsAtProbe: params.minCharsAtProbe,
        },
        // The worker starts its own timer after model load; keep enough grace
        // for a cold restart without extending the normal timeout budget.
        timeoutMs + 30_000,
      );
      llmReady = true;
      const raw = String(res.raw || '');
      const parsed = safeParseJson<T>(raw);
      return { data: parsed, modelLabel };
    } finally {
      llmLoading = false;
    }
  };

  return enqueueLlmJob(execute);
}

// --- Ultra-lean, fast GBNF JSON Schemas (zero boilerplate, high intelligence density) ---

function buildLocalAnalyzeSchema(questionCount: number): GbnfJsonSchema {
  const count = Math.max(1, questionCount);
  return {
    type: 'object',
    properties: {
      title: { type: 'string' },
      mainTheme: { type: 'string' },
      thesisSummary: { type: 'string' },
      overallAdvice: { type: 'string' },
      reviewMonologue: { type: 'string' },
      solutions: {
        type: 'array',
        minItems: count,
        maxItems: count,
        items: {
          type: 'object',
          properties: {
            questionId: { type: 'string' },
            correctChoiceId: { type: 'string' },
            modelAnswer: { type: 'string' },
            explanation: { type: 'string' },
            solvingMonologue: { type: 'string' },
          },
        },
      },
    },
  };
}

function buildLocalPassageSchema(
  paragraphCount: number,
  includeNotes: boolean,
): GbnfJsonSchema {
  const props: Record<string, GbnfJsonSchema> = {
    title: { type: 'string' },
    paragraphs: {
      type: 'array',
      minItems: paragraphCount,
      maxItems: paragraphCount,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          underlineQuote: { type: 'string' },
        },
      },
    },
  };
  if (includeNotes) {
    props.notes = { type: 'string' };
  }
  return { type: 'object', properties: props };
}

function buildLocalQuestionsSchema(
  choiceCount: number,
  descCount: number,
  rubricCount: number,
): GbnfJsonSchema {
  const props: Record<string, GbnfJsonSchema> = {};
  if (choiceCount > 0) {
    props.choiceQuestions = {
      type: 'array',
      minItems: choiceCount,
      maxItems: choiceCount,
      items: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          choices: {
            type: 'array',
            minItems: 4,
            maxItems: 4,
            items: { type: 'string' },
          },
          correctIdx: { type: 'integer' },
          explanation: { type: 'string' },
        },
      },
    };
  }
  if (descCount > 0) {
    props.descriptiveQuestions = {
      type: 'array',
      minItems: descCount,
      maxItems: descCount,
      items: {
        type: 'object',
        properties: {
          prompt: { type: 'string' },
          modelAnswer: { type: 'string' },
          rubric: {
            type: 'array',
            minItems: Math.max(2, rubricCount),
            maxItems: Math.max(2, rubricCount),
            items: { type: 'string' },
          },
          explanation: { type: 'string' },
        },
      },
    };
  }
  return { type: 'object', properties: props };
}

const LOCAL_GRADE_SCHEMA: GbnfJsonSchema = {
  type: 'object',
  properties: {
    overallDiagnosis: { type: 'string' },
    grades: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        properties: {
          questionId: { type: 'string' },
          earnedPoints: { type: 'integer' },
          feedback: { type: 'string' },
          solvingMonologue: { type: 'string' },
        },
      },
    },
  },
};

const LOCAL_CHAT_SCHEMA: GbnfJsonSchema = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    citedStepNumber: { type: 'integer' },
    citedQuote: { type: 'string' },
    followUpSuggestions: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string' } },
  },
};

/**
 * Hybrid API-free Exam Analyzer:
 * 1. For images/PDFs: RapidOCR extracts ordered text lines + exact pixel bounding boxes.
 * 2. Deterministic structural analyzer builds 100% verbatim blocks, questions, discourse-marker
 *    steps, and exact quote-verified annotations in <5ms.
 * 3. Local Qwen2.5-7B-Instruct GPU solves every question, synthesizes thesis/theme, and writes
 *    problem-specific solving & review live commentary (~250 tokens — fast even on battery!).
 * 4. For images/PDFs: pins every annotation quote onto exact OCR box_2d / boxes_2d + readingTrack.
 */
export async function analyzeExamLocally(params: {
  subjectHint: Subject | 'auto';
  pageImages?: PageImageData[];
  rawText?: string;
  userFocusNote?: string;
}): Promise<ExamSession> {
  let effectiveText = (params.rawText ?? '').trim();
  let ocrPages: OcrPageResult[] = [];

  if (params.pageImages && params.pageImages.length > 0 && !effectiveText) {
    if (!isLocalOcrAvailable()) {
      throw new Error('画像・PDFのローカルOCR環境が見つかりません。テキスト入力タブをお試しください。');
    }
    ocrPages = await extractExamOcrFromPages(params.pageImages);
    effectiveText = ocrPages
      .map((p) => (ocrPages.length > 1 ? `--- Page ${p.pageIndex + 1} ---\n${p.fullText}` : p.fullText))
      .join('\n\n')
      .trim();

    if (!effectiveText) {
      throw new Error('画像から文字を読み取れませんでした。解像度の高い画像で再度お試しください。');
    }
  }

  const subject = detectSubjectFromText(effectiveText, params.subjectHint);
  const baseSession = buildLocalHeuristicSession({
    subjectHint: subject,
    rawText: effectiveText,
    pageImages: params.pageImages,
    userFocusNote: params.userFocusNote,
    usedModel: 'ローカル構造解析＋RapidOCR',
  });

  if (!isLocalLlmAvailable()) {
    const degraded = ocrPages.length > 0 ? enrichSessionWithOcrBoxes(baseSession, ocrPages) : baseSession;
    return {
      ...degraded,
      analysisWarning:
        'ローカルAIモデルが利用できないため、構造解析のみの簡易結果を表示しています。',
    };
  }

  const analyzeBudgetMs = getAnalyzeTimeoutMs();
  const analyzeDeadlineMs = Date.now() + analyzeBudgetMs;

  const blocksSummary = baseSession.blocks.map((b) => `[${b.id}] ${b.text}`).join('\n');
  const questionsSummary = baseSession.questions
    .map((q) => {
      const ch = q.choices?.map((c) => `  [${c.id}] ${c.label} ${c.text}`).join('\n') ?? '';
      return `[${q.id}] ${q.numberLabel} (${q.type}): ${q.prompt}${ch ? `\n${ch}` : ''}`;
    })
    .join('\n');

  const systemPrompt = `あなたは日本の大学受験トップ講師（${SUBJECT_META[subject].name}）です。${JP_STRICT_RULE}
与えられた本文と設問を精読し、JSONで簡潔に解答・解説・実況コメントを返してください。
- title: 簡潔な問題タイトル（18字以内）
- mainTheme: 主題（25字以内）
- thesisSummary: 筆者の要旨（60字以内）
- overallAdvice: 本番で再現できる鉄則（50字以内）
- reviewMonologue: 講師の話し言葉での締めくくり実況（70字以内）
- solutions: 全設問の配列。選択問題は correctChoiceId に必ず実在する選択肢ID（例: "q1_c2"）、記述問題は ""。solvingMonologue は「なぜ正解か・他がなぜ誤りか」を話し言葉70字以内で。`;

  const userPrompt = `${params.userFocusNote ? `要望: ${params.userFocusNote}\n` : ''}=== 本文 ===\n${blocksSummary.slice(0, 2400)}\n=== 設問 ===\n${questionsSummary.slice(0, 1200)}`;

  try {
    const analyzeSchema = buildLocalAnalyzeSchema(baseSession.questions.length);
    const { data, modelLabel } = await runStructuredJsonPrompt<{
      title?: string;
      mainTheme?: string;
      thesisSummary?: string;
      overallAdvice?: string;
      reviewMonologue?: string;
      solutions?: Array<{
        questionId?: string;
        correctChoiceId?: string;
        modelAnswer?: string;
        explanation?: string;
        solvingMonologue?: string;
      }>;
    }>({
      systemPrompt,
      userPrompt,
      schema: analyzeSchema,
      maxTokens: 680,
      temperature: 0.2,
      timeoutMs: analyzeBudgetMs,
      deadlineMs: analyzeDeadlineMs,
    });

    const solMap = new Map(
      (data.solutions ?? [])
        .filter((s) => s && s.questionId)
        .map((s) => [s.questionId!, s]),
    );

    const enrichedQuestions: ExamQuestion[] = baseSession.questions.map((q, idx) => {
      const sol = solMap.get(q.id) ?? data.solutions?.[idx];
      if (!sol) return q;

      let validChoiceId = q.correctChoiceId;
      if (q.type === 'choice' && q.choices && q.choices.length > 0) {
        const direct = q.choices.find((c) => c.id === sol.correctChoiceId);
        const byLabel = !direct
          ? q.choices.find((c) => sol.modelAnswer?.includes(c.label))
          : undefined;
        validChoiceId = (direct ?? byLabel ?? q.choices[0]).id;
      }

      const pickedChoice = q.choices?.find((c) => c.id === validChoiceId);
      const choiceBreakdowns: ChoiceBreakdown[] | undefined =
        q.type === 'choice' && q.choices && validChoiceId
          ? q.choices.map((c) => ({
              choiceId: c.id,
              verdict: c.id === validChoiceId ? 'correct' : 'wrong',
              reason:
                c.id === validChoiceId
                  ? sol.explanation?.trim() || '本文の根拠と一致する正解。'
                  : '本文の主張や条件とズレがあるため消去対象。',
            }))
          : q.choiceBreakdowns;

      return {
        ...q,
        correctChoiceId: validChoiceId,
        modelAnswer:
          q.type === 'choice'
            ? pickedChoice?.label || sol.modelAnswer?.trim() || q.modelAnswer
            : sol.modelAnswer?.trim() || q.modelAnswer,
        explanationSummary: sol.explanation?.trim() || q.explanationSummary,
        choiceBreakdowns,
      };
    });

    // Upgrade solving & review steps with the real LLM answers and monologues
    const enrichedSteps: CommentaryStep[] = baseSession.steps.map((step) => {
      if (step.phase === 'solving' && step.relatedQuestionId) {
        const qIdx = enrichedQuestions.findIndex((item) => item.id === step.relatedQuestionId);
        const q = qIdx >= 0 ? enrichedQuestions[qIdx] : undefined;
        const sol = solMap.get(step.relatedQuestionId) ?? (qIdx >= 0 ? data.solutions?.[qIdx] : undefined);
        const updatedAnnotations: Annotation[] = step.annotations.filter(
          (a) => a.kind !== 'check' && a.kind !== 'strike',
        );
        if (q?.type === 'choice' && q.choices && q.correctChoiceId) {
          for (const choice of q.choices) {
            if (!choice.text) continue;
            const isCorrect = choice.id === q.correctChoiceId;
            const reason = q.choiceBreakdowns?.find((b) => b.choiceId === choice.id)?.reason;
            const decisiveQuote = pickDecisiveChoicePhrase(choice.text, reason, isCorrect);
            if (!decisiveQuote) continue;
            updatedAnnotations.push({
              id: `llm_${isCorrect ? 'chk' : 'str'}_${choice.id}`,
              kind: isCorrect ? 'check' : 'strike',
              color: isCorrect ? 'crimson' : 'slate',
              category: 'evidence',
              target: {
                blockId: choice.id,
                quote: decisiveQuote,
              },
              label: isCorrect ? `○${q.numberLabel}正解` : '×誤り',
            });
          }
        }
        return {
          ...step,
          monologue: sol?.solvingMonologue?.trim() || step.monologue,
          annotations: updatedAnnotations,
        };
      }
      if (step.phase === 'review' && data.reviewMonologue?.trim()) {
        return {
          ...step,
          monologue: data.reviewMonologue.trim(),
        };
      }
      return step;
    });

    const readingMap: ReadingMap = {
      ...baseSession.readingMap,
      mainTheme: data.mainTheme?.trim() || data.title?.trim() || baseSession.readingMap.mainTheme,
      thesisSummary: data.thesisSummary?.trim() || baseSession.readingMap.thesisSummary,
      overallAdvice: data.overallAdvice?.trim() || baseSession.readingMap.overallAdvice,
    };

    const session: ExamSession = {
      ...baseSession,
      title: data.title?.trim() || baseSession.title,
      subtitle: `${SUBJECT_META[subject].name}（ローカルAI解析）`,
      questions: enrichedQuestions,
      steps: ensureAllChoicesMarked(enrichedQuestions, enrichedSteps),
      readingMap,
      usedModel: `ローカルAI (${modelLabel})`,
    };

    return ocrPages.length > 0 ? enrichSessionWithOcrBoxes(session, ocrPages) : session;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    // Overload is actionable and must not be hidden behind a degraded session.
    if (err instanceof LocalLlmBusyError) throw err;
    console.warn('[Local LLM] analyze fallback triggered:', reason);
    const degraded = ocrPages.length > 0 ? enrichSessionWithOcrBoxes(baseSession, ocrPages) : baseSession;
    const isTimeout =
      err instanceof LocalLlmTimeoutError || /timed out|時間内|上限を超え/.test(reason);
    return {
      ...degraded,
      analysisWarning: isTimeout
        ? 'ローカルAIの解析が時間内に完了しなかったため、構造解析のみの簡易結果を表示しています。もう一度お試しください。'
        : 'ローカルAIの解析に失敗したため、構造解析のみの簡易結果を表示しています。もう一度お試しください。',
    };
  }
}

function measurePassageUnits(blocks: PassageBlock[], subject: Subject): number {
  const mainText = blocks
    .filter((b) => b.label !== '注')
    .map((b) => b.text)
    .join(' ')
    .trim();
  if (!mainText) return 0;
  if (subject === 'english') {
    return mainText.split(/\s+/).filter(Boolean).length;
  }
  return mainText.replace(/\s+/g, '').length;
}

function pickFallbackUnderlineClause(text: string, subject: Subject): string | null {
  const clean = text.trim();
  if (!clean) return null;
  if (subject === 'english') {
    const sentences = clean.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length >= 25);
    const picked = sentences[sentences.length > 1 ? 1 : 0] ?? clean;
    const words = picked.split(/\s+/);
    const clause = words.slice(0, Math.min(18, words.length)).join(' ').replace(/[,;:.!?]+$/, '');
    return clause.length >= 16 && clean.includes(clause) ? clause : null;
  }
  const sentences = clean.split(/(?<=[。！？])/).map((s) => s.trim()).filter((s) => s.length >= 10);
  const picked = sentences[sentences.length > 1 ? Math.floor(sentences.length / 2) : 0] ?? clean;
  const maxLen = subject === 'kanbun' ? 22 : 42;
  const trimmed = picked.replace(/[。！？]+$/, '');
  const clause = trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen);
  return clause.length >= 6 && clean.includes(clause) ? clause : null;
}

function buildParagraphPlan(bp: ExamBlueprint): string {
  if (bp.subject === 'english') {
    return [
      'P1: Concrete modern context or intriguing observation + conventional view (100-150 words).',
      'P2: Counter-perspective with discourse marker ("Yet / However") + core concept or paradox.',
      'P3: Specific empirical study, historical case, or contrasting example with clear causal detail.',
      'P4: Deeper mechanism, social/psychological implication, or extension of the argument.',
      'P5: Nuanced concession ("Still / Of course") + boundary condition or qualification.',
      'P6: Synthesis & forward-looking conclusion ("Ultimately / Therefore") articulating the thesis.',
    ]
      .slice(0, bp.paragraphCount)
      .join('\n');
  }
  if (bp.subject === 'classical_jp') {
    return [
      '第1段落: 時代・場面設定と登場人物の導入（敬語・季節の情景）。',
      '第2段落: 出来事の展開と会話・心理のすれ違い（主語交代・接続助詞「を・に・ば・ど」）。',
      '第3段落: 転機となる諭し・対話（敬語・助動詞の重要表現を含む）。',
      '第4段落: 和歌の詠出または核心的な問い直しによる場面の深化。',
      '第5段落: 登場人物の悟り・返歌・心情の変化。',
      '第6段落: 余韻ある結末と語り手の結び（「〜とぞ語り伝へける」等）。',
    ]
      .slice(0, bp.paragraphCount)
      .join('\n');
  }
  if (bp.subject === 'kanbun') {
    return [
      '第1段落: 人物・状況の提示と発端の出来事。',
      '第2段落: 対話・疑問・反語などの重要句形による問題提起。',
      '第3段落: 対句・比喩・再読文字を用いた核心的な論証または教訓の提示。',
      '第4段落: 逆説的転換または実例による議論の深化。',
      '第5段落: 相手の悟り・行動の変化、または歴史的帰結。',
      '第6段落: 評者の論評・結語による主題の総括。',
    ]
      .slice(0, bp.paragraphCount)
      .join('\n');
  }
  return [
    '第1段落: 身近な現象・歴史的背景からの問題提起と一般通説の提示。',
    '第2段落: 「しかし」「ところが」による転換と、通説が見落としている核心的視点の提示。',
    '第3段落: 具体的な事例・比較・対比（A⇔B）による論理の掘り下げ。',
    '第4段落: 構造的な帰結や別領域への展開による議論の多層化。',
    '第5段落: 安易な反論を退ける留保（「もちろん」「とはいえ」）と視点の止揚。',
    '第6段落: 「つまり」「結局のところ」による筆者の結論と現代的意義の総括。',
  ]
    .slice(0, bp.paragraphCount)
    .join('\n');
}

function allocatePoints(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(100 / count);
  const rem = 100 - base * count;
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? base + rem : base));
}

export async function generateExamLocally(params: {
  subject: Subject;
  difficulty: DifficultyLevel;
  format: QuestionFormatPreference;
  topic?: string;
}): Promise<GeneratedExamDraft> {
  const subjectMeta = SUBJECT_META[params.subject];
  const trimmedTopic = (params.topic ?? '').trim();
  const isCustomFreeTopic =
    trimmedTopic.length > 0 && !subjectMeta.presets.includes(trimmedTopic);

  // For standard / preset requests (or classical/kanbun where local 7B models frequently
  // leak modern phrasing or Mandarin grammar over 1,000+ chars), immediately serve our
  // curated 16-profile authentic university-entrance-exam bank (zero timeout wait,
  // guaranteed real-exam length, distinct 4-tier difficulty passages & rubrics).
  if (
    !isLocalLlmAvailable() ||
    !isCustomFreeTopic ||
    params.subject === 'classical_jp' ||
    params.subject === 'kanbun'
  ) {
    return buildLocalFallbackExamDraft(params);
  }

  const diffMeta = DIFFICULTY_META[params.difficulty];
  const bp = getExamBlueprint(params.subject, params.difficulty);
  const topicText = trimmedTopic;
  const isEn = params.subject === 'english';
  const jpNums = ['一', '二', '三', '四', '五', '六'];

  const notesRule = '各段落は自然な入試本番の長文として十分な分量で執筆すること。';

  // --- STAGE 1: Full-length authentic exam passage + underlines + notes ---
  const passageSystemPrompt = `あなたは日本の難関大学入試の出題委員です。${JP_STRICT_RULE}
実際の大学入試本番に匹敵する本格的な完全オリジナル本文（${bp.totalLengthGuide}）をJSONで作成してください。
【最重要】短い要約にせず、全${bp.paragraphCount}段落それぞれを「${bp.perParagraphGuide}」の十分な分量で緻密に書いてください。

- 科目: ${subjectMeta.name}
- 難易度: ${diffMeta.label}
- テーマ: ${topicText}
- 目標文章量: ${bp.totalLengthGuide}

${bp.passageProfile}

【段落構成プラン（全${bp.paragraphCount}段落）】
${buildParagraphPlan(bp)}

【出力ルール】
- paragraphs は必ず${bp.paragraphCount}個作成する。
- 第2〜第${Math.min(4, bp.paragraphCount)}段落の underlineQuote には、その段落 text 内に一字一句そのまま存在する重要な傍線部候補（現代文・古文は18〜42字、漢文は8〜20字、英語は8〜18語）を入れる。それ以外は "" 可。
- ${notesRule}`;

  try {
    const stage1 = await runStructuredJsonPrompt<{
      title?: string;
      paragraphs?: Array<{
        text?: string;
        underlineQuote?: string;
      }>;
      notes?: string;
    }>({
      systemPrompt: passageSystemPrompt,
      userPrompt: `テーマ「${topicText}」で、${diffMeta.label}の${subjectMeta.name}入試本文（全${bp.paragraphCount}段落・${bp.totalLengthGuide}）を十分な分量で作成してください。`,
      schema: buildLocalPassageSchema(bp.paragraphCount, bp.includeNotes),
      maxTokens: 1500,
      temperature: 0.5,
      timeoutMs: 55_000,
      probeAfterMs: 10_000,
      minCharsAtProbe: 110,
    });

    const rawParas = (stage1.data.paragraphs ?? [])
      .map((p) => ({
        text: (p.text || '').trim(),
        underlineQuote: (p.underlineQuote || '').trim(),
      }))
      .filter((p) => p.text.length >= 20);

    if (rawParas.length < 3) {
      return buildLocalFallbackExamDraft(params);
    }

    const underlineLetters = isEn ? ['(A)', '(B)', '(C)'] : ['A', 'B', 'C'];
    let ulCursor = 0;
    const underlineSummaryLines: string[] = [];

    const blocks: PassageBlock[] = rawParas.map((p, idx) => {
      const id = `p${idx + 1}`;
      const label = isEn ? `P${idx + 1}` : jpNums[idx] ?? `${idx + 1}`;
      let underlines: Array<{ label: string; quote: string }> | undefined;

      if (ulCursor < underlineLetters.length) {
        let quote = '';
        if (
          p.underlineQuote &&
          p.underlineQuote.length >= 6 &&
          p.text.includes(p.underlineQuote)
        ) {
          quote = p.underlineQuote;
        } else if (idx >= 1 && idx <= 3 && ulCursor < 2) {
          quote = pickFallbackUnderlineClause(p.text, params.subject) ?? '';
        }
        if (quote) {
          const ulLabel = underlineLetters[ulCursor++];
          underlines = [{ label: ulLabel, quote }];
          underlineSummaryLines.push(`傍線部${ulLabel}（${label}）: 「${quote}」`);
        }
      }

      return {
        id,
        label,
        text: p.text,
        underlines,
      };
    });

    // Enforce authentic exam scale (reject accidental tiny stubs cleanly)
    const measuredUnits = measurePassageUnits(blocks, params.subject);
    if (measuredUnits < Math.round(bp.minLengthUnits * 0.5)) {
      console.warn(
        `[Local LLM] Generated passage too short (${measuredUnits} ${bp.lengthUnit} < ${Math.round(bp.minLengthUnits * 0.5)}), using rich difficulty-calibrated fallback`,
      );
      return buildLocalFallbackExamDraft(params);
    }

    const notesClean = (stage1.data.notes || '').trim();
    if (bp.includeNotes && notesClean.length >= 6) {
      blocks.push({
        id: `p${blocks.length + 1}`,
        label: '注',
        text: notesClean.startsWith('【注】') ? notesClean : `【注】${notesClean}`,
      });
    }

    // --- STAGE 2: Difficulty-calibrated exam questions grounded in the generated passage ---
    const qTypes = resolveQuestionTypesForFormat(bp, params.format);
    const choiceCount = qTypes.filter((t) => t === 'choice').length;
    const descCount = qTypes.filter((t) => t === 'descriptive').length;

    const passageForQ = blocks
      .map((b) => `[${b.label ?? b.id}]\n${b.text}`)
      .join('\n\n')
      .slice(0, 2400);

    const questionSystemPrompt = `あなたは日本の難関大学入試の出題委員です。${JP_STRICT_RULE}
与えられた${subjectMeta.name}（${diffMeta.label}）の本文と傍線部に基づき、入試本番と同等水準の設問をJSONで作成してください。

${bp.questionProfile}

【構成要件】
${choiceCount > 0 ? `- choiceQuestions: 必ず${choiceCount}問。各問4択（番号記号①〜④は付けない）、correctIdx は0〜3の整数、explanation は簡潔な根拠解説（60字以内）。` : ''}
${descCount > 0 ? `- descriptiveQuestions: 必ず${descCount}問。字数制限目安は${bp.descriptiveMaxChars}字前後。modelAnswer は模範解答、rubric は${bp.rubricCount}個の具体的採点基準、explanation は簡潔な解説（60字以内）。` : ''}
- 傍線部（${underlineSummaryLines.length > 0 ? underlineSummaryLines.map((l) => l.split('（')[0]).join('・') : '本文の重要表現'}）や段落展開を必ず設問に組み込み、難易度「${diffMeta.label}」らしい思考力を問うこと。`;

    const stage2 = await runStructuredJsonPrompt<{
      choiceQuestions?: Array<{
        prompt?: string;
        choices?: string[];
        correctIdx?: number;
        explanation?: string;
      }>;
      descriptiveQuestions?: Array<{
        prompt?: string;
        modelAnswer?: string;
        rubric?: string[];
        explanation?: string;
      }>;
    }>({
      systemPrompt: questionSystemPrompt,
      userPrompt: `【本文】\n${passageForQ}\n\n${underlineSummaryLines.length > 0 ? `【設定済み傍線部】\n${underlineSummaryLines.join('\n')}\n\n` : ''}上記の本文に対し、${diffMeta.label}レベルの設問を作成してください。`,
      schema: buildLocalQuestionsSchema(choiceCount, descCount, bp.rubricCount),
      maxTokens: 1050,
      temperature: 0.35,
      timeoutMs: 55_000,
      probeAfterMs: 10_000,
      minCharsAtProbe: 100,
    });

    const labels = ['①', '②', '③', '④'];
    const rawChoiceQs = stage2.data.choiceQuestions ?? [];
    const rawDescQs = stage2.data.descriptiveQuestions ?? [];

    const assembledQuestions: ExamQuestion[] = [];
    const pts = allocatePoints(qTypes.length);
    let cPtr = 0;
    let dPtr = 0;

    for (let i = 0; i < qTypes.length; i++) {
      const qId = `q${i + 1}`;
      const numberLabel = isEn ? `Q${i + 1}` : `問${i + 1}`;
      const points = pts[i] ?? 25;

      if (qTypes[i] === 'choice') {
        const cq = rawChoiceQs[cPtr++];
        const cleanChoices = (cq?.choices ?? [])
          .map((t) => t.replace(/^[①②③④]\s*/, '').trim())
          .filter((t) => t.length >= 2)
          .slice(0, 4);
        if (!cq || cleanChoices.length < 4) {
          return buildLocalFallbackExamDraft(params);
        }
        const correctIdx = Math.max(0, Math.min(3, Number(cq.correctIdx) || 0));
        const choiceObjs = cleanChoices.map((text, ci) => ({
          id: `${qId}_c${ci + 1}`,
          label: labels[ci] ?? `(${ci + 1})`,
          text,
        }));
        const correctChoiceId = choiceObjs[correctIdx]?.id ?? choiceObjs[0].id;
        assembledQuestions.push({
          id: qId,
          numberLabel,
          type: 'choice',
          prompt: cq.prompt?.trim() || '本文の内容と合致するものとして最も適切なものを一つ選べ。',
          points,
          choices: choiceObjs,
          correctChoiceId,
          modelAnswer: choiceObjs[correctIdx]?.label ?? '①',
          explanationSummary: cq.explanation?.trim() || '本文の根拠と照合して正解を確定します。',
          choiceBreakdowns: choiceObjs.map((c) => ({
            choiceId: c.id,
            verdict: c.id === correctChoiceId ? 'correct' : 'wrong',
            reason:
              c.id === correctChoiceId
                ? cq.explanation?.trim() || '本文の根拠と一致する正解。'
                : '本文の記述とズレ・言い過ぎがあるため消去。',
          })),
        });
      } else {
        const dq = rawDescQs[dPtr++];
        if (!dq || !dq.prompt?.trim()) {
          return buildLocalFallbackExamDraft(params);
        }
        const rubricList = (dq.rubric ?? [])
          .map((r) => r.trim())
          .filter(Boolean)
          .slice(0, 4);
        const scoringRubric =
          rubricList.length > 0
            ? rubricList.map((point, ri, arr) => ({
                point,
                weight:
                  ri === arr.length - 1
                    ? points - Math.floor(points / arr.length) * (arr.length - 1)
                    : Math.floor(points / arr.length),
              }))
            : [{ point: '本文の根拠・対比構造の的確な言語化', weight: points }];

        assembledQuestions.push({
          id: qId,
          numberLabel,
          type: 'descriptive',
          prompt: dq.prompt.trim(),
          points,
          maxChars: bp.descriptiveMaxChars,
          modelAnswer: dq.modelAnswer?.trim() || blocks[blocks.length - 1].text.slice(0, bp.descriptiveMaxChars),
          scoringRubric,
          explanationSummary: dq.explanation?.trim() || '本文の根拠要素を因果・対比の型で組み合わせて記述します。',
        });
      }
    }

    return normalizeGeneratedDraft(
      {
        title: stage1.data.title?.trim() || `${subjectMeta.name}「${topicText}」`,
        subtitle: `${subjectMeta.name}（${diffMeta.shortLabel}・ローカルAI作問）`,
        writingDirection: subjectMeta.defaultDirection,
        targetMinutes: bp.targetMinutes,
        blocks,
        questions: assembledQuestions,
      },
      {
        subject: params.subject,
        difficulty: params.difficulty,
        usedModel: `ローカルAI (${stage1.modelLabel})`,
      },
    );
  } catch (err) {
    if (err instanceof LocalLlmBusyError) throw err;
    console.warn('[Local LLM] generateExam fallback triggered:', err instanceof Error ? err.message : err);
    return buildLocalFallbackExamDraft(params);
  }
}

export async function gradeAndCommentaryLocally(params: {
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
  usedModel: string;
}> {
  const fallback = buildLocalFallbackGrading(params);
  if (!isLocalLlmAvailable()) {
    return fallback;
  }

  // Only invoke local LLM when at least one descriptive question was actually answered;
  // choice-only or blank descriptive submissions are already graded with 100% precision in <10ms.
  const answeredDescriptives = params.questions.filter(
    (q) => q.type === 'descriptive' && Boolean((params.userAnswers[q.id] ?? '').trim()),
  );
  if (answeredDescriptives.length === 0) {
    return fallback;
  }

  const summary = answeredDescriptives
    .map((q) => {
      const userAns = (params.userAnswers[q.id] ?? '').trim();
      return `[${q.id}] ${q.numberLabel}(${q.points}点): ${q.prompt}\n模範解答: ${q.modelAnswer}\n採点基準: ${q.scoringRubric?.map((r) => `${r.point}(${r.weight}点)`).join(' / ') || 'なし'}\n受験生解答: ${userAns}`;
    })
    .join('\n\n');

  const systemPrompt = `あなたは日本の大学受験トップ講師（${SUBJECT_META[params.subject].name}）です。${JP_STRICT_RULE}
受験生の記述解答を採点基準に照らして簡潔に採点し、JSONで返してください。
- grades には各記述設問の questionId、earnedPoints（0〜配点）、簡潔な feedback（45字以内）、solvingMonologue（受験生の解答に触れた一言解説55字以内）を入れる。
- overallDiagnosis は全体の講評（50字以内）。`;

  const userPrompt = `タイトル: ${params.title}\n\n=== 採点対象の記述解答 ===\n${summary.slice(0, 1500)}`;

  try {
    const { data, modelLabel } = await runStructuredJsonPrompt<{
      overallDiagnosis?: string;
      grades?: Array<{
        questionId?: string;
        earnedPoints?: number;
        feedback?: string;
        solvingMonologue?: string;
      }>;
    }>({
      systemPrompt,
      userPrompt,
      schema: LOCAL_GRADE_SCHEMA,
      maxTokens: 280,
      temperature: 0.2,
      timeoutMs: 22_000,
      probeAfterMs: 8_000,
      minCharsAtProbe: 45,
    });

    const llmGradeMap = new Map(
      (data.grades ?? [])
        .filter((g) => g && g.questionId)
        .map((g) => [g.questionId!, g]),
    );

    const grades: QuestionGrade[] = fallback.grades.map((baseGrade) => {
      const q = params.questions.find((item) => item.id === baseGrade.questionId);
      const llmG = llmGradeMap.get(baseGrade.questionId);
      if (!q || !llmG) return baseGrade;

      const rawAns = (params.userAnswers[q.id] ?? '').trim();
      if (!rawAns) return baseGrade;

      if (q.type === 'choice') {
        return {
          ...baseGrade,
          feedback: llmG.feedback?.trim() || baseGrade.feedback,
        };
      }

      const rawEarned: unknown = llmG.earnedPoints;
      const parsedPoints =
        typeof rawEarned === 'number'
          ? rawEarned
          : typeof rawEarned === 'string' && rawEarned.trim() !== ''
            ? Number(rawEarned)
            : Number.NaN;
      const rawPoints = Number.isFinite(parsedPoints) ? parsedPoints : baseGrade.earnedPoints;
      const earned = Math.max(0, Math.min(q.points, Math.round(rawPoints)));
      return {
        ...baseGrade,
        earnedPoints: earned,
        status: earned >= q.points ? 'correct' : earned > 0 ? 'partial' : 'incorrect',
        feedback: llmG.feedback?.trim() || baseGrade.feedback,
      };
    });

    const steps: CommentaryStep[] = fallback.steps.map((st) => {
      if (st.phase === 'solving' && st.relatedQuestionId) {
        const llmG = llmGradeMap.get(st.relatedQuestionId);
        if (llmG?.solvingMonologue?.trim()) {
          return { ...st, monologue: llmG.solvingMonologue.trim() };
        }
      }
      return st;
    });

    return {
      grades,
      overallDiagnosis: data.overallDiagnosis?.trim() || fallback.overallDiagnosis,
      steps,
      readingMap: fallback.readingMap,
      usedModel: `ローカルAI (${modelLabel})`,
    };
  } catch (err) {
    if (err instanceof LocalLlmBusyError) throw err;
    console.warn('[Local LLM] grade fallback triggered:', err instanceof Error ? err.message : err);
    return fallback;
  }
}

export function buildServerContextFallbackReply(params: {
  sessionContextText: string;
  question: string;
  currentStepNumber?: number;
}): {
  reply: string;
  citedStepNumber?: number;
  citedQuote?: string;
  followUpSuggestions: string[];
} {
  const ctx = params.sessionContextText || '';
  const q = params.question.trim();

  // Extract question number first, then strip "問1" / "Q1" so "問1の③" never matches "1" as choice ①!
  const qNumMatch = q.match(/問\s*([1-9１-９])|Q\s*([1-9])/i);
  const qWithoutQNum = q.replace(/問\s*[1-9１-９]|Q\s*[1-9]|第\s*[1-9１-９]\s*問/gi, '');
  const choiceNumMatch =
    qWithoutQNum.match(/([①②③④])/) ??
    qWithoutQNum.match(/([1-4１-４])\s*(?:番|つ目|の選択肢)?/);
  const circled = ['①', '②', '③', '④'];
  let choiceLabel = '';
  if (choiceNumMatch) {
    const raw = choiceNumMatch[1];
    if (circled.includes(raw)) {
      choiceLabel = raw;
    } else {
      const idx = Number(raw.replace(/[１-４]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))) - 1;
      if (idx >= 0 && idx < 4) choiceLabel = circled[idx];
    }
  }

  const lines = ctx.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const targetQLabel = qNumMatch ? `問${qNumMatch[1] || qNumMatch[2]}` : '';

  // Try to locate the cited solving step number for this question from context lines ("STEP 7 ...")
  let citedStep = params.currentStepNumber ?? 1;
  if (targetQLabel) {
    const stepLine = lines.find((l) => l.includes('STEP') && l.includes(targetQLabel));
    const stepM = stepLine?.match(/STEP\s*(\d+)/i);
    if (stepM) citedStep = Number(stepM[1]) || citedStep;
  }

  if (choiceLabel) {
    // Prefer a step monologue or choice breakdown mentioning BOTH the target question & choice label,
    // or a specific choice breakdown line / monologue segment for that choice.
    const stepMention = lines.find(
      (l) =>
        l.includes(choiceLabel) &&
        (!targetQLabel || l.includes(targetQLabel)) &&
        (l.includes('×') || l.includes('◎') || l.includes('○') || l.includes('誤') || l.includes('未言及') || l.includes('逆')),
    );
    if (stepMention) {
      const stepM = stepMention.match(/STEP\s*(\d+)/i);
      if (stepM) citedStep = Number(stepM[1]) || citedStep;
      // Extract the specific sentence containing choiceLabel
      const sentences = stepMention.split(/(?<=[。！!])/).map((s) => s.trim()).filter(Boolean);
      const exactSentence = sentences.find((s) => s.includes(choiceLabel)) ?? stepMention;
      return {
        reply: `${targetQLabel ? `${targetQLabel}の` : ''}${choiceLabel}について確認しましょう。${exactSentence.slice(0, 150)}`,
        citedStepNumber: citedStep,
        followUpSuggestions: ['他の選択肢がダメな理由は？', '文章全体の構造を短く整理して'],
      };
    }

    // Fallback: extract the specific choice clause from the question's 選択肢 line
    const qBlockIdx = targetQLabel ? lines.findIndex((l) => l.includes(targetQLabel)) : 0;
    const scopeLines = qBlockIdx >= 0 ? lines.slice(qBlockIdx, qBlockIdx + 8) : lines;
    const choiceLine = scopeLines.find((l) => l.includes(choiceLabel));
    if (choiceLine) {
      const idx = choiceLine.indexOf(choiceLabel);
      const seg = choiceLine.slice(idx).split(/\s*\/\s*/)[0] ?? choiceLine.slice(idx, idx + 80);
      return {
        reply: `${targetQLabel ? `${targetQLabel}の` : ''}${choiceLabel}（「${seg.replace(choiceLabel, '').trim().slice(0, 55)}」）は本文の根拠と照らし合わせて確認すると、主張や条件とのズレが見えてきます。`,
        citedStepNumber: citedStep,
        followUpSuggestions: ['他の選択肢がダメな理由は？', '文章全体の構造を短く整理して'],
      };
    }
  }

  const summaryLine =
    lines.find((l) => l.includes('主張') || l.includes('要旨') || l.includes('正解') || l.includes('解説')) ??
    lines[0] ??
    '';
  return {
    reply: summaryLine
      ? `良い質問ですね！この問題のポイントは「${summaryLine.slice(0, 120)}」にあります。本文の論理マーカーと設問の根拠箇所を並べて確認してみましょう。`
      : '良い質問ですね！現在のステップの根拠箇所と本文の接続詞・対比表現を照らし合わせて確認してみましょう。',
    citedStepNumber: citedStep,
    followUpSuggestions: ['他の選択肢がダメな理由は？', '本番で同じ罠を見抜くコツは？'],
  };
}

export async function askTutorChatLocally(params: {
  subject: Subject;
  sessionContextText: string;
  question: string;
  currentStepNumber?: number;
}): Promise<{
  reply: string;
  citedStepNumber?: number;
  citedQuote?: string;
  followUpSuggestions: string[];
}> {
  if (!isLocalLlmAvailable()) {
    return buildServerContextFallbackReply(params);
  }

  const systemPrompt = `あなたは日本の大学受験トップ講師（${SUBJECT_META[params.subject].name}）です。${JP_STRICT_RULE}
受験生の質問に本文の根拠を示しながら簡潔にJSONで回答してください。
- reply: 自然な話し言葉（です・ます調、70〜130字）。
- citedStepNumber: 関連ステップ番号（1以上の整数）。
- citedQuote: 本文の短い根拠語句（なければ ""）。
- followUpSuggestions: 次の質問候補2個（各20字以内）。`;

  const clippedContext = params.sessionContextText.slice(0, 1650);
  const userPrompt = `${clippedContext}\n\n【現在 STEP ${params.currentStepNumber ?? 1}】\n質問: ${params.question}`;

  try {
    const { data } = await runStructuredJsonPrompt<{
      reply?: string;
      citedStepNumber?: number;
      citedQuote?: string;
      followUpSuggestions?: string[];
    }>({
      systemPrompt,
      userPrompt,
      schema: LOCAL_CHAT_SCHEMA,
      maxTokens: 340,
      temperature: 0.3,
      timeoutMs: 24_000,
      probeAfterMs: 9_000,
      minCharsAtProbe: 30,
    });

    return {
      reply: data.reply?.trim() || 'ご質問ありがとうございます。該当する根拠箇所をもう一度確認してみましょう。',
      citedStepNumber:
        typeof data.citedStepNumber === 'number' && Number.isFinite(data.citedStepNumber) && data.citedStepNumber >= 1
          ? Math.round(data.citedStepNumber)
          : params.currentStepNumber,
      citedQuote: typeof data.citedQuote === 'string' && data.citedQuote.trim() ? data.citedQuote.trim() : undefined,
      followUpSuggestions: Array.isArray(data.followUpSuggestions)
        ? data.followUpSuggestions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 2)
        : ['他の選択肢がダメな理由は？', '全体の論理構造を短く整理して'],
    };
  } catch (err) {
    if (err instanceof LocalLlmBusyError) throw err;
    console.warn('[Local LLM] chat fallback triggered:', err instanceof Error ? err.message : err);
    return buildServerContextFallbackReply(params);
  }
}

export async function disposeLocalLlm(): Promise<void> {
  if (workerProc && !workerProc.killed) {
    try {
      workerProc.kill();
    } catch {
      // ignore
    }
  }
  workerProc = null;
  workerReadyPromise = null;
  llmReady = false;
  llmLoading = false;
  rejectAllPending('Local LLM worker shut down');
}

process.once('exit', () => {
  void disposeLocalLlm();
});
