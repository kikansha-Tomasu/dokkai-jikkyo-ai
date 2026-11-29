import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type {
  AnnotationTarget,
  Box2D,
  ExamSession,
  PageImageData,
  ReadingTrackSegment,
  WritingDirection,
} from '../shared/types.ts';

export interface OcrLine {
  text: string;
  box_2d: Box2D;
  score: number;
  isVertical: boolean;
}

export interface OcrPageResult {
  pageIndex: number;
  width: number;
  height: number;
  detectedDirection: WritingDirection;
  lines: OcrLine[];
  fullText: string;
}

interface PendingRequest {
  resolve: (data: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const WORKER_SCRIPT = path.resolve(process.cwd(), 'server', 'ocrWorker.py');
const VENV_WIN_PY = path.resolve(process.cwd(), '.venv-tts', 'Scripts', 'python.exe');
const VENV_UNIX_PY = path.resolve(process.cwd(), '.venv-tts', 'bin', 'python');

function resolvePythonBinary(): string | null {
  if (fs.existsSync(VENV_WIN_PY)) return VENV_WIN_PY;
  if (fs.existsSync(VENV_UNIX_PY)) return VENV_UNIX_PY;
  return null;
}

export function isLocalOcrAvailable(): boolean {
  return Boolean(resolvePythonBinary() && fs.existsSync(WORKER_SCRIPT));
}

let workerProc: ChildProcessWithoutNullStreams | null = null;
let workerReadyPromise: Promise<void> | null = null;
let nextReqId = 1;
const pending = new Map<number, PendingRequest>();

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
    return Promise.reject(new Error('ローカルOCR環境（.venv-tts / RapidOCR）が見つかりません。'));
  }

  const proc = spawn(pyBin, ['-u', WORKER_SCRIPT], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUTF8: '1',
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
        reject(new Error('Local OCR worker boot timed out.'));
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
              entry.reject(new Error(String(msg.error || 'Local OCR worker error')));
            }
          }
        }
      } catch {
        // Ignore non-JSON stdout lines
      }
    });

    proc.stdin?.on?.('error', () => {
      // Handled via write callback and process exit listener
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8').trim();
      if (text && text.includes('[Local OCR]')) {
        console.log(text);
      }
    });

    proc.on('exit', (code) => {
      rl.close();
      const reason = `Local OCR worker exited (code=${code ?? 'null'})`;
      clearTimeout(bootTimer);
      if (!settled) {
        settled = true;
        reject(new Error(reason));
      }
      // Ignore a late exit from the timed-out boot so it cannot kill a
      // replacement worker spawned in the meantime.
      if (workerProc !== proc) return;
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
    throw new Error('Local OCR worker stdin is not writable');
  }

  const proc = workerProc;
  const id = nextReqId++;
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      const reason = `Local OCR timed out after ${timeoutMs}ms`;
      if (workerProc === proc) {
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

function stripDataUrlPrefix(dataUrl: string): string {
  const match = dataUrl.match(/^data:[^;]+;base64,([\s\S]+)$/);
  return match ? match[1].replace(/\s+/g, '') : dataUrl;
}

export async function extractExamOcrFromPages(
  pageImages: PageImageData[],
): Promise<OcrPageResult[]> {
  if (!pageImages.length) return [];
  const res = await sendWorkerCommand(
    {
      cmd: 'ocr',
      pages: pageImages.map((p) => ({
        pageIndex: p.pageIndex,
        imageBase64: stripDataUrlPrefix(p.dataUrl),
      })),
    },
    90_000,
  );
  const rawPages = Array.isArray(res.pages) ? (res.pages as OcrPageResult[]) : [];
  return rawPages;
}

function normalizeForMatch(s: string): { compact: string; origIndices: number[] } {
  const origIndices: number[] = [];
  let compact = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (/[\s\u3000、。,.・「」『』（）()[\]【】]/.test(ch)) continue;
    compact += ch.toLowerCase();
    origIndices.push(i);
  }
  return { compact, origIndices };
}

function interpolateLineSubBox(
  line: OcrLine,
  startChar: number,
  endChar: number,
): Box2D {
  const total = Math.max(1, line.text.length);
  const r0 = Math.max(0, Math.min(1, startChar / total));
  const r1 = Math.max(r0 + 1 / total, Math.min(1, endChar / total));
  const [ymin, xmin, ymax, xmax] = line.box_2d;

  if (line.isVertical) {
    const h = ymax - ymin;
    return [
      Math.round((ymin + h * r0) * 10) / 10,
      xmin,
      Math.round((ymin + h * r1) * 10) / 10,
      xmax,
    ];
  }
  const w = xmax - xmin;
  return [
    ymin,
    Math.round((xmin + w * r0) * 10) / 10,
    ymax,
    Math.round((xmin + w * r1) * 10) / 10,
  ];
}

function unionBoxes(boxes: Box2D[]): Box2D {
  let ymin = Infinity;
  let xmin = Infinity;
  let ymax = -Infinity;
  let xmax = -Infinity;
  for (const b of boxes) {
    if (b[0] < ymin) ymin = b[0];
    if (b[1] < xmin) xmin = b[1];
    if (b[2] > ymax) ymax = b[2];
    if (b[3] > xmax) xmax = b[3];
  }
  return [ymin, xmin, ymax, xmax];
}

/**
 * Matches a verbatim quote against OCR lines across all pages (including quotes that wrap across
 * two or more consecutive columns/lines) and returns exact normalized box_2d / boxes_2d coordinates.
 */
export function matchQuoteToOcrBoxes(
  quote: string,
  ocrPages: OcrPageResult[],
  occurrence = 0,
): { pageIndex: number; box_2d: Box2D; boxes_2d: Box2D[] } | null {
  const cleanQuote = quote.trim();
  if (!cleanQuote) return null;
  const qNorm = normalizeForMatch(cleanQuote).compact;
  if (!qNorm) return null;

  let hitsSeen = 0;
  let firstHit: { pageIndex: number; box_2d: Box2D; boxes_2d: Box2D[] } | null = null;

  for (const page of ocrPages) {
    // Build a flattened compact string across all lines on this page with per-char line/offset map
    const charMap: Array<{ lineIdx: number; charIdx: number }> = [];
    let pageCompact = '';

    page.lines.forEach((line, lineIdx) => {
      const { compact, origIndices } = normalizeForMatch(line.text);
      for (let i = 0; i < compact.length; i++) {
        pageCompact += compact[i];
        charMap.push({ lineIdx, charIdx: origIndices[i] });
      }
    });

    let searchFrom = 0;
    while (searchFrom < pageCompact.length) {
      const pos = pageCompact.indexOf(qNorm, searchFrom);
      if (pos === -1) break;
      const endPos = pos + qNorm.length - 1;
      const matchedSlices = new Map<number, { start: number; end: number }>();

      for (let k = pos; k <= endPos; k++) {
        const ref = charMap[k];
        if (!ref) continue;
        const cur = matchedSlices.get(ref.lineIdx);
        if (!cur) {
          matchedSlices.set(ref.lineIdx, { start: ref.charIdx, end: ref.charIdx + 1 });
        } else {
          cur.start = Math.min(cur.start, ref.charIdx);
          cur.end = Math.max(cur.end, ref.charIdx + 1);
        }
      }

      const boxes: Box2D[] = [];
      for (const [lineIdx, range] of matchedSlices) {
        const line = page.lines[lineIdx];
        if (line) {
          boxes.push(interpolateLineSubBox(line, range.start, range.end));
        }
      }

      if (boxes.length > 0) {
        const hit = {
          pageIndex: page.pageIndex,
          box_2d: unionBoxes(boxes),
          boxes_2d: boxes,
        };
        if (!firstHit) firstHit = hit;
        if (hitsSeen === occurrence) return hit;
        hitsSeen += 1;
      }

      searchFrom = pos + 1;
    }
  }

  return firstHit;
}

export function buildOcrReadingTrack(page: OcrPageResult): ReadingTrackSegment[] {
  let cursor = 0;
  return page.lines.map((line, idx) => {
    const [ymin, xmin, ymax, xmax] = line.box_2d;
    const len = Math.max(1, line.text.length);
    const startChar = cursor;
    cursor += len;
    if (line.isVertical) {
      const cx = Math.round(((xmin + xmax) / 2) * 10) / 10;
      return {
        blockId: `ocr_l${idx + 1}`,
        startChar,
        endChar: cursor,
        x1: cx,
        y1: ymin,
        x2: cx,
        y2: ymax,
        direction: 'vertical',
      };
    }
    const cy = Math.round(((ymin + ymax) / 2) * 10) / 10;
    return {
      blockId: `ocr_l${idx + 1}`,
      startChar,
      endChar: cursor,
      x1: xmin,
      y1: cy,
      x2: xmax,
      y2: cy,
      direction: 'horizontal',
    };
  });
}

/**
 * Enriches an analyzed ExamSession with exact OCR bounding boxes and smooth eye-gaze reading tracks
 * so uploaded exam images/PDFs get direct pencil-mark overlay without any cloud Vision API.
 */
export function enrichSessionWithOcrBoxes(
  session: ExamSession,
  ocrPages: OcrPageResult[],
): ExamSession {
  if (!ocrPages.length) return session;

  const enrichTarget = (t?: AnnotationTarget): AnnotationTarget | undefined => {
    if (!t) return undefined;
    if (t.box_2d && t.boxes_2d && t.boxes_2d.length > 0) return t;
    if (t.quote) {
      const matched = matchQuoteToOcrBoxes(t.quote, ocrPages, t.occurrence ?? 0);
      if (matched) {
        return {
          ...t,
          pageIndex: matched.pageIndex,
          box_2d: matched.box_2d,
          boxes_2d: matched.boxes_2d,
        };
      }
    }
    return t;
  };

  const enrichedSteps = session.steps.map((step) => ({
    ...step,
    annotations: step.annotations.map((ann) => ({
      ...ann,
      target: enrichTarget(ann.target) ?? ann.target,
      toTarget: enrichTarget(ann.toTarget),
    })),
  }));

  const enrichedPages = session.pageImages?.map((page) => {
    const ocrPage = ocrPages.find((p) => p.pageIndex === page.pageIndex);
    if (!ocrPage) return page;
    return {
      ...page,
      readingTrack: buildOcrReadingTrack(ocrPage),
    };
  });

  return {
    ...session,
    pageImages: enrichedPages ?? session.pageImages,
    steps: enrichedSteps,
  };
}

export function shutdownOcrWorker(): void {
  if (workerProc && !workerProc.killed) {
    try {
      workerProc.kill();
    } catch {
      // ignore
    }
  }
  workerProc = null;
  workerReadyPromise = null;
  rejectAllPending('Local OCR worker shut down');
}

process.once('exit', shutdownOcrWorker);
