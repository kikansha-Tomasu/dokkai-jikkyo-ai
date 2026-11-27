import {
  box2dToRect,
  buildBracketPaths,
  buildCurvedConnector,
  buildPenetratingConnector,
  buildSegmentedBoxPaths,
  buildSplitBracketPaths,
  buildUnderlinePath,
  buildWavyLinePath,
  pickClosestRectPair,
  placeMarginRailPill,
  placeNonOverlappingPill,
  rectsIntersect,
  unionRects,
} from '@/lib/geometry.ts';
import { describe, expect, it } from 'vitest';

describe('geometry', () => {
  it('converts Gemini 0..1000 box_2d into scaled pixel rect', () => {
    const rect = box2dToRect([100, 200, 300, 500], 1000, 2000);
    expect(rect).toEqual({ x: 200, y: 200, width: 300, height: 400 });
  });

  it('computes union bounding box across wrapped line fragments', () => {
    const u = unionRects([
      { x: 100, y: 20, width: 200, height: 18 },
      { x: 40, y: 46, width: 120, height: 18 },
    ]);
    expect(u).toEqual({ x: 40, y: 20, width: 260, height: 44 });
    expect(unionRects([])).toBeNull();
  });

  it('adapts underlines, wavy lines, and brackets to vertical vs horizontal orientation', () => {
    const rect = { x: 50, y: 100, width: 20, height: 120 };
    const vLine = buildUnderlinePath(rect, 'vertical', 2);
    expect(vLine).toContain('M 72.0 100.0 L 72.0 220.0');

    const hLine = buildUnderlinePath(rect, 'horizontal', 2);
    expect(hLine).toContain('M 50.0 222.0 L 70.0 222.0');

    expect(buildWavyLinePath(rect, 'vertical')).toMatch(/^M 73\.0 100\.0 Q /);
    expect(buildWavyLinePath({ x: 10, y: 20, width: 100, height: 18 }, 'horizontal')).toMatch(
      /^M 10\.0 41\.0 Q /,
    );

    const [b1, b2] = buildBracketPaths(rect, 'vertical');
    expect(b1.startsWith('M ')).toBe(true);
    expect(b2.startsWith('M ')).toBe(true);
  });

  it('builds a curved quadratic connector with valid midpoint between two anchors', () => {
    const conn = buildCurvedConnector(
      { x: 100, y: 100, width: 60, height: 24 },
      { x: 400, y: 220, width: 80, height: 24 },
    );
    expect(conn.path).toMatch(/^M .+ Q .+ .+$/);
    expect(conn.midpoint.x).toBeGreaterThan(100);
    expect(conn.midpoint.x).toBeLessThan(480);
  });

  it('builds a direct penetrating connector with parallel double-line tracks for Equal (＝), Contrast (⇔), and Arrow (→)', () => {
    const pen = buildPenetratingConnector(
      { x: 100, y: 100, width: 40, height: 24 },
      { x: 300, y: 100, width: 40, height: 24 },
      1,
      5.0,
      0.035,
    );
    expect(pen.path).toMatch(/^M .+ Q .+ .+$/);
    expect(pen.parallelPathA).not.toBe(pen.parallelPathB);
    expect(pen.midpoint.x).toBeCloseTo(220, 0);
    expect(pen.angleDeg).toBeCloseTo(0, 1);
  });

  it('nudges colliding floating pills so annotation badges never stack on top of each other', () => {
    const occupied: Array<{ x: number; y: number; width: number; height: number }> = [];
    const p1 = placeNonOverlappingPill(120, 120, 90, 20, occupied, 800, 600);
    const p2 = placeNonOverlappingPill(120, 120, 90, 20, occupied, 800, 600);
    const p3 = placeNonOverlappingPill(120, 120, 90, 20, occupied, 800, 600);

    expect(p1.displaced).toBe(false);
    expect(p2.displaced).toBe(true);
    expect(p3.displaced).toBe(true);
    expect(rectsIntersect(occupied[0], occupied[1], 1)).toBe(false);
    expect(rectsIntersect(occupied[1], occupied[2], 1)).toBe(false);
    expect(rectsIntersect(occupied[0], occupied[2], 1)).toBe(false);
  });

  it('places dense explanation pills strictly outside protected text regions with zero overlaps', () => {
    const stageWidth = 920;
    const stageHeight = 960;
    const protectedTextRegion = { x: 12, y: 44, width: 700, height: 860 };
    const occupied: Array<{ x: number; y: number; width: number; height: number }> = [];

    for (let i = 0; i < 16; i++) {
      const placed = placeMarginRailPill({
        anchorX: 120 + (i % 5) * 110,
        anchorY: 70 + i * 48,
        width: 140,
        height: 21,
        occupied,
        protectedRegion: protectedTextRegion,
        stageWidth,
        stageHeight,
        preferredRail: i < 4 ? 'top' : 'right',
      });
      // Every pill MUST stay completely outside the passage/question text region
      expect(rectsIntersect(placed, protectedTextRegion, 0)).toBe(false);
    }

    // Zero pill-to-pill collisions
    for (let i = 0; i < occupied.length; i++) {
      for (let j = i + 1; j < occupied.length; j++) {
        expect(rectsIntersect(occupied[i], occupied[j], 1)).toBe(false);
      }
    }
  });

  it('builds split brackets and per-segment open boxes for multi-line / multi-column wrapped targets', () => {
    const line1 = { x: 520, y: 100, width: 180, height: 20 };
    const line2 = { x: 40, y: 132, width: 90, height: 20 };
    const [openB, closeB] = buildSplitBracketPaths(line1, line2, 'horizontal');
    // Opening bracket hugs line1 left edge (~517.5), NOT line2 left edge (~37.5)
    expect(openB).toContain('517.5');
    // Closing bracket hugs line2 right edge (~132.5), NOT line1 right edge (~702.5)
    expect(closeB).toContain('132.5');

    const hBoxPaths = buildSegmentedBoxPaths([line1, line2], 'horizontal', 2);
    expect(hBoxPaths).toHaveLength(2);
    // Multi-segment box paths stay open on continuation edges (no Z close)
    expect(hBoxPaths[0].endsWith('Z')).toBe(false);
    expect(hBoxPaths[1].endsWith('Z')).toBe(false);
    expect(hBoxPaths[0]).toContain('518.0');
    expect(hBoxPaths[1]).toContain('132.0');

    const col1 = { x: 400, y: 380, width: 20, height: 120 };
    const col2 = { x: 358, y: 100, width: 20, height: 90 };
    const vBoxPaths = buildSegmentedBoxPaths([col1, col2], 'vertical', 2);
    expect(vBoxPaths).toHaveLength(2);
    expect(vBoxPaths[0]).toContain('378.0');
    expect(vBoxPaths[1]).toContain('192.0');

    // Closest pair between two wrapped phrases picks the adjacent segments rather than distant ends
    const targetSegs = [
      { x: 316, y: 390, width: 20, height: 80 },
      { x: 274, y: 100, width: 20, height: 100 },
    ];
    const pair = pickClosestRectPair([col1, col2], targetSegs);
    expect(pair?.from).toEqual(col2);
    expect(pair?.to).toEqual(targetSegs[1]);

    // Directly adjacent vertical phrases (0-char gap, e.g. 承りし -> 御父君) route along the outer margin
    // and never invert direction backward!
    const adjFrom = { x: 200, y: 100, width: 20, height: 60 };
    const adjTo = { x: 200, y: 160, width: 20, height: 60 };
    const adjConn = buildPenetratingConnector(adjFrom, adjTo);
    expect(adjConn.end.y).toBeGreaterThan(adjConn.start.y);
    expect(adjConn.midpoint.x).toBeLessThan(adjFrom.x);
  });

  it('routes vertical multi-column, horizontal multi-line, and cross-boundary arrows cleanly OUTSIDE text bounds', () => {
    const passageBounds = { x: 60, y: 120, width: 640, height: 380 };

    // 1. Vertical intra-passage connector across columns routes OUTSIDE top or bottom margin of passageBounds
    const vFrom = { x: 560, y: 150, width: 20, height: 90 };
    const vTo = { x: 340, y: 165, width: 20, height: 80 };
    const vConn = buildPenetratingConnector(vFrom, vTo, 1, 4.4, 0.05, {
      passageBounds,
      stageWidth: 820,
      stageHeight: 960,
      direction: 'vertical',
    });
    expect(vConn.path).toContain(' C ');
    expect(vConn.midpoint.y).toBeLessThan(passageBounds.y);

    // 2. Horizontal intra-passage connector across distant lines routes OUTSIDE left or right margin
    const hFrom = { x: 440, y: 180, width: 180, height: 20 };
    const hTo = { x: 460, y: 340, width: 190, height: 20 };
    const hConn = buildPenetratingConnector(hFrom, hTo, 1, 4.4, 0.05, {
      passageBounds,
      stageWidth: 820,
      stageHeight: 960,
      direction: 'horizontal',
    });
    expect(hConn.path).toContain(' C ');
    expect(hConn.midpoint.x).toBeGreaterThan(passageBounds.x + passageBounds.width);

    // 3. Cross-boundary passage -> question arrow exits cleanly below passageBounds to reach the question!
    const qRect = { x: 140, y: 610, width: 220, height: 22 };
    const crossConn = buildPenetratingConnector(vFrom, qRect, 1, 4.4, 0.05, {
      passageBounds,
      stageWidth: 820,
      stageHeight: 960,
      isCrossBoundary: true,
      direction: 'vertical',
    });
    expect(crossConn.path).toContain(' C ');
    expect(crossConn.end.y).toBeCloseTo(qRect.y - 2, 1);
    expect(crossConn.midpoint.y).toBeGreaterThan(vFrom.y + vFrom.height);
  });
});
