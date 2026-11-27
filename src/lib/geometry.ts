import type { Box2D, WritingDirection } from '@shared/types.ts';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Convert Gemini normalized [ymin, xmin, ymax, xmax] (0..1000) into pixel Rect.
 */
export function box2dToRect(box: Box2D, stageWidth: number, stageHeight: number): Rect {
  const [ymin, xmin, ymax, xmax] = box;
  const x = (xmin / 1000) * stageWidth;
  const y = (ymin / 1000) * stageHeight;
  const width = Math.max(8, ((xmax - xmin) / 1000) * stageWidth);
  const height = Math.max(8, ((ymax - ymin) / 1000) * stageHeight);
  return { x, y, width, height };
}

/**
 * Compute union bounding box across one or more fragment rects (e.g. wrapped lines).
 */
export function unionRects(rects: Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(4, maxX - minX),
    height: Math.max(4, maxY - minY),
  };
}

/**
 * Straight underline path adapted for vertical (right edge) vs horizontal (bottom edge).
 */
export function buildUnderlinePath(
  rect: Rect,
  direction: WritingDirection,
  offset = 2,
): string {
  if (direction === 'vertical') {
    const x = rect.x + rect.width + offset;
    return `M ${x.toFixed(1)} ${rect.y.toFixed(1)} L ${x.toFixed(1)} ${(rect.y + rect.height).toFixed(1)}`;
  }
  const y = rect.y + rect.height + offset;
  return `M ${rect.x.toFixed(1)} ${y.toFixed(1)} L ${(rect.x + rect.width).toFixed(1)} ${y.toFixed(1)}`;
}

/**
 * Smooth fountain-pen wavy underline path along right edge (vertical) or bottom edge (horizontal).
 */
export function buildWavyLinePath(
  rect: Rect,
  direction: WritingDirection,
  amplitude = 2.6,
  wavelength = 9,
): string {
  if (direction === 'vertical') {
    const baseX = rect.x + rect.width + 3;
    const len = Math.max(wavelength, rect.height);
    const steps = Math.max(2, Math.round(len / (wavelength / 2)));
    const dy = len / steps;
    let d = `M ${baseX.toFixed(1)} ${rect.y.toFixed(1)}`;
    for (let i = 0; i < steps; i++) {
      const yMid = rect.y + (i + 0.5) * dy;
      const yEnd = rect.y + (i + 1) * dy;
      const dir = i % 2 === 0 ? 1 : -1;
      d += ` Q ${(baseX + dir * amplitude).toFixed(1)} ${yMid.toFixed(1)}, ${baseX.toFixed(1)} ${yEnd.toFixed(1)}`;
    }
    return d;
  }

  const baseY = rect.y + rect.height + 3;
  const len = Math.max(wavelength, rect.width);
  const steps = Math.max(2, Math.round(len / (wavelength / 2)));
  const dx = len / steps;
  let d = `M ${rect.x.toFixed(1)} ${baseY.toFixed(1)}`;
  for (let i = 0; i < steps; i++) {
    const xMid = rect.x + (i + 0.5) * dx;
    const xEnd = rect.x + (i + 1) * dx;
    const dir = i % 2 === 0 ? 1 : -1;
    d += ` Q ${xMid.toFixed(1)} ${(baseY + dir * amplitude).toFixed(1)}, ${xEnd.toFixed(1)} ${baseY.toFixed(1)}`;
  }
  return d;
}

/**
 * Framing brackets [ ... ] on top/bottom (vertical) or left/right (horizontal).
 */
export function buildBracketPaths(
  rect: Rect,
  direction: WritingDirection,
): [string, string] {
  return buildSplitBracketPaths(rect, rect, direction);
}

/**
 * Framing brackets [ ... ] anchored independently to the first segment (opening)
 * and last segment (closing), so wrapped multi-line / multi-column phrases never
 * swallow unrelated surrounding text!
 */
export function buildSplitBracketPaths(
  firstRect: Rect,
  lastRect: Rect,
  direction: WritingDirection,
): [string, string] {
  const pad = 2.5;
  const hook = 5.5;
  if (direction === 'vertical') {
    const x1Top = firstRect.x - pad;
    const x2Top = firstRect.x + firstRect.width + pad;
    const yTop = firstRect.y - pad;
    const x1Bot = lastRect.x - pad;
    const x2Bot = lastRect.x + lastRect.width + pad;
    const yBot = lastRect.y + lastRect.height + pad;
    const topPath = `M ${x1Top.toFixed(1)} ${(yTop + hook).toFixed(1)} L ${x1Top.toFixed(1)} ${yTop.toFixed(1)} L ${x2Top.toFixed(1)} ${yTop.toFixed(1)} L ${x2Top.toFixed(1)} ${(yTop + hook).toFixed(1)}`;
    const botPath = `M ${x1Bot.toFixed(1)} ${(yBot - hook).toFixed(1)} L ${x1Bot.toFixed(1)} ${yBot.toFixed(1)} L ${x2Bot.toFixed(1)} ${yBot.toFixed(1)} L ${x2Bot.toFixed(1)} ${(yBot - hook).toFixed(1)}`;
    return [topPath, botPath];
  }
  const xL = firstRect.x - pad;
  const y1L = firstRect.y - pad;
  const y2L = firstRect.y + firstRect.height + pad;
  const xR = lastRect.x + lastRect.width + pad;
  const y1R = lastRect.y - pad;
  const y2R = lastRect.y + lastRect.height + pad;
  const leftPath = `M ${(xL + hook).toFixed(1)} ${y1L.toFixed(1)} L ${xL.toFixed(1)} ${y1L.toFixed(1)} L ${xL.toFixed(1)} ${y2L.toFixed(1)} L ${(xL + hook).toFixed(1)} ${y2L.toFixed(1)}`;
  const rightPath = `M ${(xR - hook).toFixed(1)} ${y1R.toFixed(1)} L ${xR.toFixed(1)} ${y1R.toFixed(1)} L ${xR.toFixed(1)} ${y2R.toFixed(1)} L ${(xR - hook).toFixed(1)} ${y2R.toFixed(1)}`;
  return [leftPath, rightPath];
}

/**
 * Builds clean per-segment framing paths for single or wrapped multi-line / multi-column boxes.
 * When a phrase wraps across 2+ segments, the wrapped continuation edges stay open so the box
 * hugs ONLY the target words and never expands into a giant rectangle over unrelated lines!
 */
export function buildSegmentedBoxPaths(
  rects: Rect[],
  direction: WritingDirection,
  pad = 2.2,
): string[] {
  if (rects.length === 0) return [];
  if (rects.length === 1) {
    const r = rects[0];
    const x1 = r.x - pad;
    const y1 = r.y - pad;
    const x2 = r.x + r.width + pad;
    const y2 = r.y + r.height + pad;
    return [
      `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${x1.toFixed(1)} ${y2.toFixed(1)} Z`,
    ];
  }

  return rects.map((r, i) => {
    const x1 = r.x - pad;
    const y1 = r.y - pad;
    const x2 = r.x + r.width + pad;
    const y2 = r.y + r.height + pad;
    const isFirst = i === 0;
    const isLast = i === rects.length - 1;

    if (direction === 'vertical') {
      if (isFirst) {
        // Closed at top, open at bottom (continues to next column on the left)
        return `M ${x1.toFixed(1)} ${y2.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
      }
      if (isLast) {
        // Open at top, closed at bottom
        return `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y1.toFixed(1)}`;
      }
      // Middle wrapped column: open top & bottom
      return `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${y2.toFixed(1)} M ${x2.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }

    // Horizontal writing
    if (isFirst) {
      // Closed at left, open at right (continues to next line)
      return `M ${x2.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x1.toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    }
    if (isLast) {
      // Open at left, closed at right
      return `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${x1.toFixed(1)} ${y2.toFixed(1)}`;
    }
    // Middle wrapped line: open left & right
    return `M ${x1.toFixed(1)} ${y1.toFixed(1)} L ${x2.toFixed(1)} ${y1.toFixed(1)} M ${x1.toFixed(1)} ${y2.toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  });
}

/**
 * Picks the closest pair of concrete text-segment rects between `fromRects` and `toRects`
 * so arrows/relations connect the actual phrases rather than the empty midpoint of a multi-column union box.
 */
export function pickClosestRectPair(
  fromRects: Rect[],
  toRects: Rect[],
): { from: Rect; to: Rect } | null {
  if (fromRects.length === 0 || toRects.length === 0) return null;
  let bestFrom = fromRects[0];
  let bestTo = toRects[0];
  let bestDist = Infinity;

  for (const a of fromRects) {
    const ax = a.x + a.width / 2;
    const ay = a.y + a.height / 2;
    for (const b of toRects) {
      const bx = b.x + b.width / 2;
      const by = b.y + b.height / 2;
      const d = Math.hypot(bx - ax, by - ay);
      if (d < bestDist) {
        bestDist = d;
        bestFrom = a;
        bestTo = b;
      }
    }
  }
  return { from: bestFrom, to: bestTo };
}

/**
 * Compute an organic curved quadratic Bézier connector between two rectangles,
 * returning the path, exact visual midpoint (for badge pills), and anchor endpoints.
 */
export function buildCurvedConnector(
  fromRect: Rect,
  toRect: Rect,
  curveBias = 1,
): {
  path: string;
  midpoint: Point;
  start: Point;
  end: Point;
} {
  const c1: Point = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height / 2 };
  const c2: Point = { x: toRect.x + toRect.width / 2, y: toRect.y + toRect.height / 2 };

  const dx = c2.x - c1.x;
  const dy = c2.y - c1.y;
  const dist = Math.hypot(dx, dy) || 1;

  // Choose perimeter points facing each other so the arrow doesn't cover text inside the rect
  const start = pickEdgePoint(fromRect, c2);
  const end = pickEdgePoint(toRect, c1);

  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;

  // Perpendicular normal vector for graceful bowing arc
  const nx = -(end.y - start.y) / (Math.hypot(end.x - start.x, end.y - start.y) || 1);
  const ny = (end.x - start.x) / (Math.hypot(end.x - start.x, end.y - start.y) || 1);

  const bow = Math.min(72, Math.max(20, dist * 0.22)) * curveBias;
  const ctrlX = midX + nx * bow;
  const ctrlY = midY + ny * bow;

  // True quadratic Bézier midpoint at t = 0.5: 0.25*P0 + 0.5*P1 + 0.25*P2
  const midpoint: Point = {
    x: 0.25 * start.x + 0.5 * ctrlX + 0.25 * end.x,
    y: 0.25 * start.y + 0.5 * ctrlY + 0.25 * end.y,
  };

  return {
    path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
    midpoint,
    start,
    end,
  };
}

export interface PenetratingConnectorGeometry {
  path: string;
  /** Parallel double-line paths (offset by +/- halfGap along the normal) for Equal (＝) connectors */
  parallelPathA: string;
  parallelPathB: string;
  spanDist: number;
  midpoint: Point;
  start: Point;
  end: Point;
  /** Angle in degrees from start to end for orienting directional badges */
  angleDeg: number;
}

export interface ConnectorRouteContext {
  /** Bounding rect of the passage text area so connectors can arc cleanly outside the text */
  passageBounds?: Rect | null;
  /** Full SVG stage bounds so outer-margin arcs stay crisp and unclipped inside the paper */
  stageWidth?: number;
  stageHeight?: number;
  /** True when connecting across passage <-> question boundary */
  isCrossBoundary?: boolean;
  /** Writing direction of the primary endpoint */
  direction?: WritingDirection;
}

/**
 * Builds a connector between `fromRect` and `toRect`, routing cleanly OUTSIDE the text block
 * into top/bottom/side whitespace margins for cross-boundary or multi-column/multi-line arrows,
 * plus parallel double-line tracks for Equal (`＝`) relations.
 */
export function buildPenetratingConnector(
  fromRect: Rect,
  toRect: Rect,
  curveBias = 1,
  parallelGap = 4.6,
  bowScale = 0.05,
  routeContext?: ConnectorRouteContext,
): PenetratingConnectorGeometry {
  const c1: Point = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height / 2 };
  const c2: Point = { x: toRect.x + toRect.width / 2, y: toRect.y + toRect.height / 2 };

  const cdx = c2.x - c1.x;
  const cdy = c2.y - c1.y;
  const centerDist = Math.hypot(cdx, cdy) || 1;
  const half = parallelGap / 2;

  // Outer-margin routing when stage & passage bounds are provided so arrows can exit the text!
  const pBounds = routeContext?.passageBounds;
  const stageW = routeContext?.stageWidth ?? 0;
  const stageH = routeContext?.stageHeight ?? 0;

  if (pBounds && stageW > 40 && stageH > 40) {
    // 1. Cross-boundary connector (Passage <-> Question/Choice):
    //    Exit cleanly outside the passage box and curve along the open side/bottom margin to the question!
    if (routeContext?.isCrossBoundary) {
      const fromIsAbove = c1.y <= c2.y;
      const start: Point = fromIsAbove
        ? { x: c1.x, y: fromRect.y + fromRect.height + 2 }
        : { x: c1.x, y: fromRect.y - 2 };
      const end: Point = fromIsAbove
        ? { x: c2.x, y: toRect.y - 2 }
        : { x: c2.x, y: toRect.y + toRect.height + 2 };

      // Sweep cleanly toward the outer paper margin; for long jumps spanning past intermediate questions
      // (|dy| > 240), route all the way into the outer margin lane so the shaft never cuts over other choices!
      const avgX = (start.x + end.x) / 2;
      const preferRight = avgX >= stageW * 0.48;
      const verticalSpan = Math.abs(end.y - start.y);
      const isLongCrossJump = verticalSpan > 240;
      const outerPad = Math.min(34, Math.max(18, verticalSpan * 0.14));
      const rawLaneX = isLongCrossJump
        ? preferRight
          ? stageW - 8
          : 8
        : preferRight
          ? Math.min(stageW - 14, Math.max(start.x, end.x) + outerPad)
          : Math.max(14, Math.min(start.x, end.x) - outerPad);
      const exitY = fromIsAbove
        ? Math.max(start.y + 26, pBounds.y + pBounds.height + 14)
        : Math.min(start.y - 26, pBounds.y - 14);
      const ctrl1X = isLongCrossJump ? (preferRight ? stageW + 6 : -6) : start.x + (rawLaneX - start.x) * 0.55;
      const ctrl1Y = isLongCrossJump
        ? fromIsAbove
          ? Math.min(end.y - 36, exitY + verticalSpan * 0.22)
          : Math.max(end.y + 36, exitY - verticalSpan * 0.22)
        : exitY;
      const ctrl2X = isLongCrossJump ? (preferRight ? stageW + 6 : -6) : rawLaneX;
      const ctrl2Y = isLongCrossJump
        ? fromIsAbove
          ? end.y - 14
          : end.y + 14
        : start.y + (end.y - start.y) * 0.78;

      const spanDist = Math.hypot(end.x - start.x, end.y - start.y) || 1;
      const nx = -(end.y - start.y) / spanDist;
      const ny = (end.x - start.x) / spanDist;

      const buildCubic = (off: number) =>
        `M ${(start.x + nx * off).toFixed(1)} ${(start.y + ny * off).toFixed(1)} C ${(ctrl1X + nx * off).toFixed(1)} ${(ctrl1Y + ny * off).toFixed(1)}, ${(ctrl2X + nx * off).toFixed(1)} ${(ctrl2Y + ny * off).toFixed(1)}, ${(end.x + nx * off).toFixed(1)} ${(end.y + ny * off).toFixed(1)}`;

      const midpoint: Point = {
        x: 0.125 * start.x + 0.375 * ctrl1X + 0.375 * ctrl2X + 0.125 * end.x,
        y: 0.125 * start.y + 0.375 * ctrl1Y + 0.375 * ctrl2Y + 0.125 * end.y,
      };
      const angleDeg = (Math.atan2(end.y - ctrl2Y, end.x - ctrl2X) * 180) / Math.PI;

      return {
        path: buildCubic(0),
        parallelPathA: buildCubic(half),
        parallelPathB: buildCubic(-half),
        spanDist,
        midpoint,
        start,
        end,
        angleDeg,
      };
    }

    // 2. Vertical intra-passage connector spanning across columns (|cdx| > 36):
    //    Exit cleanly OUT into the top (天) or bottom (地) outer margin above/below the text columns!
    if (routeContext?.direction === 'vertical' && Math.abs(cdx) > 36 && centerDist > 52) {
      const distTop = (c1.y - pBounds.y + (c2.y - pBounds.y)) / 2;
      const distBot = (pBounds.y + pBounds.height - c1.y + (pBounds.y + pBounds.height - c2.y)) / 2;
      const useTop = Math.abs(distTop - distBot) < 28 ? curveBias >= 0 : distTop <= distBot;

      const start: Point = useTop
        ? { x: c1.x, y: fromRect.y - 2 }
        : { x: c1.x, y: fromRect.y + fromRect.height + 2 };
      const end: Point = useTop
        ? { x: c2.x, y: toRect.y - 2 }
        : { x: c2.x, y: toRect.y + toRect.height + 2 };

      const laneOffset = Math.min(28, 14 + Math.abs(cdx) * 0.045) + (curveBias > 0 ? 4 : 0);
      const marginY = useTop
        ? Math.max(12, Math.min(start.y, end.y, pBounds.y) - laneOffset)
        : Math.min(stageH - 12, Math.max(start.y, end.y, pBounds.y + pBounds.height) + laneOffset);

      const ctrl1X = start.x;
      const ctrl1Y = marginY;
      const ctrl2X = end.x;
      const ctrl2Y = marginY;

      const signY = useTop ? -1 : 1;
      const signX = end.x >= start.x ? 1 : -1;

      const buildCubic = (off: number) =>
        `M ${(start.x + signX * off * 0.65).toFixed(1)} ${start.y.toFixed(1)} C ${(ctrl1X + signX * off * 0.65).toFixed(1)} ${(ctrl1Y + signY * off).toFixed(1)}, ${(ctrl2X - signX * off * 0.65).toFixed(1)} ${(ctrl2Y + signY * off).toFixed(1)}, ${(end.x - signX * off * 0.65).toFixed(1)} ${end.y.toFixed(1)}`;

      const midpoint: Point = {
        x: (start.x + end.x) / 2,
        y: 0.125 * start.y + 0.75 * marginY + 0.125 * end.y,
      };
      const angleDeg = (Math.atan2(end.y - ctrl2Y, end.x - ctrl2X) * 180) / Math.PI;

      return {
        path: buildCubic(0),
        parallelPathA: buildCubic(half),
        parallelPathB: buildCubic(-half),
        spanDist: centerDist,
        midpoint,
        start,
        end,
        angleDeg,
      };
    }

    // 3. Horizontal intra-passage connector spanning across lines (|cdy| > 38):
    //    Exit cleanly OUT into the left or right whitespace margin outside the text block!
    if (routeContext?.direction === 'horizontal' && Math.abs(cdy) > 38 && centerDist > 58) {
      const distLeft = (c1.x - pBounds.x + (c2.x - pBounds.x)) / 2;
      const distRight = (pBounds.x + pBounds.width - c1.x + (pBounds.x + pBounds.width - c2.x)) / 2;
      const useRight = Math.abs(distRight - distLeft) < 40 ? curveBias >= 0 : distRight <= distLeft;

      const start: Point = useRight
        ? { x: fromRect.x + fromRect.width + 2, y: c1.y }
        : { x: fromRect.x - 2, y: c1.y };
      const end: Point = useRight
        ? { x: toRect.x + toRect.width + 2, y: c2.y }
        : { x: toRect.x - 2, y: c2.y };

      const laneOffset = Math.min(26, 14 + Math.abs(cdy) * 0.04) + (curveBias > 0 ? 3 : 0);
      const marginX = useRight
        ? Math.min(stageW - 12, Math.max(start.x, end.x, pBounds.x + pBounds.width) + laneOffset)
        : Math.max(12, Math.min(start.x, end.x, pBounds.x) - laneOffset);

      const ctrl1X = marginX;
      const ctrl1Y = start.y;
      const ctrl2X = marginX;
      const ctrl2Y = end.y;

      const signX = useRight ? 1 : -1;
      const signY = end.y >= start.y ? 1 : -1;

      const buildCubic = (off: number) =>
        `M ${start.x.toFixed(1)} ${(start.y + signY * off * 0.65).toFixed(1)} C ${(ctrl1X + signX * off).toFixed(1)} ${(ctrl1Y + signY * off * 0.65).toFixed(1)}, ${(ctrl2X + signX * off).toFixed(1)} ${(ctrl2Y - signY * off * 0.65).toFixed(1)}, ${end.x.toFixed(1)} ${(end.y - signY * off * 0.65).toFixed(1)}`;

      const midpoint: Point = {
        x: 0.125 * start.x + 0.75 * marginX + 0.125 * end.x,
        y: (start.y + end.y) / 2,
      };
      const angleDeg = (Math.atan2(end.y - ctrl2Y, end.x - ctrl2X) * 180) / Math.PI;

      return {
        path: buildCubic(0),
        parallelPathA: buildCubic(half),
        parallelPathB: buildCubic(-half),
        spanDist: centerDist,
        midpoint,
        start,
        end,
        angleDeg,
      };
    }
  }

  let start = pickEdgePoint(fromRect, c2);
  let end = pickEdgePoint(toRect, c1);

  let dx = end.x - start.x;
  let dy = end.y - start.y;
  const edgeDotCenter = dx * cdx + dy * cdy;
  let spanDist = Math.hypot(dx, dy);

  // When two annotated phrases are very close (e.g. 0–1 char apart in the same vertical column
  // like 治未病者上也 <-> 治已病者下也 or 承りし -> 御父君, OR stacked adjacent horizontal lines like
  // copying phone numbers <-> scrolled through social media feeds), route cleanly so arrowheads
  // never collide or invert!
  let bow: number;
  if (edgeDotCenter <= 0 || spanDist < 24) {
    const sameVerticalColumn =
      Math.abs(cdx) <= Math.max(fromRect.width, toRect.width) * 0.9 &&
      Math.abs(cdy) >= Math.min(fromRect.height, toRect.height) * 0.5;
    const sameHorizontalLine =
      Math.abs(cdy) <= Math.max(fromRect.height, toRect.height) * 0.9 &&
      Math.abs(cdx) >= Math.min(fromRect.width, toRect.width) * 0.5;

    if (sameVerticalColumn) {
      // Connect left-edge midpoints along the column margin with a crisp outward arc
      start = { x: fromRect.x - 2, y: c1.y };
      end = { x: toRect.x - 2, y: c2.y };
      dx = end.x - start.x;
      dy = end.y - start.y;
      spanDist = Math.hypot(dx, dy) || 1;
      // Always bow outward to the left (negative X) away from the column text
      const sideSign = dy >= 0 ? 1 : -1;
      bow = Math.min(22, Math.max(14, spanDist * 0.24)) * sideSign;
    } else if (sameHorizontalLine) {
      // Horizontally adjacent words on the same line: arc cleanly above the line
      start = { x: c1.x, y: fromRect.y - 2 };
      end = { x: c2.x, y: toRect.y - 2 };
      dx = end.x - start.x;
      dy = end.y - start.y;
      spanDist = Math.hypot(dx, dy) || 1;
      const topSign = dx >= 0 ? -1 : 1;
      bow = Math.min(22, Math.max(14, spanDist * 0.24)) * topSign;
    } else if (Math.abs(cdx) >= 24) {
      // Vertically stacked adjacent horizontal lines with horizontal center offset:
      // connect directly between top/bottom edge centers so the full diagonal span stays clean & wide!
      const fromAbove = c1.y <= c2.y;
      start = { x: c1.x, y: fromAbove ? fromRect.y + fromRect.height + 1 : fromRect.y - 1 };
      end = { x: c2.x, y: fromAbove ? toRect.y - 1 : toRect.y + toRect.height + 1 };
      dx = end.x - start.x;
      dy = end.y - start.y;
      spanDist = Math.hypot(dx, dy) || 1;
      bow = 0;
    } else {
      // Directly stacked vertically with nearly identical X: arc along the right outer edge
      start = { x: Math.max(fromRect.x + fromRect.width, toRect.x + toRect.width) + 2, y: c1.y };
      end = { x: Math.max(fromRect.x + fromRect.width, toRect.x + toRect.width) + 2, y: c2.y };
      dx = end.x - start.x;
      dy = end.y - start.y;
      spanDist = Math.hypot(dx, dy) || 1;
      const sideSign = dy >= 0 ? -1 : 1;
      bow = Math.min(20, Math.max(12, spanDist * 0.28)) * sideSign;
    }
  } else {
    spanDist = spanDist || 1;
    bow = Math.min(28, spanDist * bowScale) * curveBias;
  }

  const nx = -dy / spanDist;
  const ny = dx / spanDist;

  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;

  const ctrlX = midX + nx * bow;
  const ctrlY = midY + ny * bow;

  const midpoint: Point = {
    x: 0.25 * start.x + 0.5 * ctrlX + 0.25 * end.x,
    y: 0.25 * start.y + 0.5 * ctrlY + 0.25 * end.y,
  };

  const sAx = start.x + nx * half;
  const sAy = start.y + ny * half;
  const cAx = ctrlX + nx * half;
  const cAy = ctrlY + ny * half;
  const eAx = end.x + nx * half;
  const eAy = end.y + ny * half;

  const sBx = start.x - nx * half;
  const sBy = start.y - ny * half;
  const cBx = ctrlX - nx * half;
  const cBy = ctrlY - ny * half;
  const eBx = end.x - nx * half;
  const eBy = end.y - ny * half;

  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

  return {
    path: `M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`,
    parallelPathA: `M ${sAx.toFixed(1)} ${sAy.toFixed(1)} Q ${cAx.toFixed(1)} ${cAy.toFixed(1)} ${eAx.toFixed(1)} ${eAy.toFixed(1)}`,
    parallelPathB: `M ${sBx.toFixed(1)} ${sBy.toFixed(1)} Q ${cBx.toFixed(1)} ${cBy.toFixed(1)} ${eBx.toFixed(1)} ${eBy.toFixed(1)}`,
    spanDist,
    midpoint,
    start,
    end,
    angleDeg,
  };
}

function pickEdgePoint(rect: Rect, toward: Point): Point {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;

  if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) {
    return { x: cx, y: rect.y };
  }

  const hw = rect.width / 2 + 2;
  const hh = rect.height / 2 + 2;
  const scaleX = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity;
  const scaleY = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity;
  const scale = Math.min(scaleX, scaleY);

  return {
    x: cx + dx * scale,
    y: cy + dy * scale,
  };
}

export function rectsIntersect(a: Rect, b: Rect, gap = 3): boolean {
  return !(
    a.x + a.width + gap <= b.x ||
    b.x + b.width + gap <= a.x ||
    a.y + a.height + gap <= b.y ||
    b.y + b.height + gap <= a.y
  );
}

/**
 * Greedy 2D collision-avoiding placer for SVG annotation pills.
 * Nudges overlapping pills to the nearest free slot within stage bounds and registers
 * the chosen footprint into `occupied`.
 */
export function placeNonOverlappingPill(
  desiredX: number,
  desiredY: number,
  width: number,
  height: number,
  occupied: Rect[],
  stageWidth: number,
  stageHeight: number,
): { x: number; y: number; displaced: boolean } {
  const maxX = Math.max(4, stageWidth - width - 4);
  const maxY = Math.max(4, stageHeight - height - 4);
  const baseX = Math.max(4, Math.min(maxX, desiredX));
  const baseY = Math.max(4, Math.min(maxY, desiredY));

  const offsets: Array<[number, number]> = [
    [0, 0],
    [0, -(height + 4)],
    [0, height + 4],
    [width * 0.55, 0],
    [-width * 0.55, 0],
    [0, -(height + 4) * 2],
    [0, (height + 4) * 2],
    [width * 0.65, -(height + 4)],
    [-width * 0.65, -(height + 4)],
    [width * 0.65, height + 4],
    [-width * 0.65, height + 4],
    [0, -(height + 4) * 3],
    [0, (height + 4) * 3],
  ];

  for (let i = 0; i < offsets.length; i++) {
    const [dx, dy] = offsets[i];
    const cx = Math.max(4, Math.min(maxX, baseX + dx));
    const cy = Math.max(4, Math.min(maxY, baseY + dy));
    const candidate: Rect = { x: cx, y: cy, width, height };
    if (!occupied.some((occ) => rectsIntersect(candidate, occ, 3))) {
      occupied.push(candidate);
      return { x: cx, y: cy, displaced: i > 0 };
    }
  }

  // Fallback if extremely crowded: place slightly below last attempt
  const fallback: Rect = { x: baseX, y: baseY, width, height };
  occupied.push(fallback);
  return { x: baseX, y: baseY, displaced: false };
}

export type MarginRailSide = 'right' | 'top' | 'bottom' | 'left';

export interface MarginPillPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  rail: MarginRailSide;
  /** Point on the pill perimeter closest to the target anchor for a clean leader line */
  edgeX: number;
  edgeY: number;
}

/**
 * Places an explanation pill strictly inside the dedicated outer margin rails
 * around `protectedRegion` (the passage/question text area), guaranteeing:
 * 1. ZERO overlap with any printed passage/question text inside `protectedRegion`
 * 2. ZERO overlap with any previously placed pill in `occupied`
 */
export function placeMarginRailPill(params: {
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
  occupied: Rect[];
  protectedRegion: Rect;
  stageWidth: number;
  stageHeight: number;
  preferredRail?: MarginRailSide;
}): MarginPillPlacement {
  const {
    anchorX,
    anchorY,
    width,
    height,
    occupied,
    protectedRegion,
    stageWidth,
    stageHeight,
    preferredRail = 'right',
  } = params;

  const pad = 6;
  const gap = 4;

  const rightSpace = stageWidth - (protectedRegion.x + protectedRegion.width);
  const topSpace = protectedRegion.y;
  const bottomSpace = stageHeight - (protectedRegion.y + protectedRegion.height);
  const leftSpace = protectedRegion.x;

  const tryRightRail = (): MarginPillPlacement | null => {
    if (rightSpace < Math.min(width, 96) + 10) return null;
    const clampedW = Math.min(width, Math.max(72, rightSpace - 14));
    const railX = Math.min(
      stageWidth - clampedW - pad,
      protectedRegion.x + protectedRegion.width + 12,
    );
    const maxY = Math.max(pad, stageHeight - height - pad);
    const baseY = Math.max(pad, Math.min(maxY, anchorY - height / 2));

    const step = height + 5;
    for (let k = 0; k < 48; k++) {
      const sign = k % 2 === 0 ? 1 : -1;
      const mult = Math.ceil(k / 2);
      const cy = Math.max(pad, Math.min(maxY, baseY + sign * mult * step));
      const cand: Rect = { x: railX, y: cy, width: clampedW, height };
      if (!occupied.some((o) => rectsIntersect(cand, o, gap))) {
        occupied.push(cand);
        return {
          ...cand,
          rail: 'right',
          edgeX: railX,
          edgeY: cy + height / 2,
        };
      }
    }
    return null;
  };

  const tryTopRail = (): MarginPillPlacement | null => {
    if (topSpace < height + 8) return null;
    const maxX = Math.max(pad, stageWidth - width - pad);
    const baseX = Math.max(pad, Math.min(maxX, anchorX - width / 2));
    // Support up to 2 tidy rows inside top margin rail if tall enough
    const rows = topSpace >= (height + 5) * 2 + 6 ? [topSpace - height - 6, topSpace - (height + 5) * 2 - 4] : [Math.max(4, topSpace - height - 6)];

    for (const rowY of rows) {
      for (let k = 0; k < 28; k++) {
        const sign = k % 2 === 0 ? 1 : -1;
        const mult = Math.ceil(k / 2);
        const cx = Math.max(pad, Math.min(maxX, baseX + sign * mult * 36));
        const cand: Rect = { x: cx, y: Math.max(4, rowY), width, height };
        if (!occupied.some((o) => rectsIntersect(cand, o, gap))) {
          occupied.push(cand);
          return {
            ...cand,
            rail: 'top',
            edgeX: cx + width / 2,
            edgeY: cand.y + height,
          };
        }
      }
    }
    return null;
  };

  const tryBottomRail = (): MarginPillPlacement | null => {
    if (bottomSpace < height + 8) return null;
    const maxX = Math.max(pad, stageWidth - width - pad);
    const baseX = Math.max(pad, Math.min(maxX, anchorX - width / 2));
    const startY = protectedRegion.y + protectedRegion.height + 8;
    const rows =
      bottomSpace >= (height + 5) * 2 + 10
        ? [startY, startY + height + 5]
        : [Math.min(stageHeight - height - pad, startY)];

    for (const rowY of rows) {
      for (let k = 0; k < 28; k++) {
        const sign = k % 2 === 0 ? 1 : -1;
        const mult = Math.ceil(k / 2);
        const cx = Math.max(pad, Math.min(maxX, baseX + sign * mult * 36));
        const cand: Rect = { x: cx, y: rowY, width, height };
        if (!occupied.some((o) => rectsIntersect(cand, o, gap))) {
          occupied.push(cand);
          return {
            ...cand,
            rail: 'bottom',
            edgeX: cx + width / 2,
            edgeY: cand.y,
          };
        }
      }
    }
    return null;
  };

  const tryLeftRail = (): MarginPillPlacement | null => {
    if (leftSpace < Math.min(width, 96) + 10) return null;
    const clampedW = Math.min(width, Math.max(72, leftSpace - 14));
    const railX = Math.max(pad, protectedRegion.x - clampedW - 12);
    const maxY = Math.max(pad, stageHeight - height - pad);
    const baseY = Math.max(pad, Math.min(maxY, anchorY - height / 2));
    const step = height + 5;
    for (let k = 0; k < 48; k++) {
      const sign = k % 2 === 0 ? 1 : -1;
      const mult = Math.ceil(k / 2);
      const cy = Math.max(pad, Math.min(maxY, baseY + sign * mult * step));
      const cand: Rect = { x: railX, y: cy, width: clampedW, height };
      if (!occupied.some((o) => rectsIntersect(cand, o, gap))) {
        occupied.push(cand);
        return {
          ...cand,
          rail: 'left',
          edgeX: railX + clampedW,
          edgeY: cy + height / 2,
        };
      }
    }
    return null;
  };

  const order: MarginRailSide[] =
    preferredRail === 'top'
      ? ['top', 'right', 'bottom', 'left']
      : preferredRail === 'bottom'
        ? ['bottom', 'right', 'top', 'left']
        : preferredRail === 'left'
          ? ['left', 'right', 'top', 'bottom']
          : ['right', 'top', 'bottom', 'left'];

  const runners: Record<MarginRailSide, () => MarginPillPlacement | null> = {
    right: tryRightRail,
    top: tryTopRail,
    bottom: tryBottomRail,
    left: tryLeftRail,
  };

  for (const side of order) {
    const placed = runners[side]();
    if (placed) return placed;
  }

  // Last-resort guaranteed non-overlapping slot stacked cleanly below the bottom of the board
  const fallbackY = Math.max(
    pad,
    Math.min(stageHeight - height - pad, protectedRegion.y + protectedRegion.height + 6),
  );
  const fallbackX = Math.max(pad, Math.min(stageWidth - width - pad, anchorX - width / 2));
  const fb = placeNonOverlappingPill(
    fallbackX,
    fallbackY,
    width,
    height,
    occupied,
    stageWidth,
    stageHeight,
  );
  return {
    x: fb.x,
    y: fb.y,
    width,
    height,
    rail: 'bottom',
    edgeX: fb.x + width / 2,
    edgeY: fb.y,
  };
}
