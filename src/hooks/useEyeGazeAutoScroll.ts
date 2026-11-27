import { scrollViewportToClientPoint } from '@/lib/autoScroll.ts';
import type { SampledGazeState } from '@/lib/eyeGaze.ts';
import type { WritingDirection } from '@shared/types.ts';
import { useEffect, useRef, type RefObject } from 'react';

interface UseEyeGazeAutoScrollArgs {
  /** Only auto-scroll when eye-gaze is visible and playback is actively running */
  enabled: boolean;
  /** The element whose top-left (or padding-box) matches the eyeGaze (x, y) coordinate origin */
  stageOriginRef: RefObject<HTMLElement | null>;
  /** Whether eyeGaze coordinates are relative to the element's padding-box (adds clientLeft/clientTop) */
  usePaddingBoxOrigin?: boolean;
  /** Optional inner scrollable container (e.g. vertical-rl passage scroller or zoomed image box) */
  innerScrollRef?: RefObject<HTMLElement | null>;
  /** Reading direction inside the inner scrollable container */
  writingDirection?: WritingDirection;
  /** Current live eye-gaze sample (updated at 60fps during playback) */
  eyeGaze: SampledGazeState | null;
  /** Step key that produced `eyeGaze` (guards against 1-frame stale step coordinates) */
  eyeGazeStepKey?: string;
  /** Current active step key — resets scroll cooldown immediately on step transition */
  stepKey: string;
}

const SCROLL_COOLDOWN_MS = 520;

/**
 * Automatically scrolls both the browser window and any inner scrollable exam container
 * whenever the AI eye-gaze marker moves outside the user's currently visible screen area.
 *
 * - Completely silent when the eye is already inside the viewport (zero micro-jitter).
 * - Clears the sticky site header automatically.
 * - Ignores stale 1-frame eye samples during step transitions so step jumps scroll on frame 1.
 * - Uses a cooldown window so smooth scroll animations finish cleanly without fighting.
 */
export function useEyeGazeAutoScroll({
  enabled,
  stageOriginRef,
  usePaddingBoxOrigin = false,
  innerScrollRef,
  writingDirection = 'horizontal',
  eyeGaze,
  eyeGazeStepKey,
  stepKey,
}: UseEyeGazeAutoScrollArgs): void {
  const lastWindowScrollAtRef = useRef<number>(0);
  const lastInnerScrollAtRef = useRef<number>(0);
  const lastStepKeyRef = useRef<string>(stepKey);

  // When a new step starts (e.g. jumping from bottom Question back to top Paragraph),
  // clear cooldown immediately so the viewport follows on the very first fresh frame!
  if (lastStepKeyRef.current !== stepKey) {
    lastStepKeyRef.current = stepKey;
    lastWindowScrollAtRef.current = 0;
    lastInnerScrollAtRef.current = 0;
  }

  useEffect(() => {
    if (!enabled || !eyeGaze || typeof window === 'undefined') return;
    // Skip any 1-frame stale eye coordinate from the previous step during transition
    if (eyeGazeStepKey !== undefined && eyeGazeStepKey !== stepKey) return;

    const originEl = stageOriginRef.current;
    if (!originEl) return;

    const originRect = originEl.getBoundingClientRect();
    if (originRect.width <= 0 || originRect.height <= 0) return;

    const offsetX = usePaddingBoxOrigin ? originEl.clientLeft : 0;
    const offsetY = usePaddingBoxOrigin ? originEl.clientTop : 0;
    const eyeClientX = originRect.left + offsetX + eyeGaze.x;
    const eyeClientY = originRect.top + offsetY + eyeGaze.y;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const allowInner = now - lastInnerScrollAtRef.current >= SCROLL_COOLDOWN_MS;
    const allowWindow = now - lastWindowScrollAtRef.current >= SCROLL_COOLDOWN_MS;
    if (!allowInner && !allowWindow) return;

    const { scrolledInner, scrolledWindow } = scrollViewportToClientPoint({
      eyeClientX,
      eyeClientY,
      innerEl: innerScrollRef?.current ?? null,
      writingDirection,
      lookDx: eyeGaze.lookDx,
      lookDy: eyeGaze.lookDy,
      allowInner,
      allowWindow,
    });

    if (scrolledInner) lastInnerScrollAtRef.current = now;
    if (scrolledWindow) lastWindowScrollAtRef.current = now;
  }, [
    enabled,
    eyeGaze,
    eyeGazeStepKey,
    stepKey,
    stageOriginRef,
    usePaddingBoxOrigin,
    innerScrollRef,
    writingDirection,
  ]);
}
