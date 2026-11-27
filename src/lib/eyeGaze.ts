import { pickClosestRectPair, type Rect } from '@/lib/geometry.ts';
import type { StepPhase, Subject, WritingDirection } from '@shared/types.ts';

export interface HumanReadingSpeedSpec {
  subject: Subject;
  /** Average human reading speed in Japanese characters/min or English words/min */
  ratePerMinute: number;
  unit: 'chars' | 'words';
  label: string;
  spanPerFixation: number;
}

/**
 * Average adult / university entrance exam human reading speeds:
 * - Modern Japanese (精読): ~500 chars/min (~8.3 chars/sec)
 * - Classical Japanese (古文精読): ~380 chars/min (~6.3 chars/sec)
 * - Kanbun (漢文訓読): ~340 chars/min (~5.7 chars/sec)
 * - English Reading (大学受験精読〜成人平均): ~180 WPM (3.0 words/sec)
 */
export const HUMAN_READING_SPEED: Record<Subject, HumanReadingSpeedSpec> = {
  modern_jp: {
    subject: 'modern_jp',
    ratePerMinute: 500,
    unit: 'chars',
    label: '約500字/分',
    spanPerFixation: 5.5,
  },
  classical_jp: {
    subject: 'classical_jp',
    ratePerMinute: 380,
    unit: 'chars',
    label: '約380字/分',
    spanPerFixation: 4.5,
  },
  kanbun: {
    subject: 'kanbun',
    ratePerMinute: 340,
    unit: 'chars',
    label: '約340字/分',
    spanPerFixation: 4.0,
  },
  english: {
    subject: 'english',
    ratePerMinute: 180,
    unit: 'words',
    label: '約180 WPM',
    spanPerFixation: 2.4,
  },
};

export type ReadingPacePreset = 'average' | 'kyotsu_fast' | 'deep_careful' | 'compare_fast';

export type PencilTempoPreset = 'natural' | 'careful' | 'crisp';

export interface PencilTempoMeta {
  id: PencilTempoPreset;
  label: string;
  pauseMs: number;
  strokeSpeedMultiplier: number;
}

export const PENCIL_TEMPO_PRESETS: Record<PencilTempoPreset, PencilTempoMeta> = {
  natural: {
    id: 'natural',
    label: 'ペン標準',
    pauseMs: 80,
    strokeSpeedMultiplier: 1.0,
  },
  careful: {
    id: 'careful',
    label: 'ペン丁寧（タメ大）',
    pauseMs: 210,
    strokeSpeedMultiplier: 0.72,
  },
  crisp: {
    id: 'crisp',
    label: 'ペン素早く',
    pauseMs: 38,
    strokeSpeedMultiplier: 1.45,
  },
};

export interface PacePresetMeta {
  id: ReadingPacePreset;
  name: string;
  shortLabel: string;
  multiplier: number;
  description: string;
}

export const READING_PACE_PRESETS: Record<ReadingPacePreset, PacePresetMeta> = {
  average: {
    id: 'average',
    name: '人間平均ペース（標準）',
    shortLabel: '人間平均',
    multiplier: 1.0,
    description: '現代文500字/分・古文380字/分・漢文340字/分・英語180WPMの人間平均速度',
  },
  kyotsu_fast: {
    id: 'kyotsu_fast',
    name: '共通テスト速読ペース（1.3x）',
    shortLabel: '共テ速読',
    multiplier: 1.3,
    description: '現代文650字/分・英語234WPM相当の共通テスト目標スピード',
  },
  deep_careful: {
    id: 'deep_careful',
    name: '難関大精読ペース（0.82x）',
    shortLabel: '難関大精読',
    multiplier: 0.82,
    description: '東大・京大・早慶の抽象評論をじっくり噛み砕く精読スピード',
  },
  compare_fast: {
    id: 'compare_fast',
    name: '比較モード（人間平均 vs 共テ速読）',
    shortLabel: '平均 vs 速読',
    multiplier: 1.0,
    description: '黒の目（人間平均）と速読の目を同時表示して速度差を体感',
  },
};

export interface PixelReadingSegment {
  blockId: string;
  startChar: number;
  endChar: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  direction: WritingDirection;
  /** True for footnote blocks (e.g. 注) excluded from automatic passage-tail sweep */
  isNote?: boolean;
}

export interface GazeTargetInput {
  annotationId?: string;
  blockId?: string;
  startChar?: number;
  endChar?: number;
  toBlockId?: string;
  toStartChar?: number;
  toEndChar?: number;
  rects: Rect[];
  unionRect: Rect;
  toRect?: Rect;
  toRects?: Rect[];
  direction: WritingDirection;
  quote?: string;
  isConnector?: boolean;
}

export interface GazeWaypoint {
  x: number;
  y: number;
  saccadeMs: number;
  fixationMs: number;
  kind: 'scan' | 'fixate' | 'compare';
}

export interface GazeMotionSpan {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** Optional quadratic Bezier control point for organic curved glides (eliminates mechanical jumps) */
  ctrlX?: number;
  ctrlY?: number;
  startMs: number;
  endMs: number;
  kind: 'read' | 'glide' | 'mark';
  blockId?: string;
  startChar?: number;
  endChar?: number;
}

export interface AnnotationRevealWindow {
  annotationId: string;
  startMs: number;
  endMs: number;
}

export interface PassageFrontier {
  blockId: string;
  charIndex: number;
}

export interface SmoothReadingTimeline {
  spans: GazeMotionSpan[];
  reveals: AnnotationRevealWindow[];
  totalMs: number;
  endCursor: { blockId?: string; charIndex?: number; x: number; y: number } | null;
  /** Furthest point continuously read in the passage by the end of this step */
  endPassageFrontier: PassageFrontier | null;
}

export interface SampledGazeState {
  x: number;
  y: number;
  lookDx: number;
  lookDy: number;
  isSaccading: boolean;
  /** True when the human has finished reading the phrase and is actively drawing the pencil mark */
  isMarking?: boolean;
  blockId?: string;
  charIndex?: number;
  trail: Array<{ x: number; y: number }>;
  progress: number;
  finished: boolean;
  /** Per-annotation front-to-back drawing progress [0..1] synchronized with the pencil-marking pass */
  annotationProgress?: Map<string, number>;
}

export function formatReadingPaceLabel(
  subject: Subject,
  preset: ReadingPacePreset = 'average',
): string {
  const base = HUMAN_READING_SPEED[subject];
  if (preset === 'compare_fast') {
    const fast = Math.round(base.ratePerMinute * READING_PACE_PRESETS.kyotsu_fast.multiplier);
    return base.unit === 'words'
      ? `平均${base.ratePerMinute} vs 速読${fast} WPM`
      : `平均${base.ratePerMinute} vs 速読${fast}字/分`;
  }
  const scaled = Math.round(base.ratePerMinute * READING_PACE_PRESETS[preset].multiplier);
  return base.unit === 'words' ? `約${scaled} WPM` : `約${scaled}字/分`;
}

export function estimateHumanReadingMs(
  quote: string | undefined,
  subject: Subject,
  speedMultiplier = 1.0,
): number {
  const spec = HUMAN_READING_SPEED[subject];
  const text = (quote ?? '').trim();
  const safeMult = Math.max(0.5, Math.min(2.5, speedMultiplier));
  if (!text) return Math.round(320 / safeMult);

  let units: number;
  if (spec.unit === 'words') {
    const words = text.split(/\s+/).filter(Boolean);
    units = Math.max(1, words.length);
  } else {
    const compact = text.replace(/\s+/g, '');
    units = Math.max(1, compact.length);
  }

  const effectiveRate = spec.ratePerMinute * safeMult;
  const msPerUnit = 60_000 / effectiveRate;
  return Math.max(Math.round(240 / safeMult), Math.round(units * msPerUnit));
}

export function estimateHumanSaccadeMs(distancePx: number): number {
  if (distancePx <= 2) return 0;
  return Math.round(Math.max(55, Math.min(260, 42 + distancePx * 0.24)));
}

function estimateSegmentReadMs(
  charCount: number,
  subject: Subject,
  speedMultiplier: number,
): number {
  const spec = HUMAN_READING_SPEED[subject];
  const safeMult = Math.max(0.5, Math.min(2.5, speedMultiplier));
  // Average English word ~5.5 characters including space
  const effectiveCharsPerMin =
    spec.unit === 'words' ? spec.ratePerMinute * 5.5 : spec.ratePerMinute;
  const msPerChar = 60_000 / (effectiveCharsPerMin * safeMult);
  return Math.max(80, Math.round(Math.max(1, charCount) * msPerChar));
}

function estimateGlideMs(distPx: number, speedMultiplier: number): number {
  if (distPx <= 2) return 0;
  // Smooth, clearly visible curved glide across skipped text / columns / sections (NEVER teleports!)
  const base = Math.max(180, Math.min(720, 140 + distPx * 0.55));
  return Math.round(base / Math.max(0.75, Math.min(1.6, speedMultiplier)));
}

/**
 * Natural human hand-stroke duration when drawing a pencil mark AFTER reading a phrase.
 * Much brisker than initial reading (~220ms for a short box/circle, ~420ms for a long underline).
 */
function estimatePencilMarkMs(
  quote: string | undefined,
  isConnector: boolean | undefined,
  speedMultiplier: number,
): number {
  const safeMult = Math.max(0.7, Math.min(1.8, speedMultiplier));
  if (isConnector) return Math.round(360 / safeMult);
  const len = (quote ?? '').replace(/\s+/g, '').length;
  const raw = Math.max(220, Math.min(440, 185 + len * 7.5));
  return Math.round(raw / safeMult);
}

function isPassageBlockId(blockId: string | undefined): boolean {
  return Boolean(blockId && !blockId.startsWith('q'));
}

/**
 * Builds a human-like "Read / Smooth-Skip -> Recognize -> Briskly Mark" timeline:
 * 1. Nearby passage text is traced continuously along each line/column (`kind: 'read'`),
 *    while distant unreferenced stretches may be skipped cleanly without crawling slowly.
 * 2. Every move between columns, skipped paragraphs, or questions uses a smooth curved
 *    sine-eased Bezier glide (`kind: 'glide'`) so the eye NEVER teleports instantaneously.
 * 3. Only AFTER reading the phrase (or BOTH endpoints for `＝`/`⇔`/`→`), the eye smoothly
 *    glides back to the front and guides the pencil stroke (`kind: 'mark'`).
 */
export function buildSmoothReadingTimeline(params: {
  readingSegments: PixelReadingSegment[];
  targets: GazeTargetInput[];
  subject: Subject;
  speedMultiplier?: number;
  pencilTempo?: PencilTempoPreset;
  prevCursor?: { blockId?: string; charIndex?: number; x: number; y: number } | null;
  passageFrontier?: PassageFrontier | null;
  stepPhase?: StepPhase;
  finishPassageTail?: boolean;
}): SmoothReadingTimeline {
  const {
    readingSegments,
    targets,
    subject,
    speedMultiplier = 1.0,
    pencilTempo = 'natural',
    prevCursor = null,
    passageFrontier = null,
    finishPassageTail = false,
  } = params;

  const tempoMeta = PENCIL_TEMPO_PRESETS[pencilTempo] ?? PENCIL_TEMPO_PRESETS.natural;
  const effectivePencilSpeed = speedMultiplier * tempoMeta.strokeSpeedMultiplier;

  if (targets.length === 0) {
    return {
      spans: [],
      reveals: [],
      totalMs: 0,
      endCursor: prevCursor,
      endPassageFrontier: passageFrontier,
    };
  }

  const spans: GazeMotionSpan[] = [];
  const reveals: AnnotationRevealWindow[] = [];
  let nowMs = 0;
  let curX = prevCursor?.x ?? null;
  let curY = prevCursor?.y ?? null;

  // If prevCursor references a reading segment (blockId + charIndex), resolve its live pixel
  // position from the current (possibly scrolled!) readingSegments so scrolling mid-step never jumps!
  if (prevCursor?.blockId && typeof prevCursor.charIndex === 'number' && readingSegments.length > 0) {
    const matchSeg =
      readingSegments.find(
        (s) =>
          s.blockId === prevCursor.blockId &&
          prevCursor.charIndex! >= s.startChar &&
          prevCursor.charIndex! <= s.endChar,
      ) ??
      readingSegments
        .filter((s) => s.blockId === prevCursor.blockId)
        .reduce<PixelReadingSegment | null>((best, s) => {
          if (!best) return s;
          const dCur = Math.min(
            Math.abs(prevCursor.charIndex! - s.startChar),
            Math.abs(prevCursor.charIndex! - s.endChar),
          );
          const dBest = Math.min(
            Math.abs(prevCursor.charIndex! - best.startChar),
            Math.abs(prevCursor.charIndex! - best.endChar),
          );
          return dCur < dBest ? s : best;
        }, null);
    if (matchSeg) {
      const span = Math.max(1, matchSeg.endChar - matchSeg.startChar);
      const frac = Math.max(0, Math.min(1, (prevCursor.charIndex - matchSeg.startChar) / span));
      curX = matchSeg.x1 + (matchSeg.x2 - matchSeg.x1) * frac;
      curY = matchSeg.y1 + (matchSeg.y2 - matchSeg.y1) * frac;
    }
  }

  const pushGlideTo = (tx: number, ty: number) => {
    if (curX === null || curY === null) {
      curX = tx;
      curY = ty;
      return;
    }
    const dx = tx - curX;
    const dy = ty - curY;
    const dist = Math.hypot(dx, dy);
    const dur = estimateGlideMs(dist, speedMultiplier);
    if (dur > 0) {
      let ctrlX: number | undefined;
      let ctrlY: number | undefined;
      // Add a subtle natural curve on medium/long glides so eye motion feels fluid and organic
      if (dist >= 36) {
        const nx = -dy / dist;
        const ny = dx / dist;
        const bow = Math.min(34, dist * 0.09) * (dx >= 0 ? -1 : 1);
        ctrlX = (curX + tx) / 2 + nx * bow;
        ctrlY = (curY + ty) / 2 + ny * bow;
      }
      spans.push({
        fromX: curX,
        fromY: curY,
        toX: tx,
        toY: ty,
        ctrlX,
        ctrlY,
        startMs: nowMs,
        endMs: nowMs + dur,
        kind: 'glide',
      });
      nowMs += dur;
    }
    curX = tx;
    curY = ty;
  };

  const pushRecognitionPause = () => {
    if (curX === null || curY === null) return;
    const pauseMs = Math.round(
      tempoMeta.pauseMs / Math.max(0.75, Math.min(1.6, speedMultiplier)),
    );
    spans.push({
      fromX: curX,
      fromY: curY,
      toX: curX,
      toY: curY,
      startMs: nowMs,
      endMs: nowMs + pauseMs,
      kind: 'read',
    });
    nowMs += pauseMs;
  };

  const pushPencilStrokeForTarget = (target: GazeTargetInput) => {
    const drawDur = estimatePencilMarkMs(
      target.quote,
      target.isConnector,
      effectivePencilSpeed,
    );

    if (target.isConnector && (target.toRect || (target.toRects && target.toRects.length > 0))) {
      const fromList = target.rects.length > 0 ? target.rects : [target.unionRect];
      const toList =
        target.toRects && target.toRects.length > 0
          ? target.toRects
          : target.toRect
            ? [target.toRect]
            : [];
      const pair = pickClosestRectPair(fromList, toList);
      const anchorFrom = pair?.from ?? target.unionRect;
      const anchorTo = pair?.to ?? target.toRect!;
      const fromCx = anchorFrom.x + anchorFrom.width / 2;
      const fromCy = anchorFrom.y + anchorFrom.height / 2;
      const toCx = anchorTo.x + anchorTo.width / 2;
      const toCy = anchorTo.y + anchorTo.height / 2;

      pushGlideTo(fromCx, fromCy);
      const startMs = nowMs;
      spans.push({
        fromX: fromCx,
        fromY: fromCy,
        toX: toCx,
        toY: toCy,
        startMs,
        endMs: startMs + drawDur,
        kind: 'mark',
      });
      nowMs += drawDur;
      curX = toCx;
      curY = toCy;

      if (target.annotationId) {
        reveals.push({
          annotationId: target.annotationId,
          startMs,
          endMs: nowMs,
        });
      }
      return;
    }

    const orderedRects = sortRectsInReadingOrder(
      target.rects.length > 0 ? target.rects : [target.unionRect],
      target.direction,
    );
    const totalLen =
      orderedRects.reduce(
        (sum, r) => sum + (target.direction === 'vertical' ? r.height : r.width),
        0,
      ) || 1;

    const firstR = orderedRects[0];
    const firstSx = target.direction === 'vertical' ? firstR.x + firstR.width / 2 : firstR.x;
    const firstSy = target.direction === 'vertical' ? firstR.y : firstR.y + firstR.height / 2;

    // Smoothly glide back to the front of the phrase before drawing the mark front-to-back!
    pushGlideTo(firstSx, firstSy);

    const markStartMs = nowMs;
    for (const r of orderedRects) {
      const sx = target.direction === 'vertical' ? r.x + r.width / 2 : r.x;
      const sy = target.direction === 'vertical' ? r.y : r.y + r.height / 2;
      const ex = target.direction === 'vertical' ? r.x + r.width / 2 : r.x + r.width;
      const ey = target.direction === 'vertical' ? r.y + r.height : r.y + r.height / 2;

      pushGlideTo(sx, sy);

      const segLen = target.direction === 'vertical' ? r.height : r.width;
      const segDur = Math.max(90, Math.round(drawDur * (segLen / totalLen)));
      spans.push({
        fromX: sx,
        fromY: sy,
        toX: ex,
        toY: ey,
        startMs: nowMs,
        endMs: nowMs + segDur,
        kind: 'mark',
      });
      nowMs += segDur;
      curX = ex;
      curY = ey;
    }

    if (target.annotationId) {
      reveals.push({
        annotationId: target.annotationId,
        startMs: markStartMs,
        endMs: Math.max(markStartMs + 140, nowMs),
      });
    }
  };

  // Build ordered block index and max char counts from readingSegments
  const blockOrder = new Map<string, number>();
  const blockMaxChar = new Map<string, number>();
  const passageBlockIds: string[] = [];
  const mainPassageBlockIds: string[] = [];
  const seenPassage = new Set<string>();

  readingSegments.forEach((seg) => {
    if (!blockOrder.has(seg.blockId)) {
      blockOrder.set(seg.blockId, blockOrder.size);
    }
    blockMaxChar.set(seg.blockId, Math.max(blockMaxChar.get(seg.blockId) ?? 0, seg.endChar));
    if (isPassageBlockId(seg.blockId) && !seenPassage.has(seg.blockId)) {
      seenPassage.add(seg.blockId);
      passageBlockIds.push(seg.blockId);
      if (!seg.isNote) {
        mainPassageBlockIds.push(seg.blockId);
      }
    }
  });

  const passageIndexMap = new Map<string, number>();
  passageBlockIds.forEach((id, idx) => passageIndexMap.set(id, idx));

  const anchoredTargets = targets.filter(
    (t) =>
      t.blockId &&
      typeof t.startChar === 'number' &&
      typeof t.endChar === 'number' &&
      blockOrder.has(t.blockId),
  );

  if (readingSegments.length > 0 && anchoredTargets.length > 0) {
    // Helper to read every character in [readFromChar .. readToChar] across all line/column segments of a block
    const pushReadBlockSlice = (
      blockId: string,
      readFromChar: number,
      readToChar: number,
      paceScale = 1.0,
    ) => {
      const lo = Math.max(0, Math.min(readFromChar, readToChar));
      const hi = Math.max(lo + 1, readToChar);
      const effectiveSpeed = speedMultiplier * paceScale;
      for (const seg of readingSegments) {
        if (seg.blockId !== blockId) continue;
        const segLo = Math.max(seg.startChar, lo);
        const segHi = Math.min(seg.endChar, hi);
        if (segHi <= segLo) continue;

        const fullLen = Math.max(1, seg.endChar - seg.startChar);
        const t0 = (segLo - seg.startChar) / fullLen;
        const t1 = (segHi - seg.startChar) / fullLen;

        const sx = seg.x1 + (seg.x2 - seg.x1) * t0;
        const sy = seg.y1 + (seg.y2 - seg.y1) * t0;
        const ex = seg.x1 + (seg.x2 - seg.x1) * t1;
        const ey = seg.y1 + (seg.y2 - seg.y1) * t1;

        pushGlideTo(sx, sy);

        const dur = estimateSegmentReadMs(segHi - segLo, subject, effectiveSpeed);
        spans.push({
          fromX: sx,
          fromY: sy,
          toX: ex,
          toY: ey,
          startMs: nowMs,
          endMs: nowMs + dur,
          kind: 'read',
          blockId: seg.blockId,
          startChar: segLo,
          endChar: segHi,
        });
        nowMs += dur;
        curX = ex;
        curY = ey;
      }
    };

    // Continuous passage reading frontier — guarantees ZERO unread lines/columns are ever skipped!
    let frontierIdx = 0;
    let frontierChar = 0;
    let hasStartedPassage = false;

    if (passageFrontier && passageIndexMap.has(passageFrontier.blockId)) {
      frontierIdx = passageIndexMap.get(passageFrontier.blockId)!;
      frontierChar = Math.max(0, passageFrontier.charIndex);
      hasStartedPassage = true;
    } else if (
      prevCursor?.blockId &&
      typeof prevCursor.charIndex === 'number' &&
      passageIndexMap.has(prevCursor.blockId)
    ) {
      frontierIdx = passageIndexMap.get(prevCursor.blockId)!;
      frontierChar = Math.max(0, prevCursor.charIndex);
      hasStartedPassage = true;
    }

    // Track per-block read progress for non-passage blocks (questions & choices) within this step
    const questionReadCursor = new Map<string, number>();
    if (prevCursor?.blockId && !isPassageBlockId(prevCursor.blockId) && typeof prevCursor.charIndex === 'number') {
      questionReadCursor.set(prevCursor.blockId, prevCursor.charIndex);
    }

    let lastEndBlockId: string | undefined = prevCursor?.blockId;
    let lastEndChar: number | undefined = prevCursor?.charIndex;

    // Smart human-like reading & skipping:
    // - If the next target is close ahead in the same block (<= 42 chars) or near the start of a block (<= 28),
    //   read smoothly along the text up to targetEndChar.
    // - If skipping over irrelevant unread paragraphs/clauses, DO NOT crawl slowly over unread text —
    //   instead glide smoothly along a curved trajectory (ZERO teleport!) directly to just before the target
    //   phrase and read the target cleanly!
    const blockReadCursor = new Map<string, number>();
    if (prevCursor?.blockId && typeof prevCursor.charIndex === 'number') {
      blockReadCursor.set(prevCursor.blockId, prevCursor.charIndex);
    }

    const advancePassageTo = (targetBlockId: string, targetStartChar: number, targetEndChar: number) => {
      const targetPIdx = passageIndexMap.get(targetBlockId);
      if (targetPIdx === undefined) return;

      const prevReadInBlock = blockReadCursor.get(targetBlockId);
      let readFrom: number;
      if (
        typeof prevReadInBlock === 'number' &&
        prevReadInBlock < targetEndChar &&
        targetStartChar - prevReadInBlock <= 42
      ) {
        readFrom = prevReadInBlock;
      } else if (targetStartChar <= 28) {
        readFrom = 0;
      } else {
        // Skip irrelevant distant unread text smoothly via pushGlideTo inside pushReadBlockSlice
        readFrom = Math.max(0, targetStartChar - 10);
      }

      if (readFrom < targetEndChar) {
        pushReadBlockSlice(targetBlockId, readFrom, targetEndChar, 1.0);
        blockReadCursor.set(targetBlockId, Math.max(prevReadInBlock ?? 0, targetEndChar));
        if (
          !hasStartedPassage ||
          targetPIdx > frontierIdx ||
          (targetPIdx === frontierIdx && targetEndChar > frontierChar)
        ) {
          frontierIdx = targetPIdx;
          frontierChar = targetEndChar;
          hasStartedPassage = true;
        }
        lastEndBlockId = targetBlockId;
        lastEndChar = targetEndChar;
      }
    };

    const readQuestionOrChoiceBlock = (
      blockId: string,
      targetStartChar: number,
      targetEndChar: number,
    ) => {
      const prevRead = questionReadCursor.get(blockId);
      let readFrom: number;
      if (
        typeof prevRead === 'number' &&
        prevRead < targetEndChar &&
        targetStartChar - prevRead <= 36
      ) {
        readFrom = prevRead;
      } else if (targetStartChar <= 24) {
        readFrom = 0;
      } else {
        readFrom = Math.max(0, targetStartChar - 10);
      }
      if (readFrom < targetEndChar) {
        pushReadBlockSlice(blockId, readFrom, targetEndChar, 1.05);
        questionReadCursor.set(blockId, Math.max(prevRead ?? 0, targetEndChar));
        lastEndBlockId = blockId;
        lastEndChar = targetEndChar;
      }
    };

    // Process targets in pedagogical order:
    //   1. Smoothly glide (never teleport!) & read the target phrase (and forward toTarget for A ⇔ B / A ＝ B)
    //   2. Brief recognition pause
    //   3. Smooth glide back & brisk front-to-back pencil stroke
    for (const target of targets) {
      if (
        target.blockId &&
        typeof target.startChar === 'number' &&
        typeof target.endChar === 'number' &&
        blockOrder.has(target.blockId)
      ) {
        const bId = target.blockId;

        if (isPassageBlockId(bId)) {
          advancePassageTo(bId, target.startChar, target.endChar);
        } else {
          readQuestionOrChoiceBlock(bId, target.startChar, target.endChar);
        }

        // If this is a connector (＝, ⇔, →) whose second endpoint (toTarget) is forward or unread,
        // smoothly glide & read the second endpoint BEFORE drawing the connector!
        if (
          target.isConnector &&
          target.toBlockId &&
          typeof target.toStartChar === 'number' &&
          typeof target.toEndChar === 'number' &&
          blockOrder.has(target.toBlockId)
        ) {
          const toBId = target.toBlockId;
          if (isPassageBlockId(toBId)) {
            const prevToRead = blockReadCursor.get(toBId) ?? -1;
            const isForwardSame = toBId === bId && target.toEndChar > target.endChar;
            const isOtherForward =
              toBId !== bId &&
              (blockOrder.get(toBId) ?? 0) > (blockOrder.get(bId) ?? 0) &&
              prevToRead < target.toEndChar;
            if ((isForwardSame || isOtherForward) && prevToRead < target.toEndChar) {
              advancePassageTo(toBId, target.toStartChar, target.toEndChar);
            }
          } else {
            const prevToQ = questionReadCursor.get(toBId) ?? -1;
            if (prevToQ < target.toEndChar) {
              readQuestionOrChoiceBlock(toBId, target.toStartChar, target.toEndChar);
            }
          }
        }

        pushRecognitionPause();
        pushPencilStrokeForTarget(target);
      } else {
        pushPencilStrokeForTarget(target);
      }
    }

    // Optional explicit tail sweep only when caller explicitly requests finishPassageTail
    if (finishPassageTail && mainPassageBlockIds.length > 0) {
      const finalMainId = mainPassageBlockIds[mainPassageBlockIds.length - 1];
      const finalMainMax = blockMaxChar.get(finalMainId) ?? 0;
      const prevFinalRead = blockReadCursor.get(finalMainId) ?? 0;
      if (finalMainMax > prevFinalRead) {
        pushReadBlockSlice(finalMainId, prevFinalRead, finalMainMax, 1.35);
        frontierIdx = passageIndexMap.get(finalMainId) ?? frontierIdx;
        frontierChar = finalMainMax;
        hasStartedPassage = true;
      }
    }

    const finalTotalMs = reveals.reduce((m, r) => Math.max(m, r.endMs), nowMs);
    const endPassageFrontier: PassageFrontier | null =
      hasStartedPassage && passageBlockIds[frontierIdx]
        ? { blockId: passageBlockIds[frontierIdx], charIndex: frontierChar }
        : passageFrontier;

    return {
      spans,
      reveals,
      totalMs: finalTotalMs,
      endCursor:
        curX !== null && curY !== null
          ? {
              blockId: lastEndBlockId,
              charIndex: lastEndChar,
              x: curX,
              y: curY,
            }
          : prevCursor,
      endPassageFrontier,
    };
  }

  // Fallback path (uploaded images without pre-extracted line readingTrack):
  for (const target of targets) {
    const orderedRects = sortRectsInReadingOrder(
      target.rects.length > 0 ? target.rects : [target.unionRect],
      target.direction,
    );

    const totalReadMs = estimateHumanReadingMs(target.quote, subject, speedMultiplier);
    const totalLen =
      orderedRects.reduce(
        (sum, r) => sum + (target.direction === 'vertical' ? r.height : r.width),
        0,
      ) || 1;

    for (const r of orderedRects) {
      const sx = target.direction === 'vertical' ? r.x + r.width / 2 : r.x;
      const sy = target.direction === 'vertical' ? r.y : r.y + r.height / 2;
      const ex = target.direction === 'vertical' ? r.x + r.width / 2 : r.x + r.width;
      const ey = target.direction === 'vertical' ? r.y + r.height : r.y + r.height / 2;

      pushGlideTo(sx, sy);

      const segLen = target.direction === 'vertical' ? r.height : r.width;
      const dur = Math.max(160, Math.round(totalReadMs * (segLen / totalLen)));
      spans.push({
        fromX: sx,
        fromY: sy,
        toX: ex,
        toY: ey,
        startMs: nowMs,
        endMs: nowMs + dur,
        kind: 'read',
      });
      nowMs += dur;
      curX = ex;
      curY = ey;
    }

    pushRecognitionPause();
    pushPencilStrokeForTarget(target);
  }

  const finalTotalMs = reveals.reduce((m, r) => Math.max(m, r.endMs), nowMs);

  return {
    spans,
    reveals,
    totalMs: finalTotalMs,
    endCursor:
      curX !== null && curY !== null ? { x: curX, y: curY } : prevCursor,
    endPassageFrontier: passageFrontier,
  };
}

/**
 * Samples the smooth continuous eye position, gentle ribbon trail, and per-annotation
 * progressive front-to-back draw progress at `elapsedMs`.
 */
export function sampleSmoothTimelineAtTime(
  timeline: SmoothReadingTimeline,
  elapsedMs: number,
): SampledGazeState | null {
  if (timeline.spans.length === 0) return null;

  const totalMs = Math.max(1, timeline.totalMs);
  const clamped = Math.max(0, elapsedMs);

  // Compute front-to-back drawing progress [0..1] for each active step annotation
  const annotationProgress = new Map<string, number>();
  for (const rev of timeline.reveals) {
    if (clamped <= rev.startMs) {
      annotationProgress.set(rev.annotationId, 0);
    } else if (clamped >= rev.endMs) {
      annotationProgress.set(rev.annotationId, 1);
    } else {
      const dur = Math.max(1, rev.endMs - rev.startMs);
      annotationProgress.set(rev.annotationId, (clamped - rev.startMs) / dur);
    }
  }

  // Locate active span & compute silky-smooth position (with curved sine-eased glides!)
  const samplePointAt = (
    tMs: number,
  ): {
    x: number;
    y: number;
    dx: number;
    dy: number;
    isGlide: boolean;
    isMark: boolean;
    blockId?: string;
    charIndex?: number;
  } => {
    const t = Math.max(0, Math.min(totalMs, tMs));
    for (const sp of timeline.spans) {
      if (t <= sp.endMs || sp === timeline.spans[timeline.spans.length - 1]) {
        const dur = Math.max(1, sp.endMs - sp.startMs);
        const raw = Math.max(0, Math.min(1, (t - sp.startMs) / dur));
        // Constant smooth velocity during actual reading; silky sine ease-in-out on glides (zero velocity spike!)
        const eased =
          sp.kind === 'glide'
            ? 0.5 - 0.5 * Math.cos(Math.PI * raw)
            : raw;

        let x: number;
        let y: number;
        let vx: number;
        let vy: number;

        if (sp.ctrlX !== undefined && sp.ctrlY !== undefined) {
          const inv = 1 - eased;
          x = inv * inv * sp.fromX + 2 * inv * eased * sp.ctrlX + eased * eased * sp.toX;
          y = inv * inv * sp.fromY + 2 * inv * eased * sp.ctrlY + eased * eased * sp.toY;
          vx = 2 * inv * (sp.ctrlX - sp.fromX) + 2 * eased * (sp.toX - sp.ctrlX);
          vy = 2 * inv * (sp.ctrlY - sp.fromY) + 2 * eased * (sp.toY - sp.ctrlY);
        } else {
          x = sp.fromX + (sp.toX - sp.fromX) * eased;
          y = sp.fromY + (sp.toY - sp.fromY) * eased;
          vx = sp.toX - sp.fromX;
          vy = sp.toY - sp.fromY;
        }

        const len = Math.hypot(vx, vy) || 1;
        const charIndex =
          sp.blockId && typeof sp.startChar === 'number' && typeof sp.endChar === 'number'
            ? Math.round(sp.startChar + (sp.endChar - sp.startChar) * eased)
            : undefined;
        return {
          x,
          y,
          dx: vx / len,
          dy: vy / len,
          isGlide: sp.kind === 'glide',
          isMark: sp.kind === 'mark',
          blockId: sp.blockId,
          charIndex,
        };
      }
    }
    const last = timeline.spans[timeline.spans.length - 1];
    return {
      x: last.toX,
      y: last.toY,
      dx: 0,
      dy: 0,
      isGlide: false,
      isMark: false,
      blockId: last.blockId,
      charIndex: last.endChar,
    };
  };

  const cur = samplePointAt(clamped);

  // Sample a subtle short ribbon trail (last ~420ms) behind the eye
  const trail: Array<{ x: number; y: number }> = [];
  const trailSteps = 10;
  const trailWindowMs = 420;
  for (let i = trailSteps; i >= 0; i--) {
    const sampleT = Math.max(0, clamped - (trailWindowMs * i) / trailSteps);
    const pt = samplePointAt(sampleT);
    if (
      trail.length === 0 ||
      Math.hypot(pt.x - trail[trail.length - 1].x, pt.y - trail[trail.length - 1].y) > 2
    ) {
      trail.push({ x: pt.x, y: pt.y });
    }
  }

  const finished = clamped >= totalMs;

  return {
    x: cur.x,
    y: cur.y,
    lookDx: cur.dx * 0.75,
    lookDy: cur.dy * 0.75,
    isSaccading: cur.isGlide,
    isMarking: !finished && cur.isMark,
    blockId: cur.blockId,
    charIndex: cur.charIndex,
    trail,
    progress: Math.min(1, clamped / totalMs),
    finished,
    annotationProgress,
  };
}

/**
 * Legacy waypoint builder kept exported for backwards-compatible callers & unit tests.
 */
export function buildStepGazeWaypoints(
  targets: GazeTargetInput[],
  subject: Subject,
  previousPoint?: { x: number; y: number } | null,
  speedMultiplier = 1.0,
): GazeWaypoint[] {
  if (targets.length === 0) return [];

  const spec = HUMAN_READING_SPEED[subject];
  const safeMult = Math.max(0.5, Math.min(2.5, speedMultiplier));
  const waypoints: GazeWaypoint[] = [];
  let cursor = previousPoint ?? null;

  const pushPoint = (x: number, y: number, fixationMs: number, kind: GazeWaypoint['kind']) => {
    const dist = cursor ? Math.hypot(x - cursor.x, y - cursor.y) : 0;
    const saccadeMs = cursor ? estimateHumanSaccadeMs(dist) : 0;
    waypoints.push({ x, y, saccadeMs, fixationMs, kind });
    cursor = { x, y };
  };

  for (const target of targets) {
    const orderedRects = sortRectsInReadingOrder(
      target.rects.length > 0 ? target.rects : [target.unionRect],
      target.direction,
    );
    const totalReadingMs = estimateHumanReadingMs(target.quote, subject, safeMult);
    const totalLinearSpan =
      orderedRects.reduce(
        (sum, r) => sum + (target.direction === 'vertical' ? r.height : r.width),
        0,
      ) || 1;

    for (const r of orderedRects) {
      const spanPx = target.direction === 'vertical' ? r.height : r.width;
      const rectReadingMs = Math.max(
        Math.round(200 / safeMult),
        Math.round(totalReadingMs * (spanPx / totalLinearSpan)),
      );
      const avgFixationMs = Math.round((60_000 / (spec.ratePerMinute * safeMult)) * spec.spanPerFixation);
      const hopCount = Math.max(1, Math.min(8, Math.round(rectReadingMs / Math.max(150, avgFixationMs))));
      const perHopFixMs = Math.max(Math.round(160 / safeMult), Math.round(rectReadingMs / hopCount));

      for (let h = 0; h < hopCount; h++) {
        const frac = hopCount === 1 ? 0.5 : (h + 0.5) / hopCount;
        const x = target.direction === 'vertical' ? r.x + r.width / 2 : r.x + r.width * frac;
        const y = target.direction === 'vertical' ? r.y + r.height * frac : r.y + r.height / 2;
        pushPoint(x, y, perHopFixMs, h === hopCount - 1 ? 'fixate' : 'scan');
      }
    }

    if (target.toRect) {
      const toCx = target.toRect.x + target.toRect.width / 2;
      const toCy = target.toRect.y + target.toRect.height / 2;
      pushPoint(toCx, toCy, Math.round(440 / safeMult), 'compare');
      const srcCx = target.unionRect.x + target.unionRect.width / 2;
      const srcCy = target.unionRect.y + target.unionRect.height / 2;
      pushPoint(srcCx, srcCy, Math.round(280 / safeMult), 'fixate');
    }
  }

  return waypoints;
}

export function getTotalWaypointsDurationMs(waypoints: GazeWaypoint[]): number {
  return waypoints.reduce((sum, w) => sum + w.saccadeMs + w.fixationMs, 0);
}

export function sampleGazeAtTime(
  waypoints: GazeWaypoint[],
  elapsedMs: number,
  startOrigin?: { x: number; y: number } | null,
): SampledGazeState | null {
  if (waypoints.length === 0) return null;

  const totalMs = Math.max(1, getTotalWaypointsDurationMs(waypoints));
  const clampedElapsed = Math.max(0, elapsedMs);
  let t = 0;
  let prevX = startOrigin?.x ?? waypoints[0].x;
  let prevY = startOrigin?.y ?? waypoints[0].y;
  const trail: Array<{ x: number; y: number }> = [];

  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    if (wp.saccadeMs > 0 && clampedElapsed < t + wp.saccadeMs) {
      const rawFrac = (clampedElapsed - t) / wp.saccadeMs;
      const eased =
        rawFrac < 0.5
          ? 4 * rawFrac * rawFrac * rawFrac
          : 1 - Math.pow(-2 * rawFrac + 2, 3) / 2;
      const x = prevX + (wp.x - prevX) * eased;
      const y = prevY + (wp.y - prevY) * eased;
      const dx = wp.x - prevX;
      const dy = wp.y - prevY;
      const len = Math.hypot(dx, dy) || 1;
      return {
        x,
        y,
        lookDx: dx / len,
        lookDy: dy / len,
        isSaccading: true,
        trail: [...trail.slice(-4), { x, y }],
        progress: Math.min(1, clampedElapsed / totalMs),
        finished: false,
      };
    }

    t += wp.saccadeMs;
    trail.push({ x: wp.x, y: wp.y });

    if (clampedElapsed < t + wp.fixationMs) {
      const nextWp = waypoints[i + 1];
      let lookDx = 0;
      let lookDy = 0;
      if (nextWp) {
        const dx = nextWp.x - wp.x;
        const dy = nextWp.y - wp.y;
        const len = Math.hypot(dx, dy) || 1;
        lookDx = (dx / len) * 0.45;
        lookDy = (dy / len) * 0.45;
      }
      return {
        x: wp.x,
        y: wp.y,
        lookDx,
        lookDy,
        isSaccading: false,
        trail: trail.slice(-5),
        progress: Math.min(1, clampedElapsed / totalMs),
        finished: false,
      };
    }

    t += wp.fixationMs;
    prevX = wp.x;
    prevY = wp.y;
  }

  const last = waypoints[waypoints.length - 1];
  return {
    x: last.x,
    y: last.y,
    lookDx: 0,
    lookDy: 0,
    isSaccading: false,
    trail: trail.slice(-5),
    progress: 1,
    finished: true,
  };
}

function sortRectsInReadingOrder(rects: Rect[], dir: WritingDirection): Rect[] {
  return [...rects].sort((a, b) =>
    dir === 'vertical'
      ? Math.abs(a.x - b.x) > 10
        ? b.x - a.x
        : a.y - b.y
      : Math.abs(a.y - b.y) > 10
        ? a.y - b.y
        : a.x - b.x,
  );
}

/**
 * Automatically synthesizes a normalized (0..1000) column-by-column or line-by-line
 * reading track for user-uploaded images/PDFs/webcam captures from the page's blocks and box_2d anchors,
 * so the eye glides smoothly along the passage text before drawing each mark even on custom uploads.
 */
export function synthesizeReadingTrackFromAnnotations(params: {
  blocks: Array<{ id: string; text: string }>;
  anchors: Array<{ blockId?: string; box_2d?: [number, number, number, number] }>;
  defaultDirection: WritingDirection;
}): Array<{
  blockId: string;
  startChar: number;
  endChar: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  direction: WritingDirection;
}> {
  const { blocks, anchors, defaultDirection } = params;
  const result: Array<{
    blockId: string;
    startChar: number;
    endChar: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    direction: WritingDirection;
  }> = [];

  for (const block of blocks) {
    const totalChars = Math.max(1, block.text.length);
    const blockBoxes = anchors
      .filter((a) => a.blockId === block.id && a.box_2d)
      .map((a) => a.box_2d!);

    const dir: WritingDirection = block.id.startsWith('q') ? 'horizontal' : defaultDirection;

    if (blockBoxes.length === 0) continue;

    let minY = 1000;
    let minX = 1000;
    let maxY = 0;
    let maxX = 0;
    for (const [ymin, xmin, ymax, xmax] of blockBoxes) {
      minY = Math.min(minY, ymin);
      minX = Math.min(minX, xmin);
      maxY = Math.max(maxY, ymax);
      maxX = Math.max(maxX, xmax);
    }

    if (dir === 'vertical') {
      const topY = Math.max(40, minY - 25);
      const botY = Math.min(620, Math.max(maxY + 25, topY + 220));
      const rightX = Math.min(940, maxX + 18);
      const leftX = Math.max(60, Math.min(minX - 18, rightX - 90));
      const colCount = Math.max(2, Math.min(6, Math.ceil(totalChars / 26)));
      const charsPerCol = Math.ceil(totalChars / colCount);
      for (let c = 0; c < colCount; c++) {
        const sc = c * charsPerCol;
        const ec = Math.min(totalChars, (c + 1) * charsPerCol);
        if (ec <= sc) continue;
        const frac = colCount === 1 ? 0 : c / (colCount - 1);
        const colX = Math.round(rightX - (rightX - leftX) * frac);
        result.push({
          blockId: block.id,
          startChar: sc,
          endChar: ec,
          x1: colX,
          y1: topY,
          x2: colX,
          y2: botY,
          direction: 'vertical',
        });
      }
    } else {
      const leftX = Math.max(50, minX - 20);
      const rightX = Math.min(950, Math.max(maxX + 20, leftX + 360));
      const topY = Math.max(40, minY - 12);
      const botY = Math.min(940, Math.max(maxY + 12, topY + 45));
      const lineCount = Math.max(1, Math.min(5, Math.ceil(totalChars / 62)));
      const charsPerLine = Math.ceil(totalChars / lineCount);
      for (let l = 0; l < lineCount; l++) {
        const sc = l * charsPerLine;
        const ec = Math.min(totalChars, (l + 1) * charsPerLine);
        if (ec <= sc) continue;
        const frac = lineCount === 1 ? 0.5 : l / (lineCount - 1);
        const lineY = Math.round(topY + (botY - topY) * frac);
        result.push({
          blockId: block.id,
          startChar: sc,
          endChar: ec,
          x1: leftX,
          y1: lineY,
          x2: rightX,
          y2: lineY,
          direction: 'horizontal',
        });
      }
    }
  }

  return result;
}
