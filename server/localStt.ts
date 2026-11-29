import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'sttWorker.py');
const DEFAULT_STT_MODEL = (process.env.LOCAL_STT_MODEL || 'openai/whisper-small').trim();

interface PendingSttReq {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

let sttProc: ChildProcessWithoutNullStreams | null = null;
let sttBootPromise: Promise<void> | null = null;
let sttReady = false;
let sttLoading = false;
let sttDevice = '';
let sttModelName = DEFAULT_STT_MODEL;
let sttLastError: string | null = null;
let nextReqId = 1;
const pendingReqs = new Map<number, PendingSttReq>();
let sttQueue: Promise<unknown> = Promise.resolve();

function resolvePythonBin(): string | null {
  const candidates = [
    process.env.LOCAL_STT_PYTHON,
    process.env.LOCAL_OCR_PYTHON,
    path.resolve(process.cwd(), '.venv-tts', 'Scripts', 'python.exe'),
    path.resolve(process.cwd(), '.venv-tts', 'bin', 'python'),
  ].filter((p): p is string => Boolean(p));

  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

export function isLocalSttAvailable(): boolean {
  return resolvePythonBin() !== null && fs.existsSync(WORKER_SCRIPT);
}

export function getLocalSttStatus(): {
  available: boolean;
  ready: boolean;
  loading: boolean;
  model: string;
  device: string;
  error: string | null;
} {
  return {
    available: isLocalSttAvailable(),
    ready: sttReady,
    loading: sttLoading,
    model: sttModelName,
    device: sttDevice,
    error: sttLastError,
  };
}

function rejectAllPending(reason: string): void {
  for (const [, entry] of pendingReqs) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  pendingReqs.clear();
}

function ensureSttWorker(): Promise<void> {
  if (sttProc && !sttProc.killed && sttBootPromise) {
    return sttBootPromise;
  }
  const pythonBin = resolvePythonBin();
  if (!pythonBin || !fs.existsSync(WORKER_SCRIPT)) {
    return Promise.reject(new Error('ローカル音声認識（Whisper）環境が見つかりません。'));
  }

  sttLastError = null;
  const proc = spawn(pythonBin, ['-u', WORKER_SCRIPT], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  sttProc = proc;

  sttBootPromise = new Promise<void>((resolve, reject) => {
    let settled = false;
    const bootTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        // Avoid caching a permanently rejected boot promise (see localLlm.ts).
        if (sttProc === proc) {
          proc.kill();
          sttProc = null;
          sttBootPromise = null;
        }
        reject(new Error('Local STT worker boot timed out.'));
      }
    }, 30_000);

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as Record<string, unknown>;
        if (msg.event === 'ready') {
          if (typeof msg.model === 'string' && msg.model) sttModelName = msg.model;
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
            if (typeof msg.device === 'string' && msg.device) sttDevice = msg.device;
            if (typeof msg.model === 'string' && msg.model) sttModelName = msg.model;
            if (msg.ok) {
              entry.resolve(msg);
            } else {
              entry.reject(new Error(String(msg.error || 'Local STT worker error')));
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
      if (text && text.includes('[Local STT Worker]')) {
        console.log(text);
      }
    });

    proc.on('exit', (code) => {
      rl.close();
      const reason = `Local STT worker exited (code=${code ?? 'null'})`;
      clearTimeout(bootTimer);
      if (!settled) {
        settled = true;
        reject(new Error(reason));
      }
      // A timed-out boot clears sttProc before kill() emits exit; that late
      // event must not clear a replacement worker started afterwards.
      if (sttProc !== proc) return;
      sttLastError = reason;
      sttReady = false;
      sttLoading = false;
      sttProc = null;
      sttBootPromise = null;
      rejectAllPending(reason);
    });

    proc.on('error', (err) => {
      rl.close();
      clearTimeout(bootTimer);
      if (!settled) {
        settled = true;
        reject(err);
      }
      if (sttProc !== proc) return;
      sttLastError = err.message;
      sttReady = false;
      sttLoading = false;
      sttProc = null;
      sttBootPromise = null;
      rejectAllPending(err.message);
    });
  });

  return sttBootPromise;
}

async function sendSttCommand(
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<Record<string, unknown>> {
  await ensureSttWorker();
  if (!sttProc || sttProc.killed || !sttProc.stdin.writable) {
    throw new Error('Local STT worker stdin is not writable');
  }
  const proc = sttProc;
  const id = nextReqId++;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingReqs.delete(id);
      const reason = `Local STT timed out after ${timeoutMs}ms`;
      if (sttProc === proc) {
        sttLastError = reason;
        sttReady = false;
        sttLoading = false;
        sttProc = null;
        sttBootPromise = null;
        rejectAllPending(reason);
        try {
          proc.kill();
        } catch {
          // Ignore kill errors on already exited process
        }
      }
      reject(new Error(reason));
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

export async function warmupLocalStt(): Promise<boolean> {
  if (!isLocalSttAvailable()) return false;
  if (sttReady) return true;
  if (sttLoading) return false;

  const job = sttQueue.then(async () => {
    if (sttReady) return true;
    sttLoading = true;
    try {
      await sendSttCommand({ cmd: 'warmup' }, 180_000);
      sttReady = true;
      return true;
    } catch (err) {
      sttLastError = err instanceof Error ? err.message : String(err);
      console.warn('[Local STT] Warmup failed:', sttLastError);
      return false;
    } finally {
      sttLoading = false;
    }
  });
  sttQueue = job.catch(() => undefined);
  return job;
}

export async function transcribeLocalAudio(params: {
  audioBase64: string;
  language?: 'ja' | 'en' | 'auto';
}): Promise<{
  text: string;
  durationSec: number;
  model: string;
  device: string;
}> {
  if (!isLocalSttAvailable()) {
    throw new Error('ローカル音声認識（Whisper）環境が利用できません。');
  }
  const cleanB64 = params.audioBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '').trim();
  if (!cleanB64) {
    return { text: '', durationSec: 0, model: sttModelName, device: sttDevice || 'cpu' };
  }

  const execute = async () => {
    sttLoading = !sttReady;
    try {
      const timeoutMs = sttReady ? 30_000 : 180_000;
      const res = await sendSttCommand(
        {
          cmd: 'transcribe',
          audioBase64: cleanB64,
          language: params.language ?? 'ja',
        },
        timeoutMs,
      );
      sttReady = true;
      return {
        text: typeof res.text === 'string' ? res.text.trim() : '',
        durationSec: typeof res.durationSec === 'number' ? res.durationSec : 0,
        model: typeof res.model === 'string' ? res.model : sttModelName,
        device: typeof res.device === 'string' ? res.device : sttDevice || 'cpu',
      };
    } finally {
      sttLoading = false;
    }
  };

  const job = sttQueue.then(execute, execute);
  sttQueue = job.catch(() => undefined);
  return job;
}

export function disposeLocalStt(): void {
  if (sttProc && !sttProc.killed) {
    try {
      sttProc.kill();
    } catch {
      // ignore
    }
  }
  sttProc = null;
  sttBootPromise = null;
  sttReady = false;
  sttLoading = false;
  rejectAllPending('Local STT worker shut down');
}

process.once('exit', () => {
  disposeLocalStt();
});
