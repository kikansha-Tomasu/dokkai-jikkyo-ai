import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeContainerEyeScrollDelta,
  computeWindowEyeScrollDelta,
  preferredScrollBehavior,
} from '../src/lib/autoScroll.ts';

const testGlobal = globalThis as { window?: { matchMedia?: (q: string) => { matches: boolean } } };
const originalWindow = testGlobal.window;
afterEach(() => {
  testGlobal.window = originalWindow;
  vi.unstubAllGlobals();
});

describe('Eye-gaze automatic viewport scrolling (autoScroll)', () => {
  it('returns 0 when the eye is already comfortably inside the visible viewport', () => {
    const delta = computeWindowEyeScrollDelta({
      eyeClientY: 360,
      viewportHeight: 800,
      currentScrollY: 200,
      maxScrollY: 1200,
      stickyHeaderHeight: 68,
    });
    expect(delta).toBe(0);
  });

  it('scrolls down smoothly when the eye moves below the visible viewport', () => {
    const delta = computeWindowEyeScrollDelta({
      eyeClientY: 950,
      viewportHeight: 800,
      currentScrollY: 0,
      maxScrollY: 1200,
      stickyHeaderHeight: 68,
    });
    // Should scroll down enough to place the eye in the upper third (~290px) of the viewport
    expect(delta).toBeGreaterThan(550);
    expect(delta).toBeLessThanOrEqual(1200);
    const newClientY = 950 - delta;
    expect(newClientY).toBeGreaterThan(100);
    expect(newClientY).toBeLessThan(400);
  });

  it('scrolls up when the eye moves above or behind the sticky top header', () => {
    const delta = computeWindowEyeScrollDelta({
      eyeClientY: 35, // behind sticky 68px header
      viewportHeight: 800,
      currentScrollY: 600,
      maxScrollY: 1200,
      stickyHeaderHeight: 68,
    });
    expect(delta).toBeLessThan(-150);
    const newClientY = 35 - delta;
    expect(newClientY).toBeGreaterThan(104);
  });

  it('clamps scroll delta to [0, maxScrollY] document bounds', () => {
    const topDelta = computeWindowEyeScrollDelta({
      eyeClientY: 20,
      viewportHeight: 800,
      currentScrollY: 0,
      maxScrollY: 1200,
      stickyHeaderHeight: 68,
    });
    expect(topDelta).toBe(0);

    const bottomDelta = computeWindowEyeScrollDelta({
      eyeClientY: 980,
      viewportHeight: 800,
      currentScrollY: 1150,
      maxScrollY: 1200,
      stickyHeaderHeight: 68,
    });
    expect(bottomDelta).toBe(50);
  });

  it('computes horizontal scroll delta for vertical-rl passage overflow and stays 0 when inside', () => {
    const containerRect = { left: 40, top: 140, right: 740, bottom: 640 };

    // Inside container -> 0
    expect(
      computeContainerEyeScrollDelta({
        eyeClientX: 400,
        eyeClientY: 300,
        containerRect,
        canScrollX: true,
        canScrollY: false,
        writingDirection: 'vertical',
      }),
    ).toEqual({ dx: 0, dy: 0 });

    // Eye moved off the left edge in vertical-rl -> scrolls left (negative dx) leaving headroom to the left
    const offLeft = computeContainerEyeScrollDelta({
      eyeClientX: 20,
      eyeClientY: 300,
      containerRect,
      canScrollX: true,
      canScrollY: false,
      writingDirection: 'vertical',
    });
    expect(offLeft.dx).toBeLessThan(-300);
    expect(offLeft.dy).toBe(0);

    // Eye outside container vertical band (e.g. down in Questions section) -> ignores inner horizontal box
    const inQuestions = computeContainerEyeScrollDelta({
      eyeClientX: 20,
      eyeClientY: 820,
      containerRect,
      canScrollX: true,
      canScrollY: false,
      writingDirection: 'vertical',
    });
    expect(inQuestions).toEqual({ dx: 0, dy: 0 });
  });

  it('adapts horizontal anchor direction from active lookDx (e.g. horizontal questions on zoomed vertical sheet)', () => {
    const containerRect = { left: 40, top: 100, right: 740, bottom: 900 };

    // Eye reading left-to-right (lookDx > 0) off the right edge -> anchor near left (0.32) for right headroom
    const ltrScroll = computeContainerEyeScrollDelta({
      eyeClientX: 820,
      eyeClientY: 700,
      containerRect,
      canScrollX: true,
      canScrollY: false,
      writingDirection: 'vertical',
      lookDx: 1,
    });
    // Expected targetX = 40 + 700 * 0.32 = 264 -> dx = 820 - 264 = 556
    expect(ltrScroll.dx).toBe(556);

    // Eye moving right-to-left (lookDx < 0) off the left edge -> anchor near right (0.68) for left headroom
    const rtlScroll = computeContainerEyeScrollDelta({
      eyeClientX: 10,
      eyeClientY: 300,
      containerRect,
      canScrollX: true,
      canScrollY: false,
      writingDirection: 'horizontal',
      lookDx: -1,
    });
    // Expected targetX = 40 + 700 * 0.68 = 516 -> dx = 10 - 516 = -506
    expect(rtlScroll.dx).toBe(-506);
  });

  it('scrolls inner container vertically when canScrollY is true and eye exits bottom', () => {
    const containerRect = { left: 40, top: 100, right: 740, bottom: 500 };
    const offBottom = computeContainerEyeScrollDelta({
      eyeClientX: 350,
      eyeClientY: 560,
      containerRect,
      canScrollX: false,
      canScrollY: true,
    });
    // Expected targetY = 100 + 400 * 0.32 = 228 -> dy = 560 - 228 = 332
    expect(offBottom.dx).toBe(0);
    expect(offBottom.dy).toBe(332);
  });
});

describe('reduced-motion scroll preference', () => {
  it('returns auto when the user prefers reduced motion', () => {
    testGlobal.window = { matchMedia: (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }) };
    expect(preferredScrollBehavior()).toBe('auto');
  });

  it('returns smooth otherwise', () => {
    testGlobal.window = { matchMedia: () => ({ matches: false }) };
    expect(preferredScrollBehavior()).toBe('smooth');
  });

  it('returns auto when window is unavailable', () => {
    testGlobal.window = undefined;
    expect(preferredScrollBehavior()).toBe('auto');
  });
});
