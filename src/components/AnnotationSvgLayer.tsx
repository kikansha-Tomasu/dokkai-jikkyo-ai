import type { SampledGazeState } from '@/lib/eyeGaze.ts';
import {
  buildPenetratingConnector,
  buildSegmentedBoxPaths,
  buildSplitBracketPaths,
  buildUnderlinePath,
  buildWavyLinePath,
  pickClosestRectPair,
  type Rect,
} from '@/lib/geometry.ts';
import { COLOR_PALETTE } from '@shared/techniques.ts';
import type {
  Annotation,
  AnnotationColor,
  InkMode,
  WritingDirection,
} from '@shared/types.ts';
import React, { useMemo, useState } from 'react';

export interface ResolvedVisualAnnotation {
  annotation: Annotation;
  stepNumber: number;
  rects: Rect[];
  unionRect: Rect;
  toRect?: Rect;
  toRects?: Rect[];
  effectiveDirection: WritingDirection;
  toDirection?: WritingDirection;
  isActive: boolean;
  isHighlighted: boolean;
  /** Progressive front-to-back drawing progress [0..1] synchronized with the moving eye */
  drawProgress?: number;
  /** True if this annotation lies strictly inside the horizontally scrollable vertical passage box */
  inPassageScrollBox?: boolean;
  /** True if this arrow/relation crosses between passage text and questions/choices */
  isCrossBoundaryConnector?: boolean;
}

interface AnnotationSvgLayerProps {
  width: number;
  height: number;
  /** Stretch SVG cleanly to 100% of its relative image container via viewBox so resize/zoom NEVER drifts */
  fitContainer?: boolean;
  items: ResolvedVisualAnnotation[];
  dimInactive: boolean;
  inkMode: InkMode;
  editMode?: boolean;
  passageClipRect?: Rect | null;
  /** Bounding rect of the passage text area so arrows can curve cleanly OUTSIDE the text */
  passageBounds?: Rect | null;
  eyeGaze?: SampledGazeState | null;
  comparisonEyeGaze?: SampledGazeState | null;
  eyeSpeedLabel?: string;
  onSelectStep?: (stepNumber: number, annotationId: string) => void;
  onMoveAnnotation?: (annotationId: string, dxPx: number, dyPx: number) => void;
}

const ALL_COLORS: AnnotationColor[] = ['crimson', 'cobalt', 'emerald', 'amber', 'plum', 'slate'];

const BLACK_INK_ACTIVE = '#14171C';
const BLACK_INK_COMPLETED = '#2D333D';

interface AnnotationMarksGroupProps {
  width: number;
  height: number;
  items: ResolvedVisualAnnotation[];
  dimInactive: boolean;
  isExamBlack: boolean;
  editMode: boolean;
  passageClipRect: Rect | null;
  passageBounds: Rect | null;
  onSelectStep?: (stepNumber: number, annotationId: string) => void;
  onMoveAnnotation?: (annotationId: string, dxPx: number, dyPx: number) => void;
}

const AnnotationMarksGroup: React.FC<AnnotationMarksGroupProps> = React.memo(
  ({
    width,
    height,
    items,
    dimInactive,
    isExamBlack,
    editMode,
    passageClipRect,
    passageBounds,
    onSelectStep,
    onMoveAnnotation,
  }) => {
    const [hoveredId, setHoveredId] = useState<string | null>(null);
    const [dragState, setDragState] = useState<{
      annotationId: string;
      startX: number;
      startY: number;
      dx: number;
      dy: number;
    } | null>(null);

    // Track all non-connector marked quotes per blockId so arrow/relation endpoints that overlap
    // existing underlines/boxes/circles NEVER draw redundant frames on top!
    const markedQuotesByBlock = useMemo(() => {
      const map = new Map<string, string[]>();
      for (const it of items) {
        if (it.annotation.kind === 'arrow' || it.annotation.kind === 'relation') continue;
        if ((it.drawProgress ?? 1) <= 0.005) continue;
        const bId = it.annotation.target.blockId;
        const q = it.annotation.target.quote?.trim();
        if (bId && q) {
          const arr = map.get(bId) ?? [];
          arr.push(q);
          map.set(bId, arr);
        }
      }
      return map;
    }, [items]);

    // Paint active / highlighted / hovered marks cleanly on top (with precomputed original index)
    const orderedItems = useMemo(() => {
      return items
        .map((item, origIdx) => ({ item, origIdx }))
        .sort((a, b) => {
          const aPri =
            a.item.annotation.id === hoveredId ? 3 : a.item.isActive ? 2 : a.item.isHighlighted ? 1 : 0;
          const bPri =
            b.item.annotation.id === hoveredId ? 3 : b.item.isActive ? 2 : b.item.isHighlighted ? 1 : 0;
          return aPri - bPri;
        });
    }, [items, hoveredId]);

    return (
      <>
        <defs>
        {/* Bold black pencil arrowheads */}
        <marker
          id="arrow-end-black"
          viewBox="0 0 10 10"
          refX="8.2"
          refY="5"
          markerWidth="6.2"
          markerHeight="6.2"
          orient="auto-start-reverse"
        >
          <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill={BLACK_INK_ACTIVE} />
        </marker>
        <marker
          id="arrow-start-black"
          viewBox="0 0 10 10"
          refX="1.8"
          refY="5"
          markerWidth="6.2"
          markerHeight="6.2"
          orient="auto"
        >
          <path d="M 10 1.2 L 0.8 5 L 10 8.8 z" fill={BLACK_INK_ACTIVE} />
        </marker>

        {/* Optional color arrowheads for review_color mode */}
        {ALL_COLORS.map((c) => {
          const stroke = COLOR_PALETTE[c].stroke;
          return (
            <React.Fragment key={c}>
              <marker
                id={`arrow-end-${c}`}
                viewBox="0 0 10 10"
                refX="8.2"
                refY="5"
                markerWidth="6.2"
                markerHeight="6.2"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill={stroke} />
              </marker>
              <marker
                id={`arrow-start-${c}`}
                viewBox="0 0 10 10"
                refX="1.8"
                refY="5"
                markerWidth="6.2"
                markerHeight="6.2"
                orient="auto"
              >
                <path d="M 10 1.2 L 0.8 5 L 10 8.8 z" fill={stroke} />
              </marker>
            </React.Fragment>
          );
        })}

        <filter id="symbol-shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodColor="#14171C" floodOpacity="0.16" />
        </filter>

        <radialGradient id="eye-halo-black" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#14171C" stopOpacity="0.16" />
          <stop offset="65%" stopColor="#14171C" stopOpacity="0.05" />
          <stop offset="100%" stopColor="#14171C" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="eye-halo-color" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
          <stop offset="65%" stopColor="#2563EB" stopOpacity="0.07" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="eye-halo-fast" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#B45309" stopOpacity="0.20" />
          <stop offset="65%" stopColor="#B45309" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#B45309" stopOpacity="0" />
        </radialGradient>

        {passageClipRect && (
          <>
            <clipPath id="passage-viewport-clip">
              <rect
                x={Math.max(0, passageClipRect.x)}
                y={Math.max(0, passageClipRect.y)}
                width={Math.max(0, passageClipRect.width)}
                height={Math.max(0, passageClipRect.height)}
                rx={10}
              />
            </clipPath>
            {/* Expanded top/bottom vertical margin clip so intra-passage arrows can arc cleanly OUTSIDE the text columns! */}
            <clipPath id="passage-connector-clip">
              <rect
                x={Math.max(0, passageClipRect.x - 10)}
                y={Math.max(0, passageClipRect.y - 44)}
                width={Math.min(width, passageClipRect.width + 20)}
                height={Math.min(height, passageClipRect.height + 88)}
              />
            </clipPath>
          </>
        )}
      </defs>

      {orderedItems.map(({ item, origIdx }) => {
        const {
          annotation,
          stepNumber,
          rects,
          unionRect,
          toRect,
          toRects,
          effectiveDirection,
          toDirection,
          isActive,
          isHighlighted,
          drawProgress = 1,
          inPassageScrollBox = false,
          isCrossBoundaryConnector = false,
        } = item;

        // Do not show mark before the smoothly moving eye has read up to it!
        if (drawProgress <= 0.005) return null;

        const isConnectorKind =
          annotation.kind === 'arrow' || annotation.kind === 'relation';

        // Skip vertical-passage marks that have scrolled completely outside the scroll viewport
        // (Cross-boundary arrows to questions remain visible as long as their destination is on screen)
        if (passageClipRect && inPassageScrollBox && !isCrossBoundaryConnector) {
          const allRects = [...rects, ...(toRects ?? (toRect ? [toRect] : []))];
          const anyVisible = allRects.some(
            (r) =>
              r.x + r.width >= passageClipRect.x - 8 &&
              r.x <= passageClipRect.x + passageClipRect.width + 8 &&
              r.y + r.height >= passageClipRect.y - 8 &&
              r.y <= passageClipRect.y + passageClipRect.height + 8,
          );
          if (!anyVisible) return null;
        }

        const colorPal = COLOR_PALETTE[annotation.color] ?? COLOR_PALETTE.crimson;
        const isHovered = annotation.id === hoveredId;
        const emphasized = isActive || isHighlighted || isHovered;

        const stroke = isExamBlack
          ? emphasized
            ? BLACK_INK_ACTIVE
            : BLACK_INK_COMPLETED
          : colorPal.stroke;

        const fillSoft = isExamBlack
          ? emphasized
            ? 'rgba(20, 23, 28, 0.08)'
            : 'rgba(20, 23, 28, 0.04)'
          : colorPal.fillSoft;

        const markerKey = isExamBlack ? 'black' : annotation.color;
        const opacity = emphasized ? 1 : dimInactive ? 0.72 : 0.94;
        // Bold, crisp pencil strokes clearly thicker than printed text yet tidy within line gaps
        const strokeWidth = emphasized ? 2.65 : 2.15;

        const isDraggingThis = dragState?.annotationId === annotation.id;
        const dragTransform = isDraggingThis
          ? `translate(${dragState.dx.toFixed(1)}, ${dragState.dy.toFixed(1)})`
          : undefined;

        // Cross-boundary arrows MUST NEVER be clipped to the passage box so they freely exit to questions!
        // Intra-passage arrows use the vertically padded clip so they arc cleanly outside top/bottom text edges!
        const clipAttr =
          passageClipRect && inPassageScrollBox && !isCrossBoundaryConnector
            ? isConnectorKind
              ? 'url(#passage-connector-clip)'
              : 'url(#passage-viewport-clip)'
            : undefined;

        return (
          <g
            key={`${annotation.id}-${stepNumber}`}
            clipPath={clipAttr}
            transform={dragTransform}
            data-testid="exam-svg-mark"
            data-annotation-id={annotation.id}
            data-ink-mode={isExamBlack ? 'exam_black' : 'review_color'}
            className={`pointer-events-auto transition-opacity duration-150 ${
              editMode
                ? isDraggingThis
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-pointer'
            }`}
            style={{ opacity, touchAction: editMode ? 'none' : undefined }}
            onMouseEnter={() => setHoveredId(annotation.id)}
            onMouseLeave={() => setHoveredId((prev) => (prev === annotation.id ? null : prev))}
            onPointerDown={(e) => {
              if (!editMode || !onMoveAnnotation) return;
              e.stopPropagation();
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              setDragState({
                annotationId: annotation.id,
                startX: e.clientX,
                startY: e.clientY,
                dx: 0,
                dy: 0,
              });
            }}
            onPointerMove={(e) => {
              if (!dragState || dragState.annotationId !== annotation.id) return;
              e.stopPropagation();
              setDragState((prev) =>
                prev
                  ? { ...prev, dx: e.clientX - prev.startX, dy: e.clientY - prev.startY }
                  : null,
              );
            }}
            onPointerUp={(e) => {
              if (!dragState || dragState.annotationId !== annotation.id) return;
              e.stopPropagation();
              if (Math.hypot(dragState.dx, dragState.dy) > 2) {
                onMoveAnnotation?.(annotation.id, dragState.dx, dragState.dy);
              }
              setDragState(null);
            }}
            onPointerCancel={() => {
              setDragState(null);
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (!editMode) {
                onSelectStep?.(stepNumber, annotation.id);
              }
            }}
            role="button"
            tabIndex={0}
            aria-label={`STEP ${stepNumber}: ${annotation.label || annotation.kind}`}
            onKeyDown={(e) => {
              if (!editMode && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                onSelectStep?.(stepNumber, annotation.id);
              }
            }}
          >
            {/* Native concise hover tooltip — zero visual clutter on the sheet */}
            <title>
              {`STEP ${stepNumber}${annotation.label ? `：${annotation.label}` : ''}`}
            </title>

            {editMode && (
              <rect
                x={unionRect.x - 4}
                y={unionRect.y - 4}
                width={unionRect.width + 8}
                height={unionRect.height + 8}
                rx={5}
                fill="rgba(20, 23, 28, 0.06)"
                stroke="#14171C"
                strokeWidth={1.1}
                strokeDasharray="3 2"
              />
            )}

            {/* Pure pencil/ink symbol directly on the text, progressively drawn front-to-back */}
            {renderPrimitive({
              annotation,
              rects,
              unionRect,
              toRect,
              toRects,
              effectiveDirection,
              toDirection,
              stroke,
              fillSoft,
              markerKey,
              strokeWidth,
              progress: Math.max(0, Math.min(1, drawProgress)),
              curveBias: origIdx % 2 === 0 ? 1 : -1,
              markedQuotesByBlock,
              passageBounds: passageBounds ?? passageClipRect,
              stageWidth: width,
              stageHeight: height,
              isCrossBoundaryConnector,
            })}
          </g>
        );
      })}
      </>
    );
  },
);
AnnotationMarksGroup.displayName = 'AnnotationMarksGroup';

export const AnnotationSvgLayer: React.FC<AnnotationSvgLayerProps> = ({
  width,
  height,
  fitContainer = false,
  items,
  dimInactive,
  inkMode,
  editMode = false,
  passageClipRect = null,
  passageBounds = null,
  eyeGaze = null,
  comparisonEyeGaze = null,
  eyeSpeedLabel,
  onSelectStep,
  onMoveAnnotation,
}) => {
  if (width <= 0 || height <= 0) return null;
  const isExamBlack = inkMode === 'exam_black';

  return (
    <svg
      className={
        fitContainer
          ? 'pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible'
          : 'pointer-events-none absolute inset-0 z-20 overflow-visible'
      }
      width={fitContainer ? undefined : width}
      height={fitContainer ? undefined : height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio={fitContainer ? 'none' : undefined}
      aria-label="読解記号オーバーレイ"
    >
      <AnnotationMarksGroup
        width={width}
        height={height}
        items={items}
        dimInactive={dimInactive}
        isExamBlack={isExamBlack}
        editMode={editMode}
        passageClipRect={passageClipRect}
        passageBounds={passageBounds}
        onSelectStep={onSelectStep}
        onMoveAnnotation={onMoveAnnotation}
      />

      {/* Smooth Continuous Eye-Gaze Indicator(s) (👁) rendered outside memoized marks */}
      {comparisonEyeGaze &&
        renderEyeGazeMarker(comparisonEyeGaze, width, height, {
          variant: 'fast',
          isExamBlack,
          testId: 'ai-eye-gaze-fast',
          miniTag: '速',
        })}
      {eyeGaze &&
        renderEyeGazeMarker(eyeGaze, width, height, {
          variant: 'primary',
          isExamBlack,
          testId: 'ai-eye-gaze-marker',
          speedLabel: eyeSpeedLabel,
          miniTag: comparisonEyeGaze ? '平' : undefined,
        })}
    </svg>
  );
};

interface PrimitiveRenderArgs {
  annotation: Annotation;
  rects: Rect[];
  unionRect: Rect;
  toRect?: Rect;
  toRects?: Rect[];
  effectiveDirection: WritingDirection;
  toDirection?: WritingDirection;
  stroke: string;
  fillSoft: string;
  markerKey: string;
  strokeWidth: number;
  progress: number;
  curveBias: number;
  markedQuotesByBlock: Map<string, string[]>;
  passageBounds?: Rect | null;
  stageWidth: number;
  stageHeight: number;
  isCrossBoundaryConnector?: boolean;
}

/**
 * Computes per-segment progressive draw ratio [0..1] in reading order (front-to-back)
 * so multi-column vertical underlines or multi-line English underlines grow smoothly behind the eye!
 */
function segmentProgress(rects: Rect[], index: number, overallProgress: number, dir: WritingDirection): number {
  if (overallProgress >= 0.999) return 1;
  if (overallProgress <= 0) return 0;
  const lengths = rects.map((r) => Math.max(1, dir === 'vertical' ? r.height : r.width));
  const total = lengths.reduce((a, b) => a + b, 0) || 1;
  let before = 0;
  for (let i = 0; i < index; i++) before += lengths[i];
  const segStart = before / total;
  const segEnd = (before + lengths[index]) / total;
  if (overallProgress <= segStart) return 0;
  if (overallProgress >= segEnd) return 1;
  return (overallProgress - segStart) / Math.max(0.001, segEnd - segStart);
}

function renderSegmentedAnchorFrame(
  frameRects: Rect[],
  dir: WritingDirection,
  stroke: string,
  strokeWidth: number,
  haloColor: string,
  dashed: boolean,
  pad = 2.0,
): React.ReactNode {
  if (frameRects.length === 0) return null;
  if (frameRects.length === 1) {
    const r = frameRects[0];
    return (
      <rect
        x={r.x - pad}
        y={r.y - pad}
        width={r.width + pad * 2}
        height={r.height + pad * 2}
        rx={3}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={dashed ? '5 2.5' : undefined}
        opacity={0.88}
      />
    );
  }
  const segPaths = buildSegmentedBoxPaths(frameRects, dir, pad);
  return segPaths.map((d, idx) => (
    <React.Fragment key={idx}>
      <path
        d={d}
        fill="none"
        stroke={haloColor}
        strokeWidth={strokeWidth + 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.78}
      />
      <path
        d={d}
        fill="none"
        stroke={stroke}
        strokeWidth={strokeWidth}
        strokeDasharray={dashed ? '5 2.5' : undefined}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.88}
      />
    </React.Fragment>
  ));
}

function isSpanAlreadyMarked(
  markedQuotesByBlock: Map<string, string[]>,
  blockId?: string,
  quote?: string,
): boolean {
  if (!blockId || !quote) return false;
  const clean = quote.trim();
  if (!clean) return false;
  const existing = markedQuotesByBlock.get(blockId);
  if (!existing || existing.length === 0) return false;
  return existing.some((q) => q === clean || q.includes(clean) || clean.includes(q));
}

/**
 * Clean, well-bounded emphasis for an unmarked connector endpoint:
 * - Single-segment phrase -> clean solid underline (never a choppy dashed box!)
 * - Multi-segment wrapped phrase -> crisp split brackets `[ ... ]` strictly at start & end (never cut off mid-column!)
 */
function renderCleanEndpointEmphasis(
  frameRects: Rect[],
  dir: WritingDirection,
  stroke: string,
  strokeWidth: number,
  haloColor: string,
): React.ReactNode {
  if (frameRects.length === 0) return null;
  if (frameRects.length === 1) {
    const d = buildUnderlinePath(frameRects[0], dir, 2.0);
    return (
      <>
        <path
          d={d}
          fill="none"
          stroke={haloColor}
          strokeWidth={strokeWidth + 1.8}
          strokeLinecap="round"
          opacity={0.82}
        />
        <path
          d={d}
          fill="none"
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          opacity={0.9}
        />
      </>
    );
  }
  const firstR = frameRects[0];
  const lastR = frameRects[frameRects.length - 1];
  const [p1, p2] = buildSplitBracketPaths(firstR, lastR, dir);
  return (
    <>
      <path d={p1} fill="none" stroke={haloColor} strokeWidth={strokeWidth + 1.8} strokeLinecap="round" strokeLinejoin="round" opacity={0.82} />
      <path d={p1} fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
      <path d={p2} fill="none" stroke={haloColor} strokeWidth={strokeWidth + 1.8} strokeLinecap="round" strokeLinejoin="round" opacity={0.82} />
      <path d={p2} fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" opacity={0.9} />
    </>
  );
}

function renderPrimitive(args: PrimitiveRenderArgs): React.ReactNode {
  const {
    annotation,
    rects,
    unionRect,
    toRect,
    toRects,
    effectiveDirection,
    toDirection,
    stroke,
    fillSoft,
    markerKey,
    strokeWidth,
    progress,
    curveBias,
    markedQuotesByBlock,
    passageBounds,
    stageWidth,
    stageHeight,
    isCrossBoundaryConnector,
  } = args;

  const activeRects = rects.length > 0 ? rects : [unionRect];
  const dashOffset = Math.max(0, 1 - progress);
  const haloColor = '#FDFBF7';

  switch (annotation.kind) {
    case 'underline':
      return activeRects.map((r, i) => {
        const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
        if (segP <= 0.005) return null;
        const d = buildUnderlinePath(r, effectiveDirection, 2.0);
        const off = (1 - segP).toFixed(4);
        return (
          <React.Fragment key={i}>
            <path
              d={d}
              fill="none"
              stroke={haloColor}
              strokeWidth={strokeWidth * 1.05 + 2.0}
              strokeLinecap="round"
              opacity={0.82}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <path
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth * 1.05}
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
          </React.Fragment>
        );
      });

    case 'double_underline':
      return activeRects.map((r, i) => {
        const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
        if (segP <= 0.005) return null;
        const off = (1 - segP).toFixed(4);
        const d1 = buildUnderlinePath(r, effectiveDirection, 1.4);
        const d2 = buildUnderlinePath(r, effectiveDirection, 4.4);
        const w = strokeWidth * 0.9;
        return (
          <React.Fragment key={i}>
            <path
              d={d1}
              fill="none"
              stroke={haloColor}
              strokeWidth={w + 1.8}
              strokeLinecap="round"
              opacity={0.82}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <path
              d={d2}
              fill="none"
              stroke={haloColor}
              strokeWidth={w + 1.8}
              strokeLinecap="round"
              opacity={0.82}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <path
              d={d1}
              fill="none"
              stroke={stroke}
              strokeWidth={w}
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <path
              d={d2}
              fill="none"
              stroke={stroke}
              strokeWidth={w}
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
          </React.Fragment>
        );
      });

    case 'wavy_underline':
      return activeRects.map((r, i) => {
        const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
        if (segP <= 0.005) return null;
        // Offset cleanly outside any pre-printed straight exam underline (傍線部A/B) so the wave stays razor-sharp
        const offsetR: Rect =
          effectiveDirection === 'vertical'
            ? { ...r, x: r.x + 2.4 }
            : { ...r, y: r.y + 1.8 };
        const d = buildWavyLinePath(offsetR, effectiveDirection, 2.0, 8.5);
        const off = (1 - segP).toFixed(4);
        return (
          <React.Fragment key={i}>
            <path
              d={d}
              fill="none"
              stroke={haloColor}
              strokeWidth={strokeWidth + 1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.8}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <path
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
          </React.Fragment>
        );
      });

    case 'box': {
      if (activeRects.length === 1) {
        const r = activeRects[0];
        return (
          <>
            <rect
              x={r.x - 2.2}
              y={r.y - 2.2}
              width={r.width + 4.4}
              height={r.height + 4.4}
              rx={3.5}
              fill="none"
              stroke={haloColor}
              strokeWidth={strokeWidth * 1.05 + 1.8}
              opacity={0.78}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
            <rect
              x={r.x - 2.2}
              y={r.y - 2.2}
              width={r.width + 4.4}
              height={r.height + 4.4}
              rx={3.5}
              fill={fillSoft}
              stroke={stroke}
              strokeWidth={strokeWidth * 1.05}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
          </>
        );
      }
      const boxPaths = buildSegmentedBoxPaths(activeRects, effectiveDirection, 2.2);
      return boxPaths.map((d, i) => {
        const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
        if (segP <= 0.005) return null;
        const r = activeRects[i];
        const off = (1 - segP).toFixed(4);
        return (
          <React.Fragment key={i}>
            <rect
              x={r.x - 2.2}
              y={r.y - 2.2}
              width={r.width + 4.4}
              height={r.height + 4.4}
              rx={2.5}
              fill={fillSoft}
              opacity={segP}
            />
            <path
              d={d}
              fill="none"
              stroke={haloColor}
              strokeWidth={strokeWidth * 1.05 + 1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.78}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <path
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={strokeWidth * 1.05}
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
          </React.Fragment>
        );
      });
    }

    case 'circle': {
      // Single segment -> tight ellipse; multi-segment wrap -> tight capsule/ellipse per segment
      // so wrapped words (e.g. 「こ｜の」) NEVER turn into a column-tall giant oval!
      if (activeRects.length === 1) {
        const r = activeRects[0];
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        const rx = Math.max(9.5, r.width / 2 + 3.5);
        const ry = Math.max(9.5, r.height / 2 + 3.5);
        return (
          <>
            <ellipse
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill="none"
              stroke={haloColor}
              strokeWidth={strokeWidth * 1.05 + 1.8}
              opacity={0.78}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
            <ellipse
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill={fillSoft}
              stroke={stroke}
              strokeWidth={strokeWidth * 1.05}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
          </>
        );
      }
      return activeRects.map((r, i) => {
        const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
        if (segP <= 0.005) return null;
        const cx = r.x + r.width / 2;
        const cy = r.y + r.height / 2;
        const rx = Math.max(9, r.width / 2 + 3.2);
        const ry = Math.max(9, r.height / 2 + 3.2);
        const off = (1 - segP).toFixed(4);
        return (
          <React.Fragment key={i}>
            <ellipse
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill="none"
              stroke={haloColor}
              strokeWidth={strokeWidth * 1.05 + 1.8}
              opacity={0.78}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
            <ellipse
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill={fillSoft}
              stroke={stroke}
              strokeWidth={strokeWidth * 1.05}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={off}
            />
          </React.Fragment>
        );
      });
    }

    case 'bracket': {
      const firstR = activeRects[0];
      const lastR = activeRects[activeRects.length - 1];
      const [p1, p2] = buildSplitBracketPaths(firstR, lastR, effectiveDirection);
      const off1 = Math.max(0, 1 - progress * 2).toFixed(4);
      const off2 = Math.max(0, 1 - (progress - 0.5) * 2).toFixed(4);
      const w = strokeWidth * 1.08;
      return (
        <>
          <path
            d={p1}
            fill="none"
            stroke={haloColor}
            strokeWidth={w + 1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.8}
            pathLength={1}
            strokeDasharray="1"
            strokeDashoffset={off1}
          />
          <path
            d={p1}
            fill="none"
            stroke={stroke}
            strokeWidth={w}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            strokeDasharray="1"
            strokeDashoffset={off1}
          />
          {progress > 0.5 && (
            <>
              <path
                d={p2}
                fill="none"
                stroke={haloColor}
                strokeWidth={w + 1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={0.8}
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={off2}
              />
              <path
                d={p2}
                fill="none"
                stroke={stroke}
                strokeWidth={w}
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={off2}
              />
            </>
          )}
        </>
      );
    }

    case 'slash': {
      const first = activeRects[0];
      const last = activeRects[activeRects.length - 1];
      // Place slashes strictly in the whitespace just outside the first & last characters!
      const s1 =
        effectiveDirection === 'vertical'
          ? `M ${(first.x - 2).toFixed(1)} ${(first.y - 1.5).toFixed(1)} L ${(first.x + first.width + 2).toFixed(1)} ${(first.y - 5.5).toFixed(1)}`
          : `M ${(first.x - 5.5).toFixed(1)} ${(first.y + first.height + 2.5).toFixed(1)} L ${(first.x - 0.5).toFixed(1)} ${(first.y - 2.5).toFixed(1)}`;
      const s2 =
        effectiveDirection === 'vertical'
          ? `M ${(last.x - 2).toFixed(1)} ${(last.y + last.height + 5.5).toFixed(1)} L ${(last.x + last.width + 2).toFixed(1)} ${(last.y + last.height + 1.5).toFixed(1)}`
          : `M ${(last.x + last.width + 0.5).toFixed(1)} ${(last.y + last.height + 2.5).toFixed(1)} L ${(last.x + last.width + 5.5).toFixed(1)} ${(last.y - 2.5).toFixed(1)}`;
      const w = strokeWidth * 1.1;
      return (
        <>
          <path d={s1} fill="none" stroke={haloColor} strokeWidth={w + 1.8} strokeLinecap="round" opacity={0.82} />
          <path d={s1} fill="none" stroke={stroke} strokeWidth={w} strokeLinecap="round" />
          {progress > 0.85 && (
            <>
              <path d={s2} fill="none" stroke={haloColor} strokeWidth={w + 1.8} strokeLinecap="round" opacity={0.82} />
              <path d={s2} fill="none" stroke={stroke} strokeWidth={w} strokeLinecap="round" />
            </>
          )}
        </>
      );
    }

    case 'strike': {
      // Mark the exact wrong/trap phrase INSIDE the choice (NEVER on the choice number ①〜④!):
      // Crisp pencil underline directly under the wrong clause leading into a bold hand-drawn ×.
      const isChoiceBlock = /^q\d+_c\d+$/.test(annotation.target.blockId ?? '');
      const lastR = activeRects[activeRects.length - 1];
      const hasInlineTailRoom =
        effectiveDirection === 'horizontal' ? lastR.width > 30 : lastR.height > 30;
      const tailX =
        effectiveDirection === 'vertical'
          ? lastR.x + lastR.width + 2.8
          : hasInlineTailRoom
            ? lastR.x + lastR.width - 5.0
            : lastR.x + lastR.width + 6.5;
      const tailY =
        effectiveDirection === 'vertical'
          ? hasInlineTailRoom
            ? lastR.y + lastR.height - 5.0
            : lastR.y + lastR.height + 6.5
          : lastR.y + lastR.height + 1.4;
      const s1P = Math.max(0, Math.min(1, (progress - 0.52) / 0.24));
      const s2P = Math.max(0, Math.min(1, (progress - 0.72) / 0.24));

      return (
        <g data-choice-verdict={isChoiceBlock ? 'wrong' : undefined}>
          {activeRects.map((r, i) => {
            const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
            if (segP <= 0.005) return null;
            const isLast = i === activeRects.length - 1;
            const trimmedR: Rect =
              isLast && hasInlineTailRoom && effectiveDirection === 'horizontal'
                ? { ...r, width: Math.max(6, r.width - 13) }
                : isLast && hasInlineTailRoom && effectiveDirection === 'vertical'
                  ? { ...r, height: Math.max(6, r.height - 13) }
                  : r;
            const d = buildUnderlinePath(trimmedR, effectiveDirection, 2.0);
            const off = (1 - segP).toFixed(4);
            return (
              <React.Fragment key={i}>
                <path
                  d={d}
                  fill="none"
                  stroke={haloColor}
                  strokeWidth={strokeWidth + 1.6}
                  strokeLinecap="round"
                  opacity={0.85}
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={off}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth * 0.94}
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={off}
                />
              </React.Fragment>
            );
          })}

          {/* Bold, unmistakable pencil × directly at the decisive wrong phrase inside the choice */}
          {s1P > 0.01 && (
            <g
              transform={`translate(${tailX.toFixed(1)}, ${tailY.toFixed(1)})`}
              data-testid={isChoiceBlock ? 'choice-mark-x' : undefined}
            >
              <path
                d="M -4.3 -4.3 L 4.3 4.3"
                fill="none"
                stroke={haloColor}
                strokeWidth={strokeWidth + 2.2}
                strokeLinecap="round"
                opacity={0.92}
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={(1 - s1P).toFixed(4)}
              />
              <path
                d="M -4.3 -4.3 L 4.3 4.3"
                fill="none"
                stroke={stroke}
                strokeWidth={strokeWidth * 1.05}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={(1 - s1P).toFixed(4)}
              />
              {s2P > 0.01 && (
                <>
                  <path
                    d="M 4.3 -4.3 L -4.3 4.3"
                    fill="none"
                    stroke={haloColor}
                    strokeWidth={strokeWidth + 2.2}
                    strokeLinecap="round"
                    opacity={0.92}
                    pathLength={1}
                    strokeDasharray="1"
                    strokeDashoffset={(1 - s2P).toFixed(4)}
                  />
                  <path
                    d="M 4.3 -4.3 L -4.3 4.3"
                    fill="none"
                    stroke={stroke}
                    strokeWidth={strokeWidth * 1.05}
                    strokeLinecap="round"
                    pathLength={1}
                    strokeDasharray="1"
                    strokeDashoffset={(1 - s2P).toFixed(4)}
                  />
                </>
              )}
            </g>
          )}
        </g>
      );
    }

    case 'check': {
      // Mark the exact decisive matching phrase INSIDE the choice (NEVER on the choice number ①〜④!):
      // Crisp double-underline directly under the valid clause leading into a bold hand-drawn ○.
      const isChoiceBlock = /^q\d+_c\d+$/.test(annotation.target.blockId ?? '');
      const lastR = activeRects[activeRects.length - 1];
      const hasInlineTailRoom =
        effectiveDirection === 'horizontal' ? lastR.width > 34 : lastR.height > 34;
      const tailX =
        effectiveDirection === 'vertical'
          ? lastR.x + lastR.width + 3.0
          : hasInlineTailRoom
            ? lastR.x + lastR.width - 5.5
            : lastR.x + lastR.width + 7.5;
      const tailY =
        effectiveDirection === 'vertical'
          ? hasInlineTailRoom
            ? lastR.y + lastR.height - 5.5
            : lastR.y + lastR.height + 7.5
          : lastR.y + lastR.height + 1.6;
      const w = strokeWidth * 0.88;
      const circleP = Math.max(0, Math.min(1, (progress - 0.55) / 0.42));

      return (
        <g data-choice-verdict={isChoiceBlock ? 'correct' : undefined}>
          {activeRects.map((r, i) => {
            const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
            if (segP <= 0.005) return null;
            const isLast = i === activeRects.length - 1;
            const trimmedR: Rect =
              isLast && hasInlineTailRoom && effectiveDirection === 'horizontal'
                ? { ...r, width: Math.max(6, r.width - 15) }
                : isLast && hasInlineTailRoom && effectiveDirection === 'vertical'
                  ? { ...r, height: Math.max(6, r.height - 15) }
                  : r;
            const off = (1 - segP).toFixed(4);
            const d1 = buildUnderlinePath(trimmedR, effectiveDirection, 1.4);
            const d2 = buildUnderlinePath(trimmedR, effectiveDirection, 4.0);
            return (
              <React.Fragment key={i}>
                <path
                  d={d1}
                  fill="none"
                  stroke={haloColor}
                  strokeWidth={w + 1.6}
                  strokeLinecap="round"
                  opacity={0.85}
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={off}
                />
                <path
                  d={d2}
                  fill="none"
                  stroke={haloColor}
                  strokeWidth={w + 1.6}
                  strokeLinecap="round"
                  opacity={0.85}
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={off}
                />
                <path
                  d={d1}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={w}
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={off}
                />
                <path
                  d={d2}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={w}
                  strokeLinecap="round"
                  pathLength={1}
                  strokeDasharray="1"
                  strokeDashoffset={off}
                />
              </React.Fragment>
            );
          })}

          {/* Bold, unmistakable hollow pencil ○ directly at the decisive valid phrase inside the choice */}
          {circleP > 0.01 && (
            <g
              transform={`translate(${tailX.toFixed(1)}, ${tailY.toFixed(1)})`}
              data-testid={isChoiceBlock ? 'choice-mark-o' : undefined}
            >
              <circle
                r={4.8}
                fill="none"
                stroke={haloColor}
                strokeWidth={strokeWidth + 2.2}
                opacity={0.92}
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={(1 - circleP).toFixed(4)}
              />
              <circle
                r={4.8}
                fill="none"
                stroke={stroke}
                strokeWidth={strokeWidth * 1.04}
                strokeLinecap="round"
                pathLength={1}
                strokeDasharray="1"
                strokeDashoffset={(1 - circleP).toFixed(4)}
              />
            </g>
          )}
        </g>
      );
    }

    case 'callout':
      // Crisp subtle solid pencil underline — zero awkward dashed fragments on the paper!
      return (
        <>
          {activeRects.map((r, i) => {
            const segP = segmentProgress(activeRects, i, progress, effectiveDirection);
            if (segP <= 0.005) return null;
            const partialRect: Rect =
              effectiveDirection === 'vertical'
                ? { ...r, height: Math.max(1, r.height * segP) }
                : { ...r, width: Math.max(1, r.width * segP) };
            const d = buildUnderlinePath(partialRect, effectiveDirection, 2.2);
            return (
              <React.Fragment key={i}>
                <path
                  d={d}
                  fill="none"
                  stroke={haloColor}
                  strokeWidth={strokeWidth * 0.85 + 1.6}
                  strokeLinecap="round"
                  opacity={0.78}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={strokeWidth * 0.85}
                  strokeLinecap="round"
                  opacity={0.86}
                />
              </React.Fragment>
            );
          })}
        </>
      );

    case 'arrow':
    case 'relation': {
      const targetToRects =
        toRects && toRects.length > 0 ? toRects : toRect ? [toRect] : [];
      const effectiveToDir = toDirection ?? effectiveDirection;

      if (targetToRects.length === 0) {
        return renderSegmentedAnchorFrame(
          activeRects,
          effectiveDirection,
          stroke,
          strokeWidth * 0.95,
          haloColor,
          false,
          2.2,
        );
      }

      const relType = classifyConnectorRelation(annotation);
      // Connect the closest actual text segments rather than the empty center of a multi-column union box!
      const pair = pickClosestRectPair(activeRects, targetToRects);
      const anchorFrom = pair?.from ?? unionRect;
      const anchorTo = pair?.to ?? targetToRects[0];
      const connector = buildPenetratingConnector(
        anchorFrom,
        anchorTo,
        curveBias,
        4.4,
        relType === 'equal' ? 0.035 : 0.05,
        {
          passageBounds,
          stageWidth,
          stageHeight,
          isCrossBoundary: isCrossBoundaryConnector,
          direction: effectiveDirection,
        },
      );

      const fromAlreadyMarked = isSpanAlreadyMarked(
        markedQuotesByBlock,
        annotation.target.blockId,
        annotation.target.quote,
      );
      const toAlreadyMarked = isSpanAlreadyMarked(
        markedQuotesByBlock,
        annotation.toTarget?.blockId,
        annotation.toTarget?.quote,
      );

      // 1. EQUAL RELATIONSHIP (＝ イコール・言い換え・同内容):
      //    Keep ONLY the long parallel double-line connector (═══════) — NO choppy dashed boxes!
      if (relType === 'equal') {
        const lineW = strokeWidth * 0.92;
        return (
          <g data-relation-type="equal">
            {!fromAlreadyMarked &&
              renderCleanEndpointEmphasis(
                activeRects,
                effectiveDirection,
                stroke,
                strokeWidth * 0.85,
                haloColor,
              )}
            {!toAlreadyMarked &&
              renderCleanEndpointEmphasis(
                targetToRects,
                effectiveToDir,
                stroke,
                strokeWidth * 0.85,
                haloColor,
              )}

            {/* Knock-out white paper halo so the long parallel double line cuts cleanly across text */}
            <path
              d={connector.path}
              fill="none"
              stroke={haloColor}
              strokeWidth={lineW * 2 + 6.8}
              strokeLinecap="round"
              opacity={0.9}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />

            {/* Long Parallel Double-Line Connector (═══════) */}
            <path
              d={connector.parallelPathA}
              fill="none"
              stroke={stroke}
              strokeWidth={lineW}
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
            <path
              d={connector.parallelPathB}
              fill="none"
              stroke={stroke}
              strokeWidth={lineW}
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
          </g>
        );
      }

      // 2. CONTRAST RELATIONSHIP (⇔ 対比・対句):
      //    Clean double-headed arrow (◀━━━━━━━▶) + clean solid/bracket endpoint emphasis (ZERO choppy dashed boxes!)
      if (relType === 'contrast') {
        const lineW = strokeWidth * 1.05;
        return (
          <g data-relation-type="contrast">
            {!fromAlreadyMarked &&
              renderCleanEndpointEmphasis(
                activeRects,
                effectiveDirection,
                stroke,
                strokeWidth * 0.88,
                haloColor,
              )}
            {!toAlreadyMarked &&
              renderCleanEndpointEmphasis(
                targetToRects,
                effectiveToDir,
                stroke,
                strokeWidth * 0.88,
                haloColor,
              )}

            {/* Knock-out white paper halo */}
            <path
              d={connector.path}
              fill="none"
              stroke={haloColor}
              strokeWidth={lineW + 4.0}
              strokeLinecap="round"
              opacity={0.9}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />

            {/* Long Double-Headed Arrow Connector (◀━━━━━━━▶) */}
            <path
              d={connector.path}
              fill="none"
              stroke={stroke}
              strokeWidth={lineW}
              strokeLinecap="round"
              markerStart={`url(#arrow-start-${markerKey})`}
              markerEnd={progress > 0.82 ? `url(#arrow-end-${markerKey})` : undefined}
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={dashOffset.toFixed(4)}
            />
          </g>
        );
      }

      // 3. DIRECTED ARROW RELATIONSHIP (→ 指示語・因果・根拠):
      //    Clean bold arrow shaft (━━━━━━▶); never slaps a redundant dashed box onto already-marked text!
      const lineW = strokeWidth * 1.05;
      return (
        <g data-relation-type="arrow">
          {!toAlreadyMarked &&
            renderCleanEndpointEmphasis(
              targetToRects,
              effectiveToDir,
              stroke,
              strokeWidth * 0.88,
              haloColor,
            )}

          {/* Knock-out white paper halo */}
          <path
            d={connector.path}
            fill="none"
            stroke={haloColor}
            strokeWidth={lineW + 3.8}
            strokeLinecap="round"
            opacity={0.88}
            pathLength={1}
            strokeDasharray="1"
            strokeDashoffset={dashOffset.toFixed(4)}
          />

          {/* Bold Single-Headed Arrow Shaft (━━━━━━▶) */}
          <path
            d={connector.path}
            fill="none"
            stroke={stroke}
            strokeWidth={lineW}
            strokeLinecap="round"
            markerEnd={progress > 0.82 ? `url(#arrow-end-${markerKey})` : undefined}
            pathLength={1}
            strokeDasharray="1"
            strokeDashoffset={dashOffset.toFixed(4)}
          />
        </g>
      );
    }
  }
}

type ConnectorRelationType = 'equal' | 'contrast' | 'arrow';

function classifyConnectorRelation(annotation: Annotation): ConnectorRelationType {
  const sym = (annotation.relationSymbol ?? '').trim();
  const label = (annotation.label ?? '').trim();
  if (
    sym.includes('＝') ||
    sym.includes('=') ||
    sym.includes('＋') ||
    label.includes('言い換え') ||
    label.includes('イコール') ||
    label.includes('同内容')
  ) {
    return 'equal';
  }
  if (
    sym.includes('⇔') ||
    sym.includes('↔') ||
    annotation.kind === 'relation' ||
    label.includes('対比') ||
    label.includes('対句')
  ) {
    return 'contrast';
  }
  return 'arrow';
}

function renderEyeGazeMarker(
  gaze: SampledGazeState,
  stageWidth: number,
  stageHeight: number,
  opts: {
    variant: 'primary' | 'fast';
    isExamBlack: boolean;
    testId: string;
    speedLabel?: string;
    miniTag?: string;
  },
): React.ReactNode {
  const isFast = opts.variant === 'fast';
  const strokeMain = opts.isExamBlack
    ? isFast
      ? '#525866'
      : '#14171C'
    : isFast
      ? '#D97706'
      : '#1D4ED8';
  const irisFill = opts.isExamBlack
    ? isFast
      ? '#64748B'
      : '#1E2229'
    : isFast
      ? '#F59E0B'
      : '#2563EB';
  const scleraFill = '#FFFFFF';
  const haloUrl = opts.isExamBlack
    ? 'url(#eye-halo-black)'
    : isFast
      ? 'url(#eye-halo-fast)'
      : 'url(#eye-halo-color)';

  const gx = Math.max(8, Math.min(stageWidth - 8, gaze.x));
  const gy = Math.max(8, Math.min(stageHeight - 8, gaze.y));

  // Place the eye smoothly alongside the character being read (continuous clamp prevents 44px edge snaps!)
  const yOffset = isFast ? 22 : -22;
  const badgeY = Math.max(18, Math.min(stageHeight - 18, gy + yOffset));
  const badgeX = Math.max(20, Math.min(stageWidth - 20, gx + (isFast ? 16 : 0)));
  const pupilDx = gaze.lookDx * 2.4;
  const pupilDy = gaze.lookDy * 2.0;

  const trailPoints = gaze.trail
    .map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`)
    .join(' ');

  return (
    <g
      role="img"
      className="no-print pointer-events-none"
      data-testid={opts.testId}
      data-eye-x={gx.toFixed(1)}
      data-eye-y={gy.toFixed(1)}
      data-is-marking={gaze.isMarking ? 'true' : 'false'}
      aria-label={`AIの視線位置${opts.speedLabel ? `（${opts.speedLabel}）` : ''}`}
    >
      {/* Silky-smooth continuous gaze ribbon trail */}
      {gaze.trail.length >= 2 && (
        <polyline
          points={trailPoints}
          fill="none"
          stroke={strokeMain}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={0.22}
        />
      )}

      {/* Soft focus halo centered on exact reading/marking character */}
      <circle cx={gx} cy={gy} r={18} fill={haloUrl} />
      <circle
        cx={gx}
        cy={gy}
        r={3.5}
        fill={strokeMain}
        stroke="#FFFFFF"
        strokeWidth={1.4}
      />

      {/* When actively drawing a mark after reading (isMarking), show a crisp pencil tip at (gx, gy)! */}
      {gaze.isMarking && (
        <g transform={`translate(${gx.toFixed(1)}, ${gy.toFixed(1)})`} filter="url(#symbol-shadow)">
          <path
            d="M 0 0 L 5.5 -12.5 L 11.5 -7.5 Z"
            fill="#14171C"
            stroke="#FFFFFF"
            strokeWidth={1.1}
            strokeLinejoin="round"
          />
        </g>
      )}

      {/* Crisp compact Eye Emblem */}
      <g
        transform={`translate(${badgeX.toFixed(1)}, ${badgeY.toFixed(1)})`}
        filter="url(#symbol-shadow)"
      >
        <circle
          r={12.5}
          fill={scleraFill}
          stroke={strokeMain}
          strokeWidth={isFast ? 1.6 : 1.9}
          strokeDasharray={isFast && opts.isExamBlack ? '3 2' : undefined}
        />
        <path
          d="M -8.2 0 Q 0 -6 8.2 0 Q 0 6 -8.2 0 Z"
          fill="#FAF8F3"
          stroke={strokeMain}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
        <circle cx={pupilDx} cy={pupilDy} r={3.3} fill={irisFill} />
        <circle cx={pupilDx} cy={pupilDy} r={1.6} fill="#0B0D10" />
        <circle cx={pupilDx - 1.0} cy={pupilDy - 1.0} r={0.85} fill="#FFFFFF" />

        {opts.miniTag && (
          <g transform="translate(12, -10)">
            <circle r={7} fill={strokeMain} />
            <text
              x={0}
              y={2.8}
              textAnchor="middle"
              fontSize={8}
              fontWeight={700}
              fill="#FFFFFF"
              style={{ fontFamily: '"Noto Sans JP", sans-serif' }}
            >
              {opts.miniTag}
            </text>
          </g>
        )}
      </g>
    </g>
  );
}
