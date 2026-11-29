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
  type GazeTargetInput,
  type PencilTempoPreset,
  type PixelReadingSegment,
  type ReadingPacePreset,
} from '@/lib/eyeGaze.ts';
import { type Rect, unionRects } from '@/lib/geometry.ts';
import {
  buildTextSegments,
  findQuoteRange,
  type SpanAnchorRequest,
} from '@/lib/spanLayout.ts';
import { splitVerticalTypographyRuns } from '@/lib/verticalTypography.ts';
import type {
  AnnotationCategory,
  CommentaryStep,
  ExamQuestion,
  InkMode,
  KanbunToken,
  PassageBlock,
  Subject,
  UserScratchMark,
  WritingDirection,
} from '@shared/types.ts';
import { Eye, EyeOff, Highlighter } from 'lucide-react';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

interface TextDocumentStageProps {
  subject: Subject;
  title: string;
  subtitle?: string;
  writingDirection: WritingDirection;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  steps: CommentaryStep[];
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
  userAnswers?: Record<string, string>;
  userScratchMarks?: UserScratchMark[];
  onSelectStep: (stepNumber: number, annotationId: string) => void;
  onStepGazeDurationMs?: (ms: number) => void;
  onStepGazeComplete?: () => void;
}

interface AnchorGeometry {
  rects: Rect[];
  unionRect: Rect;
  direction: WritingDirection;
}

export const TextDocumentStage: React.FC<TextDocumentStageProps> = ({
  subject,
  title,
  writingDirection,
  blocks,
  questions,
  steps,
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
  userAnswers,
  userScratchMarks,
  onSelectStep,
  onStepGazeDurationMs,
  onStepGazeComplete,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const passageSectionRef = useRef<HTMLElement | null>(null);
  const verticalScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastVerticalChildLeftRef = useRef<number | null>(null);
  const passageAnchorIdsRef = useRef<Set<string>>(new Set());

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [passageClipRect, setPassageClipRect] = useState<Rect | null>(null);
  const [passageBounds, setPassageBounds] = useState<Rect | null>(null);
  const [geometryMap, setGeometryMap] = useState<Map<string, AnchorGeometry>>(new Map());
  const [readingSegments, setReadingSegments] = useState<PixelReadingSegment[]>([]);
  const [showReadingAid, setShowReadingAid] = useState(false);
  const [showUserMarks, setShowUserMarks] = useState(Boolean(userScratchMarks?.length));

  const hasReadingAid = useMemo(() => blocks.some((b) => Boolean(b.readingAid)), [blocks]);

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

  // Collect all text anchor requests across ALL steps so DOM spans stay rock-stable
  const anchorsByBlock = useMemo(() => {
    const map = new Map<string, SpanAnchorRequest[]>();
    const addReq = (blockId: string, req: SpanAnchorRequest) => {
      const arr = map.get(blockId) ?? [];
      arr.push(req);
      map.set(blockId, arr);
    };

    for (const block of blocks) {
      if (block.underlines) {
        block.underlines.forEach((u, idx) => {
          addReq(block.id, {
            id: `pre_ul_${block.id}_${idx}`,
            quote: u.quote,
            isPreUnderline: true,
            underlineLabel: u.label,
          });
        });
      }
    }

    for (const step of steps) {
      for (const ann of step.annotations) {
        if (ann.target.blockId && ann.target.quote) {
          addReq(ann.target.blockId, {
            id: `${ann.id}__from`,
            quote: ann.target.quote,
            occurrence: ann.target.occurrence ?? 0,
          });
        }
        if (ann.toTarget?.blockId && ann.toTarget.quote) {
          addReq(ann.toTarget.blockId, {
            id: `${ann.id}__to`,
            quote: ann.toTarget.quote,
            occurrence: ann.toTarget.occurrence ?? 0,
          });
        }
      }
    }

    if (showUserMarks && userScratchMarks) {
      for (const mark of userScratchMarks) {
        addReq(mark.blockId, {
          id: `user_mark_${mark.id}`,
          quote: mark.quote,
        });
      }
    }

    return map;
  }, [blocks, steps, showUserMarks, userScratchMarks]);

  const measureAnchorsAndTrack = useCallback(() => {
    const container = stageRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    // SVG is `absolute inset-0` inside `stageRef` -> its origin is the padding-box (inside borders)!
    const originX = containerRect.left + container.clientLeft;
    const originY = containerRect.top + container.clientTop;
    setStageSize((prev) =>
      prev.width === container.clientWidth && prev.height === container.clientHeight
        ? prev
        : { width: container.clientWidth, height: container.clientHeight },
    );

    const sameRect = (a: Rect | null, b: Rect | null): boolean =>
      a === b ||
      (a !== null &&
        b !== null &&
        Math.abs(a.x - b.x) < 0.5 &&
        Math.abs(a.y - b.y) < 0.5 &&
        Math.abs(a.width - b.width) < 0.5 &&
        Math.abs(a.height - b.height) < 0.5);

    // Compute exact inner viewport clip rect (excluding borders & scrollbars) for the scrollable
    // vertical passage container so sliding text clips razor-cleanly with zero spillover!
    const vEl = verticalScrollRef.current;
    if (vEl) {
      const vRect = vEl.getBoundingClientRect();
      const clipR: Rect = {
        x: vRect.left + vEl.clientLeft - originX,
        y: vRect.top + vEl.clientTop - originY,
        width: vEl.clientWidth,
        height: vEl.clientHeight,
      };
      setPassageClipRect((prev) => (sameRect(prev, clipR) ? prev : clipR));
      setPassageBounds((prev) => (sameRect(prev, clipR) ? prev : clipR));
    } else {
      setPassageClipRect((prev) => (prev === null ? prev : null));
      const pSec = passageSectionRef.current;
      if (pSec) {
        const pRect = pSec.getBoundingClientRect();
        const nextBounds: Rect = {
          x: pRect.left - originX,
          y: pRect.top - originY,
          width: pRect.width,
          height: pRect.height,
        };
        setPassageBounds((prev) => (sameRect(prev, nextBounds) ? prev : nextBounds));
      } else {
        setPassageBounds((prev) => (prev === null ? prev : null));
      }
    }

    // 1. Measure all annotation anchor bounding rects relative to the SVG padding-box origin
    lastVerticalChildLeftRef.current =
      vEl && vEl.firstElementChild
        ? vEl.firstElementChild.getBoundingClientRect().left - vEl.getBoundingClientRect().left
        : null;
    const inPassageIds = new Set<string>();
    const buckets = new Map<string, { rects: Rect[]; direction: WritingDirection }>();
    const nodes = container.querySelectorAll<HTMLElement>('[data-anchor-ids]');

    nodes.forEach((node) => {
      const rawIds = node.dataset.anchorIds;
      if (!rawIds) return;
      const ids = rawIds.split(',').filter(Boolean);
      const isInsideVerticalScroll = Boolean(vEl && vEl.contains(node));
      if (isInsideVerticalScroll) {
        for (const id of ids) inPassageIds.add(id);
      }
      const dir: WritingDirection =
        node.dataset.dir === 'vertical' ? 'vertical' : 'horizontal';
      const clientRects = Array.from(node.getClientRects());

      for (const cr of clientRects) {
        if (cr.width < 1 || cr.height < 1) continue;
        const relRect: Rect = {
          x: cr.left - originX,
          y: cr.top - originY,
          width: cr.width,
          height: cr.height,
        };
        for (const id of ids) {
          const entry = buckets.get(id) ?? { rects: [], direction: dir };
          entry.rects.push(relRect);
          buckets.set(id, entry);
        }
      }
    });
    passageAnchorIdsRef.current = inPassageIds;

    const resolved = new Map<string, AnchorGeometry>();
    for (const [id, entry] of buckets) {
      const mergedLines = mergeAdjacentFragmentRects(entry.rects, entry.direction);
      const u = unionRects(mergedLines);
      if (u) {
        resolved.set(id, {
          rects: mergedLines,
          unionRect: u,
          direction: entry.direction,
        });
      }
    }
    setGeometryMap(resolved);

    // 2. Measure continuous column-by-column / line-by-line Reading Track across all blocks!
    const segs: PixelReadingSegment[] = [];
    const blockEls = container.querySelectorAll<HTMLElement>('[data-reading-block-id]');
    blockEls.forEach((el) => {
      const blockId = el.dataset.readingBlockId;
      if (!blockId) return;
      const dir: WritingDirection = el.dataset.dir === 'vertical' ? 'vertical' : 'horizontal';
      const isNote = el.dataset.isNote === 'true';
      const totalChars = (blockTextMap.get(blockId) ?? '').length || 1;
      const rawRects = collectElementTextLineRects(el, originX, originY, dir);
      if (rawRects.length === 0) return;

      const totalLen =
        rawRects.reduce((sum, r) => sum + (dir === 'vertical' ? r.height : r.width), 0) || 1;
      let charCursor = 0;

      rawRects.forEach((r, idx) => {
        const segLen = dir === 'vertical' ? r.height : r.width;
        const nextChar =
          idx === rawRects.length - 1
            ? totalChars
            : Math.min(totalChars, Math.round(charCursor + (segLen / totalLen) * totalChars));
        if (dir === 'vertical') {
          const cx = r.x + r.width / 2;
          segs.push({
            blockId,
            startChar: charCursor,
            endChar: Math.max(charCursor + 1, nextChar),
            x1: cx,
            y1: r.y,
            x2: cx,
            y2: r.y + r.height,
            direction: 'vertical',
            isNote,
          });
        } else {
          const cy = r.y + r.height / 2;
          segs.push({
            blockId,
            startChar: charCursor,
            endChar: Math.max(charCursor + 1, nextChar),
            x1: r.x,
            y1: cy,
            x2: r.x + r.width,
            y2: cy,
            direction: 'horizontal',
            isNote,
          });
        }
        charCursor = nextChar;
      });
    });

    setReadingSegments(segs);
  }, [blockTextMap]);

  // Smooth rAF-coalesced scroll handler: shifts cached passage coordinates by the measured horizontal
  // scroll delta (1 DOM read) instead of re-running createRange()/getClientRects() across all text!
  const handleVerticalPassageScroll = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const vEl = verticalScrollRef.current;
      const childLeft =
        vEl && vEl.firstElementChild
          ? vEl.firstElementChild.getBoundingClientRect().left - vEl.getBoundingClientRect().left
          : null;
      if (childLeft === null || lastVerticalChildLeftRef.current === null) {
        measureAnchorsAndTrack();
        return;
      }
      const dx = childLeft - lastVerticalChildLeftRef.current;
      if (Math.abs(dx) < 0.25) return;
      lastVerticalChildLeftRef.current = childLeft;

      const inPassage = passageAnchorIdsRef.current;
      if (inPassage.size > 0) {
        setGeometryMap((prev) => {
          const next = new Map(prev);
          for (const id of inPassage) {
            const geom = prev.get(id);
            if (!geom) continue;
            next.set(id, {
              ...geom,
              rects: geom.rects.map((r) => ({ ...r, x: r.x + dx })),
              unionRect: { ...geom.unionRect, x: geom.unionRect.x + dx },
            });
          }
          return next;
        });
      }
      setReadingSegments((prev) =>
        prev.map((seg) =>
          seg.direction === 'vertical'
            ? { ...seg, x1: seg.x1 + dx, x2: seg.x2 + dx }
            : seg,
        ),
      );
    });
  }, [measureAnchorsAndTrack]);

  useLayoutEffect(() => {
    measureAnchorsAndTrack();
  }, [
    measureAnchorsAndTrack,
    writingDirection,
    viewMode,
    blocks,
    questions,
    steps,
    showReadingAid,
    showUserMarks,
  ]);

  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    const ro = new ResizeObserver(() => {
      measureAnchorsAndTrack();
    });
    ro.observe(container);
    if (contentRef.current) ro.observe(contentRef.current);
    if (verticalScrollRef.current) ro.observe(verticalScrollRef.current);

    let cancelled = false;
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) measureAnchorsAndTrack();
      });
    }

    const rafId = window.requestAnimationFrame(() => {
      if (!cancelled) measureAnchorsAndTrack();
    });
    const timer = window.setTimeout(measureAnchorsAndTrack, 160);
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timer);
      if (scrollRafRef.current !== null) {
        window.cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
      ro.disconnect();
    };
  }, [measureAnchorsAndTrack, writingDirection]);

  // Gently scroll active step target into view when manually stepping (or when eye-gaze is OFF),
  // clearing the sticky top header and scrolling the vertical-rl inner passage box if needed.
  // During active eye-gaze playback, useEyeGazeAutoScroll handles smooth tracking without conflict.
  useEffect(() => {
    if (viewMode !== 'process' || !hasPlaybackStarted) return;
    if (showEyeGaze && isPlaying) return;
    const step = steps[currentStepIndex];
    const firstAnn = step?.annotations[0];
    if (!firstAnn || !stageRef.current) return;
    const targetId = `${firstAnn.id}__from`;
    const candidates = stageRef.current.querySelectorAll<HTMLElement>('[data-anchor-ids]');
    const el = Array.from(candidates).find((node) =>
      node.dataset.anchorIds?.split(',').includes(targetId),
    );
    if (el) {
      const rect = el.getBoundingClientRect();
      const targetDir = el.dataset.dir === 'vertical' ? 'vertical' : 'horizontal';
      const anchorX =
        targetDir === 'vertical'
          ? rect.right - Math.min(20, rect.width / 2)
          : rect.left + Math.min(32, rect.width / 2);
      const anchorY = rect.top + Math.min(24, rect.height / 2);
      scrollViewportToClientPoint({
        eyeClientX: anchorX,
        eyeClientY: anchorY,
        innerEl: verticalScrollRef.current,
        writingDirection: targetDir,
      });
    }
  }, [viewMode, hasPlaybackStarted, showEyeGaze, isPlaying, currentStepIndex, steps]);

  const baseVisualItems = useMemo<ResolvedVisualAnnotation[]>(() => {
    const maxIdx = viewMode === 'result' ? steps.length - 1 : currentStepIndex;
    const list: ResolvedVisualAnnotation[] = [];

    for (let i = 0; i <= maxIdx && i < steps.length; i++) {
      const step = steps[i];
      const isStepActive = viewMode === 'process' && i === currentStepIndex;

      for (const ann of step.annotations) {
        if (!visibleCategories.has(ann.category)) continue;

        const fromGeo = geometryMap.get(`${ann.id}__from`);
        if (!fromGeo) continue;

        const toGeo = ann.toTarget ? geometryMap.get(`${ann.id}__to`) : undefined;
        const fromInPassageBlock = Boolean(
          ann.target.blockId && !ann.target.blockId.startsWith('q'),
        );
        const toInPassageBlock = Boolean(
          ann.toTarget?.blockId && !ann.toTarget.blockId.startsWith('q'),
        );
        const isConnector = ann.kind === 'arrow' || ann.kind === 'relation';
        const isCrossBoundaryConnector = Boolean(
          isConnector && toGeo && fromInPassageBlock !== toInPassageBlock,
        );
        // Only clip to the vertical passage scroll viewport when the mark stays INSIDE the passage!
        // Cross-boundary arrows (passage <-> question) MUST exit the passage box freely!
        const inPassage = Boolean(
          writingDirection === 'vertical' &&
            fromInPassageBlock &&
            !isCrossBoundaryConnector,
        );

        list.push({
          annotation: ann,
          stepNumber: step.stepNumber,
          rects: fromGeo.rects,
          unionRect: fromGeo.unionRect,
          toRect: toGeo?.unionRect,
          toRects: toGeo?.rects,
          effectiveDirection: fromGeo.direction,
          toDirection: toGeo?.direction,
          isActive: isStepActive,
          isHighlighted: highlightedAnnotationIds.has(ann.id),
          drawProgress: 1,
          inPassageScrollBox: inPassage,
          isCrossBoundaryConnector,
        });
      }
    }

    return list;
  }, [
    steps,
    viewMode,
    currentStepIndex,
    visibleCategories,
    geometryMap,
    highlightedAnnotationIds,
    writingDirection,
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

  const eyeSessionKey = `txt_${subject}_${writingDirection}_${title}_${blocks.length}`;
  // Exclude pacePreset & pencilTempo from eyeStepKey so changing pace/speed mid-step NEVER restarts from 0!
  const eyeStepKey = `txt_${writingDirection}_${currentStepIndex}_${steps[currentStepIndex]?.id ?? ''}`;

  const eyeTrack = useEyeGazeTracker({
    enabled: showEyeGaze && viewMode === 'process',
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
    readingSegments,
    activeTargets: activeGazeTargets,
    onTimelineDurationMs: onStepGazeDurationMs,
    onStepGazeComplete,
  });

  // Automatically scroll window & vertical-rl passage container whenever the AI eye moves off-screen
  useEyeGazeAutoScroll({
    enabled: showEyeGaze && viewMode === 'process' && isPlaying,
    stageOriginRef: stageRef,
    usePaddingBoxOrigin: true,
    innerScrollRef: verticalScrollRef,
    writingDirection,
    eyeGaze: eyeTrack.primary,
    eyeGazeStepKey: eyeTrack.stepKey,
    stepKey: eyeStepKey,
  });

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

  const isVertical = writingDirection === 'vertical';
  const passageFontClass =
    subject === 'english' ? 'font-en-serif text-[17px]' : 'font-jp-serif text-[18px]';

  return (
    <div className="flex flex-col gap-2.5">
      {/* Always-Visible Compact Black-Pencil Symbol Legend (凡例) */}
      <SymbolLegendBar subject={subject} inkMode={inkMode} />

      {/* Paper Aux Toolbar (Reading Aid / User Marks Comparison) */}
      {(hasReadingAid || (userScratchMarks && userScratchMarks.length > 0)) && (
        <div className="no-print flex flex-wrap items-center justify-end gap-2 rounded-xl border border-[#E5DFD3] bg-white/90 px-3 py-1.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {hasReadingAid && (
              <button
                type="button"
                onClick={() => setShowReadingAid((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition ${
                  showReadingAid
                    ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                    : 'border-[#E5DFD3] bg-white text-[#475569] hover:bg-[#F6F3EC]'
                }`}
              >
                {showReadingAid ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {subject === 'kanbun' ? '書き下し・訳' : '全訳'}
              </button>
            )}
            {userScratchMarks && userScratchMarks.length > 0 && (
              <button
                type="button"
                onClick={() => setShowUserMarks((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition ${
                  showUserMarks
                    ? 'border-[#B45309] bg-[#FFFBEB] text-[#92400E]'
                    : 'border-[#E5DFD3] bg-white text-[#475569] hover:bg-[#F6F3EC]'
                }`}
              >
                <Highlighter className="h-3.5 w-3.5" />
                自分のマーク ({userScratchMarks.length})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Full-Width Clean Exam Paper Surface with Scroll-Locked SVG Overlay */}
      <div
        ref={stageRef}
        className="exam-paper relative w-full overflow-hidden rounded-2xl border border-[#DFD8CA] px-8 py-7 sm:px-11 sm:py-8"
      >
        <div ref={contentRef} data-testid="exam-text-content-region">
          {/* Paper Title Header */}
          <div className="mb-6 border-b border-[#E2DACB] pb-4">
            <h2 className="font-jp-serif text-lg font-bold tracking-wide text-[#1C1E21] sm:text-xl">
              {title}
            </h2>
          </div>

          {/* Passage Section */}
          <section ref={passageSectionRef} aria-label="問題本文" className="relative z-10">
            {isVertical ? (
              <div
                ref={verticalScrollRef}
                data-testid="vertical-passage-scroller"
                tabIndex={0}
                role="region"
                aria-label="問題本文（縦書きスクロール）"
                onScroll={handleVerticalPassageScroll}
                className="vertical-exam-flow my-2 min-h-[380px] max-h-[540px] w-full rounded-xl border border-[#EDE7DC] bg-[#FDFBF7]/80 px-5 py-7 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                {blocks.map((block) => (
                  <div key={block.id} className="ml-8 first:ml-0">
                    {block.label && (
                      <span
                        style={{ writingMode: 'horizontal-tb' }}
                        className="mb-2 inline-block rounded bg-[#F1ECE2] px-1.5 py-0.5 text-xs font-semibold leading-none text-[#525866]"
                      >
                        {block.label}
                      </span>
                    )}
                    <p
                      data-reading-block-id={block.id}
                      data-dir="vertical"
                      data-is-note={block.label === '注' ? 'true' : undefined}
                      className={`${passageFontClass} indent-4 text-[#1C1E21]`}
                    >
                      {subject === 'kanbun' && block.kanbunTokens && block.kanbunTokens.length > 0
                        ? renderKanbunBlock(
                            block.text,
                            block.kanbunTokens,
                            anchorsByBlock.get(block.id) ?? [],
                            'vertical',
                          )
                        : renderAnchoredText(
                            block.text,
                            anchorsByBlock.get(block.id) ?? [],
                            'vertical',
                            showUserMarks,
                            userScratchMarks,
                          )}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="horizontal-exam-flow space-y-5">
                {blocks.map((block) => (
                  <div key={block.id} className="space-y-1.5">
                    <p className={`${passageFontClass} text-[#1C1E21]`}>
                      {block.label && (
                        <span className="mr-2.5 inline-block rounded bg-[#EFEAE0] px-2 py-0.5 font-sans text-xs font-bold text-[#475569]">
                          {block.label}
                        </span>
                      )}
                      <span
                        data-reading-block-id={block.id}
                        data-dir="horizontal"
                        data-is-note={block.label === '注' ? 'true' : undefined}
                      >
                        {subject === 'kanbun' && block.kanbunTokens && block.kanbunTokens.length > 0
                          ? renderKanbunBlock(
                              block.text,
                              block.kanbunTokens,
                              anchorsByBlock.get(block.id) ?? [],
                              'horizontal',
                            )
                          : renderAnchoredText(
                              block.text,
                              anchorsByBlock.get(block.id) ?? [],
                              'horizontal',
                              showUserMarks,
                              userScratchMarks,
                            )}
                      </span>
                    </p>
                    {showReadingAid && block.readingAid && (
                      <div className="rounded-lg border border-[#E5DFD3] bg-[#F8FAFC] px-3.5 py-2 text-xs leading-relaxed text-[#334155]">
                        {block.readingAid}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {isVertical && showReadingAid && (
              <div className="mt-4 space-y-2 rounded-xl border border-[#E5DFD3] bg-[#F8FAFC] p-4 text-xs leading-relaxed text-[#334155]">
                <p className="font-bold text-[#1C1E21]">
                  {subject === 'kanbun' ? '書き下し文・現代語訳ガイド' : '現代語訳ガイド'}
                </p>
                {blocks.map((b) =>
                  b.readingAid ? (
                    <p key={b.id}>
                      {b.label && <strong className="mr-1.5 text-[#475569]">[{b.label}]</strong>}
                      {b.readingAid}
                    </p>
                  ) : null,
                )}
              </div>
            )}
          </section>

          {/* Questions Section */}
          {questions.length > 0 && (
            <section aria-label="設問" className="relative z-10 mt-8 border-t border-[#E2DACB] pt-6">
              <h3 className="mb-4 text-xs font-bold tracking-wider text-[#5B677A]">
                設問
              </h3>
              <div className="space-y-6">
                {questions.map((q) => {
                  const userAns = userAnswers?.[q.id];
                  return (
                    <div
                      key={q.id}
                      className="rounded-xl border border-[#EAE3D5] bg-white/80 p-4 sm:p-5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-semibold leading-relaxed text-[#1C1E21]">
                          <span className="mr-2 inline-flex items-center rounded-md bg-[#1C1E21] px-2 py-0.5 text-xs font-bold text-white">
                            {q.numberLabel}
                          </span>
                          <span data-reading-block-id={q.id} data-dir="horizontal">
                            {renderAnchoredText(
                              q.prompt,
                              anchorsByBlock.get(q.id) ?? [],
                              'horizontal',
                              false,
                            )}
                          </span>
                        </p>
                        <span className="shrink-0 rounded-full bg-[#F1ECE2] px-2.5 py-0.5 text-[11px] font-semibold text-[#525866]">
                          {q.points}点
                        </span>
                      </div>

                      {q.choices && q.choices.length > 0 && (
                        <ul className="mt-3.5 space-y-2.5 pl-1">
                          {q.choices.map((c) => {
                            const isUserPicked = userAns === c.id;
                            const isCorrect =
                              viewMode === 'result' && q.correctChoiceId === c.id;
                            return (
                              <li
                                key={c.id}
                                className={`rounded-lg border px-3 py-2.5 text-sm leading-8 transition ${
                                  isCorrect
                                    ? 'border-[#1C1E21]/40 bg-[#F4F0E8]'
                                    : isUserPicked
                                      ? 'border-[#94A3B8] bg-[#F8FAFC]'
                                      : 'border-transparent bg-[#FAF8F4]'
                                }`}
                              >
                                <span className="mr-2 font-bold text-[#334155]">
                                  {c.label}
                                </span>
                                <span data-reading-block-id={c.id} data-dir="horizontal">
                                  {renderAnchoredText(
                                    c.text,
                                    anchorsByBlock.get(c.id) ?? [],
                                    'horizontal',
                                    false,
                                  )}
                                </span>
                                {isUserPicked && (
                                  <span className="ml-2 inline-block rounded bg-[#1C1E21] px-1.5 py-0.5 text-[10px] font-bold text-white">
                                    あなたの選択
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {q.type === 'descriptive' && userAns && (
                        <div className="mt-3 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#334155]">
                          <span className="font-bold">あなたの記述解答：</span>
                          <p className="mt-1 whitespace-pre-wrap text-sm text-[#1C1E21]">{userAns}</p>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>

        {/* Synchronized Live SVG Layer (Scroll-Locked + Outer-Margin Arrow Routing!) */}
        <AnnotationSvgLayer
          width={stageSize.width}
          height={stageSize.height}
          items={visualItems}
          dimInactive={viewMode === 'process'}
          inkMode={inkMode}
          passageClipRect={isVertical ? passageClipRect : null}
          passageBounds={passageBounds}
          eyeGaze={eyeTrack.primary}
          comparisonEyeGaze={eyeTrack.comparisonFast}
          eyeSpeedLabel={formatReadingPaceLabel(subject, pacePreset)}
          onSelectStep={onSelectStep}
        />
      </div>
    </div>
  );
};

function collectElementTextLineRects(
  el: HTMLElement,
  originX: number,
  originY: number,
  dir: WritingDirection,
): Rect[] {
  const range = document.createRange();
  range.selectNodeContents(el);
  const clientRects = Array.from(range.getClientRects());
  const raw: Rect[] = [];
  for (const cr of clientRects) {
    if (cr.width < 2 || cr.height < 2) continue;
    raw.push({
      x: cr.left - originX,
      y: cr.top - originY,
      width: cr.width,
      height: cr.height,
    });
  }
  return mergeAdjacentFragmentRects(raw, dir);
}

function getUserMarkClass(
  style: UserScratchMark['style'] | undefined,
  dir: WritingDirection,
): string {
  switch (style) {
    case 'box':
      return 'rounded-xs border-2 border-dashed border-[#92400E] bg-[#FEF3C7]/45 px-0.5';
    case 'double_underline':
      return dir === 'vertical'
        ? 'border-r-4 border-double border-[#92400E] bg-[#FEF3C7]/35'
        : 'border-b-4 border-double border-[#92400E] bg-[#FEF3C7]/35';
    case 'wavy_underline':
      return 'underline decoration-wavy decoration-[#92400E] decoration-2 bg-[#FEF3C7]/35';
    case 'underline':
      return dir === 'vertical'
        ? 'border-r-2 border-solid border-[#92400E] bg-[#FEF3C7]/35'
        : 'border-b-2 border-solid border-[#92400E] bg-[#FEF3C7]/35';
    case 'circle':
      return 'rounded-full border-2 border-dashed border-[#92400E] bg-[#FEF3C7]/45 px-1';
    default:
      return 'rounded-sm bg-[#FEF08A]/70';
  }
}

function renderVerticalSafeText(text: string, dir: WritingDirection): React.ReactNode {
  if (dir !== 'vertical' || !/[A-Za-z0-9]/.test(text)) {
    return text;
  }
  const runs = splitVerticalTypographyRuns(text);
  return runs.map((run, i) => {
    if (run.kind === 'normal') return <React.Fragment key={i}>{run.text}</React.Fragment>;
    const cls =
      run.kind === 'tcy'
        ? 'vertical-tcy'
        : run.kind === 'upright'
          ? 'vertical-upright'
          : 'vertical-latin';
    return (
      <span key={i} className={cls}>
        {run.text}
      </span>
    );
  });
}

function renderAnchoredText(
  text: string,
  requests: SpanAnchorRequest[],
  dir: WritingDirection,
  showUserMarks: boolean,
  userScratchMarks?: UserScratchMark[],
): React.ReactNode {
  const { segments } = buildTextSegments(text, requests);
  const preUlClass =
    dir === 'vertical' ? 'pre-underline-vertical' : 'pre-underline-horizontal';

  return segments.map((seg, idx) => {
    const userMarkId = showUserMarks
      ? seg.anchorIds.find((id) => id.startsWith('user_mark_'))
      : undefined;
    const matchedUserMark = userMarkId
      ? userScratchMarks?.find((m) => `user_mark_${m.id}` === userMarkId)
      : undefined;
    const aiAnchorIds = seg.anchorIds.filter(
      (id) => !id.startsWith('pre_ul_') && !id.startsWith('user_mark_'),
    );
    const hasPreUl = seg.preUnderlineLabels.length > 0;

    return (
      <React.Fragment key={`${seg.start}-${seg.end}-${idx}`}>
        {/* Render pre-underline labels (A, B, (A), (B)) OUTSIDE the anchor span so SVG marks hug ONLY the text! */}
        {seg.startingUnderlineLabels.map((u) => (
          <span
            key={u.id}
            className={
              dir === 'vertical'
                ? 'vertical-underline-badge rounded bg-[#334155] font-sans text-[10px] font-bold text-white select-none'
                : 'mx-0.5 inline-block rounded bg-[#334155] px-1 py-0.2 font-sans text-[10px] font-bold leading-tight text-white align-baseline select-none'
            }
          >
            {u.label}
          </span>
        ))}
        <span
          data-anchor-ids={aiAnchorIds.length > 0 ? aiAnchorIds.join(',') : undefined}
          data-dir={dir}
          className={`${hasPreUl ? preUlClass : ''} ${
            userMarkId ? getUserMarkClass(matchedUserMark?.style, dir) : ''
          }`}
        >
          {renderVerticalSafeText(seg.text, dir)}
        </span>
      </React.Fragment>
    );
  });
}

function renderKanbunBlock(
  text: string,
  tokens: KanbunToken[],
  requests: SpanAnchorRequest[],
  dir: WritingDirection,
): React.ReactNode {
  const { resolved } = buildTextSegments(text, requests);
  const preUlClass =
    dir === 'vertical' ? 'pre-underline-vertical' : 'pre-underline-horizontal';

  let cursor = 0;
  let lastUnderlineLabel: string | undefined;

  return tokens.map((tok, idx) => {
    const pos = text.indexOf(tok.kanji, cursor);
    const start = pos >= 0 ? pos : cursor;
    const end = start + tok.kanji.length;
    if (pos >= 0) cursor = end;

    const matchedIds: string[] = [];
    let hasUserMark = false;
    for (const span of resolved) {
      if (span.isPreUnderline) continue;
      if (span.start < end && span.end > start) {
        if (span.id.startsWith('user_mark_')) {
          hasUserMark = true;
        } else {
          matchedIds.push(span.id);
        }
      }
    }

    const showLabelBadge =
      tok.underlineLabel && tok.underlineLabel !== lastUnderlineLabel;
    lastUnderlineLabel = tok.underlineLabel;

    return (
      <span
        key={idx}
        data-anchor-ids={matchedIds.length > 0 ? matchedIds.join(',') : undefined}
        data-dir={dir}
        className={`kanbun-char-cell ${tok.underlineLabel ? preUlClass : ''} ${hasUserMark ? 'bg-[#FEF3C7]/85 rounded-xs' : ''}`}
      >
        {showLabelBadge && (
          <span
            style={{ writingMode: 'horizontal-tb' }}
            className="pointer-events-none absolute -right-4 -top-1 rounded bg-[#334155] px-1 font-sans text-[9px] font-bold leading-tight text-white"
          >
            {tok.underlineLabel}
          </span>
        )}
        <span>{tok.kanji}</span>
        {tok.furigana && <span className="kanbun-furigana">{tok.furigana}</span>}
        {tok.okurigana && <span className="kanbun-okurigana">{tok.okurigana}</span>}
        {tok.kaeriten && <span className="kanbun-kaeriten">{tok.kaeriten}</span>}
      </span>
    );
  });
}

function mergeAdjacentFragmentRects(rects: Rect[], dir: WritingDirection): Rect[] {
  if (rects.length <= 1) return rects;

  // Cluster fragments by column center X (vertical) or line center Y (horizontal)
  // without using a non-transitive comparator, then sort tracks in exact reading order!
  interface TrackCluster {
    anchorCenter: number;
    items: Rect[];
  }
  const clusters: TrackCluster[] = [];

  for (const r of rects) {
    const center = dir === 'vertical' ? r.x + r.width / 2 : r.y + r.height / 2;
    const thickness = dir === 'vertical' ? r.width : r.height;
    const tol = Math.max(8, Math.min(16, thickness * 0.65));

    let matched: TrackCluster | undefined;
    for (const c of clusters) {
      if (Math.abs(c.anchorCenter - center) <= tol) {
        matched = c;
        break;
      }
    }
    if (matched) {
      matched.items.push(r);
    } else {
      clusters.push({ anchorCenter: center, items: [r] });
    }
  }

  // Reading order of tracks: right-to-left for vertical, top-to-bottom for horizontal
  clusters.sort((a, b) =>
    dir === 'vertical'
      ? b.anchorCenter - a.anchorCenter
      : a.anchorCenter - b.anchorCenter,
  );

  const merged: Rect[] = [];
  for (const c of clusters) {
    c.items.sort((a, b) => (dir === 'vertical' ? a.y - b.y : a.x - b.x));
    let cur = c.items[0];
    for (let i = 1; i < c.items.length; i++) {
      const next = c.items[i];
      const gap =
        dir === 'vertical'
          ? next.y - (cur.y + cur.height)
          : next.x - (cur.x + cur.width);
      // Merge contiguous inline fragments on the same line/column (including small punctuation/badge gaps)
      if (gap <= 28) {
        const minX = Math.min(cur.x, next.x);
        const minY = Math.min(cur.y, next.y);
        const maxX = Math.max(cur.x + cur.width, next.x + next.width);
        const maxY = Math.max(cur.y + cur.height, next.y + next.height);
        cur = {
          x: minX,
          y: minY,
          width: maxX - minX,
          height: maxY - minY,
        };
      } else {
        merged.push(cur);
        cur = next;
      }
    }
    merged.push(cur);
  }

  return merged;
}
