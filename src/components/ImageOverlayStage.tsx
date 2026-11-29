import {
  AnnotationSvgLayer,
  type ResolvedVisualAnnotation,
} from '@/components/AnnotationSvgLayer.tsx';
import { SymbolLegendBar } from '@/components/SymbolLegendBar.tsx';
import { useEyeGazeAutoScroll } from '@/hooks/useEyeGazeAutoScroll.ts';
import {
  useEyeGazeTracker,
  type ExternalSyncClockState,
} from '@/hooks/useEyeGazeTracker.ts';
import { scrollViewportToClientPoint } from '@/lib/autoScroll.ts';
import {
  formatReadingPaceLabel,
  synthesizeReadingTrackFromAnnotations,
  type GazeTargetInput,
  type PencilTempoPreset,
  type PixelReadingSegment,
  type ReadingPacePreset,
} from '@/lib/eyeGaze.ts';
import { box2dToRect, type Rect, unionRects } from '@/lib/geometry.ts';
import { findQuoteRange } from '@/lib/spanLayout.ts';
import type {
  AnnotationCategory,
  AnnotationTarget,
  Box2D,
  CommentaryStep,
  ExamQuestion,
  InkMode,
  PageImageData,
  PassageBlock,
  Subject,
  WritingDirection,
} from '@shared/types.ts';
import { ChevronLeft, ChevronRight, Move, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface ImageOverlayStageProps {
  subject: Subject;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  pages: PageImageData[];
  steps: CommentaryStep[];
  writingDirection: WritingDirection;
  viewMode: 'process' | 'result';
  isPlaying: boolean;
  hasPlaybackStarted: boolean;
  playbackSpeed?: number;
  getExternalSyncClock?: () => ExternalSyncClockState | null;
  onStepProgressChange?: (progress: number) => void;
  currentStepIndex: number;
  visibleCategories: Set<AnnotationCategory>;
  highlightedAnnotationIds: Set<string>;
  inkMode: InkMode;
  showEyeGaze: boolean;
  pacePreset: ReadingPacePreset;
  pencilTempo?: PencilTempoPreset;
  onSelectStep: (stepNumber: number, annotationId: string) => void;
  onUpdateAnnotationBox?: (annotationId: string, nextBox: Box2D) => void;
  onResetBoxes?: () => void;
  hasCustomBoxes?: boolean;
  onStepGazeDurationMs?: (ms: number) => void;
  onStepGazeComplete?: () => void;
  onActivePageChange?: (pageIndex: number) => void;
}

export const ImageOverlayStage: React.FC<ImageOverlayStageProps> = ({
  subject,
  blocks,
  questions,
  pages,
  steps,
  writingDirection,
  viewMode,
  isPlaying,
  hasPlaybackStarted,
  playbackSpeed = 1,
  getExternalSyncClock,
  onStepProgressChange,
  currentStepIndex,
  visibleCategories,
  highlightedAnnotationIds,
  inkMode,
  showEyeGaze,
  pacePreset,
  pencilTempo = 'natural',
  onSelectStep,
  onUpdateAnnotationBox,
  onResetBoxes,
  hasCustomBoxes = false,
  onStepGazeDurationMs,
  onStepGazeComplete,
  onActivePageChange,
}) => {
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [editMode, setEditMode] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const imgRef = useRef<HTMLImageElement | null>(null);
  const paperScrollRef = useRef<HTMLDivElement | null>(null);

  const safePageIndex = Math.min(activePageIndex, Math.max(0, pages.length - 1));
  const currentPage = pages[safePageIndex];

  useEffect(() => {
    onActivePageChange?.(safePageIndex);
  }, [safePageIndex, onActivePageChange]);

  // Lookup map of blockId -> text so we know exact startChar/endChar on the readingTrack!
  const blockTextMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const b of blocks) map.set(b.id, b.text);
    for (const q of questions) {
      map.set(q.id, q.prompt);
      if (q.choices) {
        for (const c of q.choices) map.set(c.id, c.text);
      }
    }
    return map;
  }, [blocks, questions]);

  // Target page for the active step in Process Mode (used both for auto-switch and gating eye-gaze)
  const stepTargetPage = useMemo<number | null>(() => {
    if (viewMode !== 'process') return null;
    const step = steps[currentStepIndex];
    if (!step) return null;
    const firstWithPage = step.annotations.find(
      (a) => typeof a.target.pageIndex === 'number' && a.target.box_2d,
    );
    if (firstWithPage && typeof firstWithPage.target.pageIndex === 'number') {
      return Math.max(0, Math.min(pages.length - 1, firstWithPage.target.pageIndex));
    }
    return null;
  }, [viewMode, currentStepIndex, steps, pages.length]);

  // Auto-switch page in Process Mode ONLY when the active step changes (never snapping back manual page turns!)
  useEffect(() => {
    if (viewMode !== 'process' || stepTargetPage === null) return;
    setActivePageIndex(stepTargetPage);
  }, [viewMode, currentStepIndex, stepTargetPage]);

  const measureImage = useCallback(() => {
    const img = imgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    setStageSize({
      width: rect.width,
      height: rect.height,
    });
  }, []);

  useEffect(() => {
    measureImage();
    const ro = new ResizeObserver(measureImage);
    if (imgRef.current) ro.observe(imgRef.current);
    if (paperScrollRef.current) ro.observe(paperScrollRef.current);
    window.addEventListener('resize', measureImage);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureImage);
    };
  }, [currentPage?.dataUrl, zoom, measureImage]);

  // Scale normalized readingTrack (0..1000) to current displayed image pixels,
  // or automatically synthesize a smooth column/line track for custom uploaded images/PDFs!
  const pixelReadingSegments = useMemo<PixelReadingSegment[]>(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) return [];

    let rawTrack = currentPage?.readingTrack;
    if (!rawTrack || rawTrack.length === 0) {
      const pageAnchors: Array<{ blockId?: string; box_2d?: [number, number, number, number] }> = [];
      for (const st of steps) {
        for (const ann of st.annotations) {
          if ((ann.target.pageIndex ?? 0) === safePageIndex && ann.target.box_2d) {
            pageAnchors.push({ blockId: ann.target.blockId, box_2d: ann.target.box_2d });
          }
          if (ann.toTarget?.box_2d && (ann.toTarget.pageIndex ?? 0) === safePageIndex) {
            pageAnchors.push({ blockId: ann.toTarget.blockId, box_2d: ann.toTarget.box_2d });
          }
        }
      }
      const allTextBlocks: Array<{ id: string; text: string }> = [
        ...blocks.map((b) => ({ id: b.id, text: b.text })),
        ...questions.map((q) => ({ id: q.id, text: q.prompt })),
      ];
      rawTrack = synthesizeReadingTrackFromAnnotations({
        blocks: allTextBlocks,
        anchors: pageAnchors,
        defaultDirection: writingDirection,
      });
    }

    return rawTrack.map((seg) => ({
      blockId: seg.blockId,
      startChar: seg.startChar,
      endChar: seg.endChar,
      x1: (seg.x1 / 1000) * stageSize.width,
      y1: (seg.y1 / 1000) * stageSize.height,
      x2: (seg.x2 / 1000) * stageSize.width,
      y2: (seg.y2 / 1000) * stageSize.height,
      direction: seg.direction,
    }));
  }, [currentPage?.readingTrack, stageSize, steps, safePageIndex, blocks, questions, writingDirection]);

  const imagePassageBounds = useMemo<Rect | null>(() => {
    const passageSegs = pixelReadingSegments.filter((s) => !s.blockId.startsWith('q'));
    if (passageSegs.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const s of passageSegs) {
      minX = Math.min(minX, s.x1, s.x2);
      minY = Math.min(minY, s.y1, s.y2);
      maxX = Math.max(maxX, s.x1, s.x2);
      maxY = Math.max(maxY, s.y1, s.y2);
    }
    return {
      x: Math.max(0, minX - 10),
      y: Math.max(0, minY - 10),
      width: Math.max(20, maxX - minX + 20),
      height: Math.max(20, maxY - minY + 20),
    };
  }, [pixelReadingSegments]);

  const baseVisualItems = useMemo<ResolvedVisualAnnotation[]>(() => {
    if (!currentPage || stageSize.width <= 0 || stageSize.height <= 0) return [];

    const maxIdx = viewMode === 'result' ? steps.length - 1 : currentStepIndex;
    const list: ResolvedVisualAnnotation[] = [];

    for (let i = 0; i <= maxIdx && i < steps.length; i++) {
      const step = steps[i];
      const isStepActive = viewMode === 'process' && i === currentStepIndex;

      for (const ann of step.annotations) {
        if (!visibleCategories.has(ann.category)) continue;
        const pageIdx = ann.target.pageIndex ?? 0;
        if (pageIdx !== safePageIndex || !ann.target.box_2d) continue;

        const resolvedFrom = resolveTargetRectsOnImage(
          ann.target,
          stageSize.width,
          stageSize.height,
          blockTextMap,
          pixelReadingSegments,
          hasCustomBoxes,
        );
        if (!resolvedFrom) continue;

        let toRect: Rect | undefined;
        let toRects: Rect[] | undefined;
        let toDirection: WritingDirection | undefined;
        if (ann.toTarget?.box_2d && (ann.toTarget.pageIndex ?? 0) === safePageIndex) {
          const resolvedTo = resolveTargetRectsOnImage(
            ann.toTarget,
            stageSize.width,
            stageSize.height,
            blockTextMap,
            pixelReadingSegments,
            hasCustomBoxes,
          );
          if (resolvedTo) {
            toRect = resolvedTo.unionRect;
            toRects = resolvedTo.rects;
            toDirection = inferTargetDirection(
              ann.toTarget,
              resolvedTo.rects[0] ?? resolvedTo.unionRect,
              writingDirection,
            );
          } else {
            toRect = box2dToRect(ann.toTarget.box_2d, stageSize.width, stageSize.height);
            toRects = [toRect];
            toDirection = inferTargetDirection(ann.toTarget, toRect, writingDirection);
          }
        }

        const effectiveDirection = inferTargetDirection(
          ann.target,
          resolvedFrom.rects[0] ?? resolvedFrom.unionRect,
          writingDirection,
        );
        const fromInPassage = Boolean(ann.target.blockId && !ann.target.blockId.startsWith('q'));
        const toInPassage = Boolean(ann.toTarget?.blockId && !ann.toTarget.blockId.startsWith('q'));
        const isConnector = ann.kind === 'arrow' || ann.kind === 'relation';

        list.push({
          annotation: ann,
          stepNumber: step.stepNumber,
          rects: resolvedFrom.rects,
          unionRect: resolvedFrom.unionRect,
          toRect,
          toRects,
          effectiveDirection,
          toDirection,
          isActive: isStepActive,
          isHighlighted: highlightedAnnotationIds.has(ann.id),
          drawProgress: 1,
          isCrossBoundaryConnector: Boolean(isConnector && toRect && fromInPassage !== toInPassage),
        });
      }
    }

    return list;
  }, [
    currentPage,
    stageSize,
    steps,
    viewMode,
    currentStepIndex,
    visibleCategories,
    safePageIndex,
    writingDirection,
    highlightedAnnotationIds,
    blockTextMap,
    pixelReadingSegments,
    hasCustomBoxes,
  ]);

  const activeGazeTargets = useMemo<GazeTargetInput[]>(() => {
    if (viewMode !== 'process') return [];
    return baseVisualItems
      .filter((item) => item.isActive)
      .map((item) => {
        const blockId = item.annotation.target.blockId;
        const quote = item.annotation.target.quote;
        const fullText = blockId ? blockTextMap.get(blockId) : undefined;
        const range =
          fullText && quote
            ? findQuoteRange(fullText, quote, item.annotation.target.occurrence ?? 0)
            : null;
        const toBlockId = item.annotation.toTarget?.blockId;
        const toQuote = item.annotation.toTarget?.quote;
        const toFullText = toBlockId ? blockTextMap.get(toBlockId) : undefined;
        const toRange =
          toFullText && toQuote
            ? findQuoteRange(toFullText, toQuote, item.annotation.toTarget?.occurrence ?? 0)
            : null;
        return {
          annotationId: item.annotation.id,
          blockId,
          startChar: range?.start,
          endChar: range?.end,
          toBlockId,
          toStartChar: toRange?.start,
          toEndChar: toRange?.end,
          rects: item.rects,
          unionRect: item.unionRect,
          toRect: item.toRect,
          toRects: item.toRects,
          direction: item.effectiveDirection,
          quote,
          isConnector:
            item.annotation.kind === 'arrow' || item.annotation.kind === 'relation',
        };
      });
  }, [baseVisualItems, viewMode, blockTextMap]);

  const eyeSessionKey = `img_${subject}_${safePageIndex}_${blocks.length}`;
  const eyeStepKey = `img_${safePageIndex}_${currentStepIndex}_${steps[currentStepIndex]?.id ?? ''}`;

  const eyeTrack = useEyeGazeTracker({
    enabled:
      showEyeGaze &&
      viewMode === 'process' &&
      (stepTargetPage === null || stepTargetPage === safePageIndex),
    isPlaying,
    hasPlaybackStarted,
    playbackSpeed,
    getExternalSyncClock,
    onProgressChange: onStepProgressChange,
    subject,
    pacePreset,
    pencilTempo,
    sessionKey: eyeSessionKey,
    stepIndex: currentStepIndex,
    stepPhase: steps[currentStepIndex]?.phase,
    finishPassageTail: false,
    stepKey: eyeStepKey,
    readingSegments: pixelReadingSegments,
    activeTargets: activeGazeTargets,
    onTimelineDurationMs: onStepGazeDurationMs,
    onStepGazeComplete,
  });

  // Automatically scroll window & zoomed sheet container whenever the AI eye moves off-screen
  useEyeGazeAutoScroll({
    enabled: showEyeGaze && viewMode === 'process' && isPlaying,
    stageOriginRef: imgRef,
    usePaddingBoxOrigin: false,
    innerScrollRef: paperScrollRef,
    writingDirection,
    eyeGaze: eyeTrack.primary,
    eyeGazeStepKey: eyeTrack.stepKey,
    stepKey: eyeStepKey,
  });

  const activeGazeTargetsRef = useRef(activeGazeTargets);
  activeGazeTargetsRef.current = activeGazeTargets;

  // When manually stepping while paused (or with eye-gaze OFF), still bring off-screen targets into view
  useEffect(() => {
    if (viewMode !== 'process' || !hasPlaybackStarted) return;
    if (showEyeGaze && isPlaying) return;
    const firstActive = activeGazeTargetsRef.current[0];
    const imgEl = imgRef.current;
    if (!firstActive || !imgEl) return;
    const rect = imgEl.getBoundingClientRect();
    const targetDir = firstActive.direction ?? writingDirection;
    // Anchor near the reading-start edge (top-right for tall vertical marks, top-left for horizontal)
    // so the start of a tall zoomed vertical column is never clipped behind the sticky header!
    const anchorX =
      targetDir === 'vertical'
        ? firstActive.unionRect.x + firstActive.unionRect.width - Math.min(24, firstActive.unionRect.width / 2)
        : firstActive.unionRect.x + Math.min(36, firstActive.unionRect.width / 2);
    const anchorY = firstActive.unionRect.y + Math.min(24, firstActive.unionRect.height / 2);
    scrollViewportToClientPoint({
      eyeClientX: rect.left + anchorX,
      eyeClientY: rect.top + anchorY,
      innerEl: paperScrollRef.current,
      writingDirection: targetDir,
    });
  }, [viewMode, hasPlaybackStarted, showEyeGaze, isPlaying, currentStepIndex, safePageIndex, writingDirection]);

  // Merge live front-to-back eye drawProgress into active step marks!
  // Before the user has pressed "実況再生" (initial standby), show zero marks so nothing draws on its own!
  const visualItems = useMemo<ResolvedVisualAnnotation[]>(() => {
    if (viewMode === 'process' && !hasPlaybackStarted && !isPlaying) {
      return [];
    }
    const progressMap = eyeTrack.annotationProgress;
    if (!showEyeGaze || viewMode !== 'process' || !progressMap) {
      return baseVisualItems;
    }
    return baseVisualItems.map((item) => {
      if (!item.isActive) return item;
      const p = progressMap.get(item.annotation.id);
      return p !== undefined ? { ...item, drawProgress: p } : item;
    });
  }, [baseVisualItems, eyeTrack.annotationProgress, showEyeGaze, viewMode, hasPlaybackStarted, isPlaying]);

  const baseVisualItemsRef = useRef(baseVisualItems);
  baseVisualItemsRef.current = baseVisualItems;
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;

  const handleMoveAnnotation = useCallback(
    (annotationId: string, dxPx: number, dyPx: number) => {
      const sz = stageSizeRef.current;
      if (!onUpdateAnnotationBox || sz.width <= 0 || sz.height <= 0) return;
      const found = baseVisualItemsRef.current.find((v) => v.annotation.id === annotationId);
      const orig = found?.annotation.target.box_2d;
      if (!orig) return;

      const dxNorm = Math.round((dxPx / sz.width) * 1000);
      const dyNorm = Math.round((dyPx / sz.height) * 1000);
      const h = orig[2] - orig[0];
      const w = orig[3] - orig[1];

      const ymin = Math.max(0, Math.min(1000 - h, orig[0] + dyNorm));
      const xmin = Math.max(0, Math.min(1000 - w, orig[1] + dxNorm));
      onUpdateAnnotationBox(annotationId, [ymin, xmin, ymin + h, xmin + w]);
    },
    [onUpdateAnnotationBox],
  );

  if (!currentPage) return null;

  return (
    <div className="flex flex-col gap-2.5">
      {/* Always-Visible Compact Black-Pencil Symbol Legend (凡例) */}
      <SymbolLegendBar subject={subject} inkMode={inkMode} />

      {/* Toolbar: Page navigation + Box Fine-Tune + Zoom */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5DFD3] bg-white/90 px-3 py-1.5 text-xs text-[#525866]">
        <div className="flex flex-wrap items-center gap-2">
          {onUpdateAnnotationBox && (
            <button
              type="button"
              onClick={() => setEditMode((v) => !v)}
              aria-pressed={editMode}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-semibold transition ${
                editMode
                  ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                  : 'border-[#E5DFD3] bg-white text-[#475569] hover:bg-[#F6F3EC]'
              }`}
            >
              <Move className="h-3 w-3" />
              {editMode ? '微調整中' : '位置微調整'}
            </button>
          )}
          {hasCustomBoxes && onResetBoxes && (
            <button
              type="button"
              onClick={onResetBoxes}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white px-2 py-1 text-[11px] font-semibold text-[#5B677A] hover:bg-[#FEE2E2] hover:text-[#991B1B]"
            >
              <RotateCcw className="h-3 w-3" />
              リセット
            </button>
          )}
          {pages.length > 1 && (
            <div className="ml-1 flex items-center gap-1">
              <button
                type="button"
                onClick={() => setActivePageIndex((p) => Math.max(0, p - 1))}
                disabled={safePageIndex === 0}
                className="rounded-md border border-[#E5DFD3] p-1 hover:bg-[#F6F3EC] disabled:opacity-40"
                aria-label="前のページ"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-1.5 font-medium text-[#1C1E21]">
                {safePageIndex + 1} / {pages.length}
              </span>
              <button
                type="button"
                onClick={() => setActivePageIndex((p) => Math.min(pages.length - 1, p + 1))}
                disabled={safePageIndex >= pages.length - 1}
                className="rounded-md border border-[#E5DFD3] p-1 hover:bg-[#F6F3EC] disabled:opacity-40"
                aria-label="次のページ"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.7, +(z - 0.15).toFixed(2)))}
            disabled={zoom <= 0.7}
            className="rounded-md border border-[#E5DFD3] p-1.5 hover:bg-[#F6F3EC] disabled:opacity-40"
            aria-label="縮小"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setZoom(1)}
            aria-label="拡大率を100%にリセット"
            title="100%にリセット"
            className="rounded-md px-2 py-1 font-medium text-[#1C1E21] hover:bg-[#F6F3EC]"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(1.6, +(z + 0.15).toFixed(2)))}
            disabled={zoom >= 1.6}
            className="rounded-md border border-[#E5DFD3] p-1.5 hover:bg-[#F6F3EC] disabled:opacity-40"
            aria-label="拡大"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Full-Width Clean Exam Sheet Image + Native-Scroll-Locked SVG Layer */}
      <div
        ref={paperScrollRef}
        className="exam-paper relative overflow-auto rounded-2xl border border-[#DFD8CA] p-4 sm:p-5"
      >
        <div
          className="relative mx-auto overflow-hidden rounded-lg border border-[#E5DFD3] shadow-sm"
          style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: zoom <= 1 ? '860px' : 'none' }}
        >
          <img
            ref={imgRef}
            data-testid="exam-paper-image"
            src={currentPage.dataUrl}
            alt={currentPage.label || `試験問題ページ ${safePageIndex + 1}`}
            className="block w-full select-none"
            onLoad={measureImage}
          />
          <AnnotationSvgLayer
            width={stageSize.width}
            height={stageSize.height}
            fitContainer
            items={visualItems}
            dimInactive={viewMode === 'process'}
            inkMode={inkMode}
            editMode={editMode}
            passageBounds={imagePassageBounds}
            eyeGaze={eyeTrack.primary}
            comparisonEyeGaze={eyeTrack.comparisonFast}
            eyeSpeedLabel={formatReadingPaceLabel(subject, pacePreset)}
            onSelectStep={onSelectStep}
            onMoveAnnotation={handleMoveAnnotation}
          />
        </div>
      </div>
    </div>
  );
};

function inferTargetDirection(
  target: AnnotationTarget,
  rect: Rect,
  defaultDir: WritingDirection,
): WritingDirection {
  if (target.blockId?.startsWith('q')) return 'horizontal';
  if (target.blockId) return defaultDir;
  if (rect.width > rect.height * 1.45) return 'horizontal';
  if (rect.height > rect.width * 1.35) return 'vertical';
  return defaultDir;
}

/**
 * Resolves exact per-column / per-line pixel Rects on the exam page image:
 * 1. Uses exact measured `target.boxes_2d` directly when available (0px drift on both vertical & proportional horizontal text!).
 * 2. Falls back to slicing `pixelReadingSegments` for uploaded images/PDFs without pre-split boxes.
 */
function resolveTargetRectsOnImage(
  target: AnnotationTarget,
  stageWidth: number,
  stageHeight: number,
  blockTextMap: Map<string, string>,
  pixelReadingSegments: PixelReadingSegment[],
  hasCustomBoxes: boolean,
): { rects: Rect[]; unionRect: Rect } | null {
  if (!target.box_2d) return null;
  const fallbackRect = box2dToRect(target.box_2d, stageWidth, stageHeight);

  if (target.boxes_2d && target.boxes_2d.length > 0) {
    const exactRects = target.boxes_2d.map((b) => box2dToRect(b, stageWidth, stageHeight));
    const u = unionRects(exactRects) ?? fallbackRect;
    return { rects: exactRects, unionRect: u };
  }

  if (!hasCustomBoxes && target.blockId && target.quote && pixelReadingSegments.length > 0) {
    const fullText = blockTextMap.get(target.blockId);
    const range = fullText
      ? findQuoteRange(fullText, target.quote, target.occurrence ?? 0)
      : null;
    if (range) {
      const segRects: Rect[] = [];
      const colW = Math.max(8, (20 / 1040) * stageWidth);
      const lineH = Math.max(8, (16 / 1480) * stageHeight);
      for (const seg of pixelReadingSegments) {
        if (seg.blockId !== target.blockId) continue;
        const ovStart = Math.max(seg.startChar, range.start);
        const ovEnd = Math.min(seg.endChar, range.end);
        if (ovEnd <= ovStart) continue;
        const span = Math.max(1, seg.endChar - seg.startChar);
        const t0 = (ovStart - seg.startChar) / span;
        const t1 = (ovEnd - seg.startChar) / span;
        if (seg.direction === 'vertical') {
          const y0 = seg.y1 + (seg.y2 - seg.y1) * t0;
          const y1 = seg.y1 + (seg.y2 - seg.y1) * t1;
          segRects.push({
            x: seg.x1 - colW / 2,
            y: Math.min(y0, y1),
            width: colW,
            height: Math.max(6, Math.abs(y1 - y0)),
          });
        } else {
          const x0 = seg.x1 + (seg.x2 - seg.x1) * t0;
          const x1 = seg.x1 + (seg.x2 - seg.x1) * t1;
          segRects.push({
            x: Math.min(x0, x1),
            y: seg.y1 - lineH / 2,
            width: Math.max(6, Math.abs(x1 - x0)),
            height: lineH,
          });
        }
      }
      if (segRects.length >= 2) {
        const u = unionRects(segRects) ?? fallbackRect;
        return { rects: segRects, unionRect: u };
      }
    }
  }

  return { rects: [fallbackRect], unionRect: fallbackRect };
}
