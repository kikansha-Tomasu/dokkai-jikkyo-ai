import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

export type Sbv2SpeakerId =
  | 'jvnv-F1-jp'
  | 'jvnv-F2-jp'
  | 'amitaro_normal'
  | 'Sakura_Tokujiro'
  | 'jvnv-M1-jp'
  | 'jvnv-M2-jp';

export interface Sbv2SynthesisParams {
  text: string;
  speaker: Sbv2SpeakerId;
  style?: 'Neutral' | 'Happy' | 'Surprise';
  styleWeight?: number;
  speed?: number;
  sdpRatio?: number;
  noise?: number;
  noiseW?: number;
  pitchScale?: number;
  intonationScale?: number;
}

export interface Sbv2SynthesisResult {
  samples: Float32Array;
  sampleRate: number;
  durationSec: number;
  genSec: number;
  speaker: Sbv2SpeakerId;
}

interface PendingRequest {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'sbv2Worker.py');
const VENV_WIN_PY = path.resolve(process.cwd(), '.venv-tts', 'Scripts', 'python.exe');
const VENV_UNIX_PY = path.resolve(process.cwd(), '.venv-tts', 'bin', 'python');
const CACHE_DIR = path.resolve(process.cwd(), '.hf-cache', 'hayakoe');

function resolvePythonBinary(): string | null {
  if (fs.existsSync(VENV_WIN_PY)) return VENV_WIN_PY;
  if (fs.existsSync(VENV_UNIX_PY)) return VENV_UNIX_PY;
  return null;
}

export function isSbv2Available(): boolean {
  return Boolean(resolvePythonBinary() && fs.existsSync(WORKER_SCRIPT));
}

export function isSbv2SpeakerCached(speaker: Sbv2SpeakerId): boolean {
  const customCfg = path.join(CACHE_DIR, 'custom', speaker, 'config.json');
  if (fs.existsSync(customCfg)) return true;

  const snapshotsDir = path.join(CACHE_DIR, 'hf', 'models--lemondouble--hayakoe', 'snapshots');
  if (!fs.existsSync(snapshotsDir)) return false;
  try {
    for (const snap of fs.readdirSync(snapshotsDir)) {
      const cfg = path.join(snapshotsDir, snap, 'onnx', 'speakers', speaker, 'config.json');
      if (fs.existsSync(cfg)) return true;
    }
  } catch {
    return false;
  }
  return false;
}

let workerProc: ChildProcessWithoutNullStreams | null = null;
let workerReadyPromise: Promise<void> | null = null;
let sbv2WarmReady = false;
let sbv2LastError: string | null = null;
let loadedSbv2Speakers: string[] = [];
let nextReqId = 1;
const pending = new Map<number, PendingRequest>();

export function getSbv2Status(): {
  available: boolean;
  ready: boolean;
  loadedSpeakers: string[];
  error: string | null;
} {
  return {
    available: isSbv2Available(),
    ready: sbv2WarmReady,
    loadedSpeakers: [...loadedSbv2Speakers],
    error: sbv2LastError,
  };
}

function rejectAllPending(reason: string): void {
  for (const [, entry] of pending) {
    clearTimeout(entry.timer);
    entry.reject(new Error(reason));
  }
  pending.clear();
}

function ensureWorker(): Promise<void> {
  if (workerProc && !workerProc.killed && workerReadyPromise) {
    return workerReadyPromise;
  }

  const pyBin = resolvePythonBinary();
  if (!pyBin || !fs.existsSync(WORKER_SCRIPT)) {
    return Promise.reject(new Error('Style-Bert-VITS2 worker environment (.venv-tts) not found.'));
  }

  sbv2LastError = null;
  const proc = spawn(pyBin, ['-u', WORKER_SCRIPT], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
      HAYAKOE_CACHE_DIR: CACHE_DIR,
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  workerProc = proc;

  workerReadyPromise = new Promise<void>((resolve, reject) => {
    let settled = false;
    const bootTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        // Avoid caching a permanently rejected boot promise (see localLlm.ts).
        if (workerProc === proc) {
          proc.kill();
          workerProc = null;
          workerReadyPromise = null;
        }
        reject(new Error('SBV2 worker boot timed out.'));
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
          const entry = pending.get(id);
          if (entry) {
            pending.delete(id);
            clearTimeout(entry.timer);
            if (msg.ok) {
              entry.resolve(msg);
            } else {
              entry.reject(new Error(String(msg.error || 'SBV2 worker error')));
            }
          }
        }
      } catch {
        // Ignore non-JSON line
      }
    });

    proc.stdin?.on?.('error', () => {
      // Handled via write callback and process exit listener
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text && text.includes('[SBV2 Worker]')) {
        console.log(text);
      }
    });

    proc.on('exit', (code) => {
      rl.close();
      const reason = `SBV2 worker exited (code=${code ?? 'null'})`;
      clearTimeout(bootTimer);
      if (!settled) {
        settled = true;
        reject(new Error(reason));
      }
      // A timed-out boot emits exit after its cache was cleared. Do not let
      // that stale event reset a replacement worker's state.
      if (workerProc !== proc) return;
      sbv2LastError = reason;
      sbv2WarmReady = false;
      loadedSbv2Speakers = [];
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
      sbv2LastError = err.message;
      sbv2WarmReady = false;
      loadedSbv2Speakers = [];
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
    throw new Error('SBV2 worker stdin is not writable');
  }

  const proc = workerProc;
  const id = nextReqId++;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      const reason = `SBV2 worker request timed out after ${timeoutMs}ms`;
      if (workerProc === proc) {
        sbv2LastError = reason;
        sbv2WarmReady = false;
        loadedSbv2Speakers = [];
        workerProc = null;
        workerReadyPromise = null;
        rejectAllPending(reason);
        try {
          proc.kill();
        } catch {
          // Ignore kill errors on already exited process
        }
      }
      reject(new Error(reason));
    }, timeoutMs);

    pending.set(id, { resolve, reject, timer });
    proc.stdin.write(`${JSON.stringify({ ...payload, id })}\n`, (err) => {
      if (err) {
        clearTimeout(timer);
        if (pending.delete(id)) {
          reject(err);
        }
      }
    });
  });
}

export async function warmupSbv2(speaker: Sbv2SpeakerId = 'jvnv-F1-jp'): Promise<boolean> {
  if (!isSbv2Available()) return false;
  if (loadedSbv2Speakers.includes(speaker)) return true;
  try {
    const res = await sendWorkerCommand({ cmd: 'warmup', speaker }, 120_000);
    if (Array.isArray(res.loadedSpeakers)) {
      loadedSbv2Speakers = res.loadedSpeakers.map(String);
    } else if (!loadedSbv2Speakers.includes(speaker)) {
      loadedSbv2Speakers = [...loadedSbv2Speakers, speaker];
    }
    sbv2WarmReady = true;
    return true;
  } catch (err) {
    sbv2LastError = err instanceof Error ? err.message : String(err);
    return false;
  }
}

export async function synthesizeJapaneseWithSbv2(
  params: Sbv2SynthesisParams,
): Promise<Sbv2SynthesisResult | null> {
  if (!isSbv2Available()) return null;

  const res = await sendWorkerCommand(
    {
      cmd: 'synthesize',
      text: params.text,
      speaker: params.speaker,
      style: params.style ?? 'Neutral',
      styleWeight: params.styleWeight ?? 1.0,
      speed: params.speed ?? 1.03,
      sdpRatio: params.sdpRatio ?? 0.22,
      noise: params.noise ?? 0.50,
      noiseW: params.noiseW ?? 0.68,
      pitchScale: params.pitchScale ?? 1.0,
      intonationScale: params.intonationScale ?? 1.0,
    },
    120_000,
  );

  if (Array.isArray(res.loadedSpeakers)) {
    loadedSbv2Speakers = res.loadedSpeakers.map(String);
  }
  sbv2WarmReady = true;
  const pcmB64 = String(res.pcmInt16Base64 || '');
  if (!pcmB64) {
    throw new Error('SBV2 worker returned empty PCM audio');
  }
  const buf = Buffer.from(pcmB64, 'base64');
  const count = Math.floor(buf.length / 2);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = buf.readInt16LE(i * 2) / 32768;
  }

  return {
    samples,
    sampleRate: Number(res.sampleRate || 44100),
    durationSec: Number(res.durationSec || count / 44100),
    genSec: Number(res.genSec || 0),
    speaker: params.speaker,
  };
}

export function shutdownSbv2Worker(): void {
  if (workerProc && !workerProc.killed) {
    try {
      workerProc.kill();
    } catch {
      // ignore
    }
  }
  workerProc = null;
  workerReadyPromise = null;
  sbv2WarmReady = false;
  rejectAllPending('SBV2 worker shut down');
}

process.once('exit', shutdownSbv2Worker);
