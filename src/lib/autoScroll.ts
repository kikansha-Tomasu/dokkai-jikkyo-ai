import type { WritingDirection } from '@shared/types.ts';

export interface WindowScrollCheckInput {
  /** Eye vertical coordinate in viewport (client) pixels */
  eyeClientY: number;
  /** Viewport height (window.innerHeight) */
  viewportHeight: number;
  /** Current document vertical scroll offset (window.scrollY) */
  currentScrollY: number;
  /** Maximum scrollable vertical offset (documentHeight - viewportHeight) */
  maxScrollY: number;
  /** Sticky top chrome height (e.g. site header) in pixels */
  stickyHeaderHeight?: number;
  /** Optional eye movement direction Y (>0 downward, <0 upward) */
  lookDy?: number;
}

export interface ContainerScrollCheckInput {
  /** Eye coordinates in viewport (client) pixels */
  eyeClientX: number;
  eyeClientY: number;
  /** Scrollable container's viewport bounding rect */
  containerRect: { left: number; top: number; right: number; bottom: number };
  /** Whether the container actually overflows horizontally / vertically */
  canScrollX: boolean;
  canScrollY: boolean;
  /** Reading direction inside the container (affects look-ahead placement) */
  writingDirection?: WritingDirection;
  /** Optional eye movement direction X (>0 left-to-right, <0 right-to-left) */
  lookDx?: number;
}

/**
 * Pure calculation for automatic window vertical scrolling when the AI eye-gaze
 * moves outside the user's visible viewport safe zone.
 *
 * - Returns `0` when the eye is already comfortably inside the viewport (zero jitter).
 * - When the eye moves above the sticky header or below the bottom margin, returns
 *   a smooth scroll delta that places the eye around the upper third (~30%) of the
 *   usable viewport so upcoming reading lines remain clearly visible below it.
 */
export function computeWindowEyeScrollDelta(input: WindowScrollCheckInput): number {
  const {
    eyeClientY,
    viewportHeight,
    currentScrollY,
    maxScrollY,
    stickyHeaderHeight = 68,
  } = input;

  if (!Number.isFinite(eyeClientY) || viewportHeight <= 0 || maxScrollY <= 0) {
    return 0;
  }

  // Safe inner bounds clear the sticky top header and bottom chrome with comfortable padding
  const topPadding = Math.min(Math.max(stickyHeaderHeight + 36, 76), viewportHeight * 0.28);
  const bottomPadding = Math.min(72, viewportHeight * 0.22);
  const safeTop = topPadding;
  const safeBottom = Math.max(safeTop + 40, viewportHeight - bottomPadding);

  // Already comfortably inside the user's visible screen -> do NOT scroll
  if (eyeClientY >= safeTop && eyeClientY <= safeBottom) {
    return 0;
  }

  // Place the eye near the upper-third of the usable viewport so downward reading has generous headroom
  const usableHeight = Math.max(80, safeBottom - safeTop);
  const targetClientY = safeTop + usableHeight * 0.30;
  const rawDelta = eyeClientY - targetClientY;

  // Clamp against document scroll bounds
  const desiredScrollY = Math.max(0, Math.min(maxScrollY, currentScrollY + rawDelta));
  const clampedDelta = desiredScrollY - currentScrollY;

  return Math.abs(clampedDelta) < 8 ? 0 : Math.round(clampedDelta);
}

/**
 * Pure calculation for an inner scrollable container (e.g. vertical-rl Japanese passage
 * scroller or zoomed exam sheet container) when the AI eye moves outside its visible box.
 *
 * Returns `{ dx, dy }` to pass directly to `element.scrollBy({ left: dx, top: dy })`,
 * which works identically in both LTR and `writing-mode: vertical-rl` containers!
 */
export function computeContainerEyeScrollDelta(
  input: ContainerScrollCheckInput,
): { dx: number; dy: number } {
  const {
    eyeClientX,
    eyeClientY,
    containerRect,
    canScrollX,
    canScrollY,
    writingDirection = 'horizontal',
    lookDx = 0,
  } = input;

  const width = containerRect.right - containerRect.left;
  const height = containerRect.bottom - containerRect.top;
  if (width <= 0 || height <= 0) {
    return { dx: 0, dy: 0 };
  }

  let dx = 0;
  let dy = 0;

  // Only adjust horizontal scroll of an inner container when the eye is vertically within it
  const inVerticalBand = eyeClientY >= containerRect.top - 24 && eyeClientY <= containerRect.bottom + 24;

  if (canScrollX && inVerticalBand) {
    const padX = Math.min(56, width * 0.16);
    const safeLeft = containerRect.left + padX;
    const safeRight = containerRect.right - padX;

    if (eyeClientX < safeLeft || eyeClientX > safeRight) {
      // Give look-ahead headroom in the active reading direction:
      // - moving left-to-right (e.g. horizontal questions even on vertical exam sheets) -> anchor 0.32
      // - moving right-to-left (or vertical-rl columns advancing leftward) -> anchor 0.68
      const anchorFraction =
        Math.abs(lookDx) > 0.35
          ? lookDx < 0
            ? 0.68
            : 0.32
          : writingDirection === 'vertical'
            ? 0.68
            : 0.32;
      const targetX = containerRect.left + width * anchorFraction;
      const rawDx = eyeClientX - targetX;
      if (Math.abs(rawDx) >= 8) {
        dx = Math.round(rawDx);
      }
    }
  }

  const inHorizontalBand = eyeClientX >= containerRect.left - 24 && eyeClientX <= containerRect.right + 24;

  if (canScrollY && inHorizontalBand) {
    const padY = Math.min(48, height * 0.16);
    const safeTop = containerRect.top + padY;
    const safeBottom = containerRect.bottom - padY;

    if (eyeClientY < safeTop || eyeClientY > safeBottom) {
      const targetY = containerRect.top + height * 0.32;
      const rawDy = eyeClientY - targetY;
      if (Math.abs(rawDy) >= 8) {
        dy = Math.round(rawDy);
      }
    }
  }

  return { dx, dy };
}

export interface ScrollToClientPointOptions {
  eyeClientX: number;
  eyeClientY: number;
  innerEl?: HTMLElement | null;
  writingDirection?: WritingDirection;
  lookDx?: number;
  lookDy?: number;
  allowInner?: boolean;
  allowWindow?: boolean;
}

/** 'auto' for users who requested reduced motion; 'smooth' otherwise. */
export function preferredScrollBehavior(): ScrollBehavior {
  if (typeof window === 'undefined') return 'auto';
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/**
 * Shared DOM executor that brings a viewport point `(eyeClientX, eyeClientY)` into view
 * across both an optional inner scrollable container and the outer browser window
 * while automatically clearing the sticky `<header>` and respecting reduced-motion.
 */
export function scrollViewportToClientPoint({
  eyeClientX,
  eyeClientY,
  innerEl,
  writingDirection = 'horizontal',
  lookDx,
  lookDy,
  allowInner = true,
  allowWindow = true,
}: ScrollToClientPointOptions): { scrolledInner: boolean; scrolledWindow: boolean } {
  if (typeof window === 'undefined') {
    return { scrolledInner: false, scrolledWindow: false };
  }

  const behavior = preferredScrollBehavior();

  let scrolledInner = false;
  let scrolledWindow = false;

  if (allowInner && innerEl) {
    const canScrollX = innerEl.scrollWidth > innerEl.clientWidth + 4;
    const canScrollY = innerEl.scrollHeight > innerEl.clientHeight + 4;
    if (canScrollX || canScrollY) {
      const innerRect = innerEl.getBoundingClientRect();
      const { dx, dy } = computeContainerEyeScrollDelta({
        eyeClientX,
        eyeClientY,
        containerRect: {
          left: innerRect.left,
          top: innerRect.top,
          right: innerRect.right,
          bottom: innerRect.bottom,
        },
        canScrollX,
        canScrollY,
        writingDirection,
        lookDx,
      });
      if (dx !== 0 || dy !== 0) {
        innerEl.scrollBy({ left: dx, top: dy, behavior });
        scrolledInner = true;
      }
    }
  }

  if (allowWindow) {
    const headerEl = document.querySelector<HTMLElement>('header');
    const stickyHeaderHeight = headerEl ? Math.round(headerEl.getBoundingClientRect().height) : 68;
    const docHeight = Math.max(
      document.documentElement.scrollHeight,
      document.body?.scrollHeight ?? 0,
    );
    const maxScrollY = Math.max(0, docHeight - window.innerHeight);

    const deltaY = computeWindowEyeScrollDelta({
      eyeClientY,
      viewportHeight: window.innerHeight,
      currentScrollY: window.scrollY,
      maxScrollY,
      stickyHeaderHeight,
      lookDy,
    });

    if (deltaY !== 0) {
      window.scrollBy({ top: deltaY, behavior });
      scrolledWindow = true;
    }
  }

  return { scrolledInner, scrolledWindow };
}
