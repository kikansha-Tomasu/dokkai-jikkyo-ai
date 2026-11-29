import {
  buildSmoothReadingTimeline,
  READING_PACE_PRESETS,
  sampleSmoothTimelineAtTime,
  type GazeTargetInput,
  type PassageFrontier,
  type PencilTempoPreset,
  type PixelReadingSegment,
  type ReadingPacePreset,
  type SampledGazeState,
} from '@/lib/eyeGaze.ts';
import type { StepPhase, Subject } from '@shared/types.ts';
import { useEffect, useMemo, useRef, useState } from 'react';

export interface ExternalSyncClockState {
  /** Normalized progress [0..1] dictated by the live commentary audio clock */
  progress: number;
  /** True while TTS audio is loading/synthesizing so the eye holds cleanly without racing ahead */
  waitingForAudio: boolean;
  /** True when the audio track for this step has finished */
  audioFinished: boolean;
}

interface UseEyeGazeTrackerArgs {
  enabled: boolean;
  /** True only when the user has pressed "実況再生" and playback is actively running */
  isPlaying?: boolean;
  /** True once the user has either started playback or manually stepped to a step */
  hasPlaybackStarted?: boolean;
  /** Playback speed multiplier (0.75x / 1x / 1.5x / 2x) applied live without restarting! */
  playbackSpeed?: number;
  /** Optional external audio-locked clock; when non-null, eye-gaze locks 1:1 with voice narration! */
  getExternalSyncClock?: () => ExternalSyncClockState | null;
  /** Notifies parent of live normalized progress [0..1] so toggling voice mid-step joins seamlessly */
  onProgressChange?: (progress: number) => void;
  subject: Subject;
  pacePreset: ReadingPacePreset;
  pencilTempo?: PencilTempoPreset;
  /** Resets persistent reading frontier & cursors when switching document/direction */
  sessionKey?: string;
  stepIndex?: number;
  stepPhase?: StepPhase;
  /** Optional tail sweep flag (off by default so eye ends right with the step commentary) */
  finishPassageTail?: boolean;
  stepKey: string;
  readingSegments: PixelReadingSegment[];
  activeTargets: GazeTargetInput[];
  onTimelineDurationMs?: (ms: number) => void;
  onStepGazeComplete?: () => void;
}

export interface EyeGazeTrackResult {
  primary: SampledGazeState | null;
  comparisonFast: SampledGazeState | null;
  /** Front-to-back drawing progress [0..1] for each annotation in the active step */
  annotationProgress: Map<string, number> | null;
  /** Step key that produced this sample (prevents acting on stale 1-frame step transition coords) */
  stepKey: string;
}

/**
 * Drives human-like "Continuous Unbroken Reading -> Recognize -> Briskly Mark" eye & pencil movement
 * ONLY when `isPlaying` is true! Tracks live cursor every single animation frame and maintains
 * a persistent passage reading frontier across steps so the eye NEVER teleports or skips unread lines.
 */
export function useEyeGazeTracker({
  enabled,
  isPlaying = true,
  hasPlaybackStarted = true,
  playbackSpeed = 1,
  getExternalSyncClock,
  onProgressChange,
  subject,
  pacePreset,
  pencilTempo = 'natural',
  sessionKey = 'default',
  stepIndex = 0,
  stepPhase,
  finishPassageTail = false,
  stepKey,
  readingSegments,
  activeTargets,
  onTimelineDurationMs,
  onStepGazeComplete,
}: UseEyeGazeTrackerArgs): EyeGazeTrackResult {
  const [result, setResult] = useState<EyeGazeTrackResult>({
    primary: null,
    comparisonFast: null,
    annotationProgress: null,
    stepKey,
  });

  const liveCursorPrimaryRef = useRef<{ blockId?: string; charIndex?: number; x: number; y: number } | null>(null);
  const liveCursorFastRef = useRef<{ blockId?: string; charIndex?: number; x: number; y: number } | null>(null);
  const activeSessionKeyRef = useRef<string>(sessionKey);
  const activeStepKeyRef = useRef<string>('');
  const stepStartPrimaryCursorRef = useRef<{ blockId?: string; charIndex?: number; x: number; y: number } | null>(null);
  const stepStartFastCursorRef = useRef<{ blockId?: string; charIndex?: number; x: number; y: number } | null>(null);

  // Track exact passage reading frontier at the START and END of each stepIndex
  const frontierAfterStepRef = useRef<Map<number, PassageFrontier | null>>(new Map());
  const stepStartFrontierRef = useRef<PassageFrontier | null>(null);

  // Normalized progress [0..1] within the active step. -1 means "manually stepped while paused (snapped to end)".
  // Storing normalized progress guarantees changing speed / pace / tempo / scrolling NEVER restarts from 0!
  const progressRef = useRef<number>(0);
  const lastFrameTimeRef = useRef<number | null>(null);
  const completedNotifiedRef = useRef<boolean>(false);

  // Keep live refs for speed & callbacks so changing playbackSpeed NEVER tears down or restarts rAF!
  const playbackSpeedRef = useRef<number>(playbackSpeed);
  playbackSpeedRef.current = Math.max(0.5, Math.min(2.5, playbackSpeed));
  const getExternalSyncClockRef = useRef(getExternalSyncClock);
  getExternalSyncClockRef.current = getExternalSyncClock;
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;

  const isCompare = pacePreset === 'compare_fast';
  const primaryMultiplier = isCompare
    ? 1.0
    : READING_PACE_PRESETS[pacePreset].multiplier;
  const fastMultiplier = READING_PACE_PRESETS.kyotsu_fast.multiplier;

  // Reset cursors & passage frontier cleanly when switching sessions or writing direction
  if (activeSessionKeyRef.current !== sessionKey) {
    activeSessionKeyRef.current = sessionKey;
    liveCursorPrimaryRef.current = null;
    liveCursorFastRef.current = null;
    stepStartPrimaryCursorRef.current = null;
    stepStartFastCursorRef.current = null;
    frontierAfterStepRef.current.clear();
    stepStartFrontierRef.current = null;
    activeStepKeyRef.current = '';
  }

  // Snapshot the live eye position & passage frontier ONLY when transitioning to a new step (not on scroll/speed!)
  const isNewStep = activeStepKeyRef.current !== stepKey;
  if (isNewStep) {
    activeStepKeyRef.current = stepKey;
    stepStartPrimaryCursorRef.current = liveCursorPrimaryRef.current;
    stepStartFastCursorRef.current = liveCursorFastRef.current;

    let inheritedFrontier: PassageFrontier | null = null;
    for (let i = stepIndex - 1; i >= 0; i--) {
      if (frontierAfterStepRef.current.has(i)) {
        inheritedFrontier = frontierAfterStepRef.current.get(i) ?? null;
        break;
      }
    }
    stepStartFrontierRef.current = inheritedFrontier;

    progressRef.current = isPlaying ? 0 : hasPlaybackStarted ? -1 : 0;
    lastFrameTimeRef.current = null;
    completedNotifiedRef.current = false;
  }

  const primaryTimeline = useMemo(() => {
    if (!enabled || activeTargets.length === 0) return null;
    return buildSmoothReadingTimeline({
      readingSegments,
      targets: activeTargets,
      subject,
      speedMultiplier: primaryMultiplier,
      pencilTempo,
      prevCursor: stepStartPrimaryCursorRef.current,
      passageFrontier: stepStartFrontierRef.current,
      stepPhase,
      finishPassageTail,
    });
  }, [
    enabled,
    readingSegments,
    activeTargets,
    subject,
    primaryMultiplier,
    pencilTempo,
    stepPhase,
    finishPassageTail,
  ]);

  const fastTimeline = useMemo(() => {
    if (!enabled || !isCompare || activeTargets.length === 0) return null;
    return buildSmoothReadingTimeline({
      readingSegments,
      targets: activeTargets,
      subject,
      speedMultiplier: fastMultiplier,
      pencilTempo,
      prevCursor: stepStartFastCursorRef.current,
      passageFrontier: stepStartFrontierRef.current,
      stepPhase,
      finishPassageTail,
    });
  }, [
    enabled,
    isCompare,
    readingSegments,
    activeTargets,
    subject,
    fastMultiplier,
    pencilTempo,
    stepPhase,
    finishPassageTail,
  ]);

  useEffect(() => {
    if (primaryTimeline && onTimelineDurationMs) {
      onTimelineDurationMs(primaryTimeline.totalMs);
    }
  }, [primaryTimeline, onTimelineDurationMs]);

  useEffect(() => {
    // 1. Before user has pressed "実況再生" (initial standby): zero marks, zero eye movement!
    if (!hasPlaybackStarted && !isPlaying) {
      const zeroMap = new Map<string, number>();
      for (const t of activeTargets) {
        if (t.annotationId) zeroMap.set(t.annotationId, 0);
      }
      setResult({ primary: null, comparisonFast: null, annotationProgress: zeroMap, stepKey });
      return;
    }

    if (!enabled || !primaryTimeline || primaryTimeline.spans.length === 0) {
      setResult({ primary: null, comparisonFast: null, annotationProgress: null, stepKey });
      // Do NOT fire onStepGazeComplete() here when eye-gaze is disabled or the step has
      // 0 targets — LiveStudio's silentReviewTimerRef owns silent advancement in those cases.
      return;
    }

    const totalMs = Math.max(1, primaryTimeline.totalMs);
    const fastTotalMs = fastTimeline ? Math.max(1, fastTimeline.totalMs) : totalMs;

    // 2. When paused (isPlaying === false): DO NOT run requestAnimationFrame — freeze at exact progressRef!
    if (!isPlaying) {
      lastFrameTimeRef.current = null;
      if (progressRef.current < 0) {
        // User manually stepped with <- / -> while paused: show completed marks statically, no moving eye
        const pEnd = sampleSmoothTimelineAtTime(primaryTimeline, totalMs);
        if (primaryTimeline.endCursor) liveCursorPrimaryRef.current = primaryTimeline.endCursor;
        if (fastTimeline?.endCursor) liveCursorFastRef.current = fastTimeline.endCursor;
        frontierAfterStepRef.current.set(stepIndex, primaryTimeline.endPassageFrontier);
        setResult({
          primary: null,
          comparisonFast: null,
          annotationProgress: pEnd?.annotationProgress ?? null,
          stepKey,
        });
      } else {
        // User paused mid-step: freeze eye & mark progress at the EXACT saved progress!
        const frozenElapsed = Math.max(0, Math.min(1, progressRef.current)) * totalMs;
        const pPaused = sampleSmoothTimelineAtTime(primaryTimeline, frozenElapsed);
        const fPaused = fastTimeline
          ? sampleSmoothTimelineAtTime(fastTimeline, Math.max(0, Math.min(1, progressRef.current)) * fastTotalMs)
          : null;
        if (pPaused) {
          liveCursorPrimaryRef.current = {
            blockId: pPaused.blockId,
            charIndex: pPaused.charIndex,
            x: pPaused.x,
            y: pPaused.y,
          };
        }
        setResult({
          primary: pPaused,
          comparisonFast: fPaused,
          annotationProgress: pPaused?.annotationProgress ?? null,
          stepKey,
        });
      }
      return;
    }

    // 3. Actively playing (isPlaying === true)!
    // Only reset to 0 if coming from manual-step static view (-1) or already 100% completed!
    // Mid-step pause -> resume preserves progressRef.current (e.g. 0.45) cleanly!
    if (progressRef.current < 0 || progressRef.current >= 0.999) {
      progressRef.current = 0;
      completedNotifiedRef.current = false;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      progressRef.current = 1;
      const pEnd = sampleSmoothTimelineAtTime(primaryTimeline, totalMs);
      const fEnd = fastTimeline ? sampleSmoothTimelineAtTime(fastTimeline, fastTotalMs) : null;
      if (primaryTimeline.endCursor) liveCursorPrimaryRef.current = primaryTimeline.endCursor;
      if (fastTimeline?.endCursor) liveCursorFastRef.current = fastTimeline.endCursor;
      frontierAfterStepRef.current.set(stepIndex, primaryTimeline.endPassageFrontier);
      setResult({
        primary: pEnd,
        comparisonFast: fEnd,
        annotationProgress: pEnd?.annotationProgress ?? null,
        stepKey,
      });
      if (!completedNotifiedRef.current) {
        const sync = getExternalSyncClockRef.current?.() ?? null;
        if (sync) {
          // Audio-locked mode: LiveStudio advances when audio ends
          completedNotifiedRef.current = true;
          return;
        }
        const dwellMs = Math.max(
          1500,
          Math.round(totalMs / Math.max(0.5, playbackSpeedRef.current)),
        );
        const timerId = window.setTimeout(() => {
          if (!completedNotifiedRef.current) {
            completedNotifiedRef.current = true;
            onStepGazeComplete?.();
          }
        }, dwellMs);
        return () => window.clearTimeout(timerId);
      }
      return;
    }

    let rafId = 0;
    lastFrameTimeRef.current = typeof performance !== 'undefined' ? performance.now() : 0;

    const tick = (now: number) => {
      const prevFrame = lastFrameTimeRef.current ?? now;
      const dt = Math.max(0, Math.min(50, now - prevFrame));
      lastFrameTimeRef.current = now;

      const sync = getExternalSyncClockRef.current?.() ?? null;

      if (sync) {
        // Audio-locked mode: hold smoothly while TTS synthesizes; once speaking, follow audio progress 1:1!
        if (!sync.waitingForAudio) {
          if (sync.audioFinished) {
            progressRef.current = 1;
          } else {
            // Smoothly follow audio clock (gentle interpolation prevents micro-jitter if audio resumes)
            const targetP = Math.max(0, Math.min(1, sync.progress));
            const curP = Math.max(0, Math.min(1, progressRef.current));
            const diff = targetP - curP;
            if (diff >= 0) {
              progressRef.current = diff > 0.12 ? curP + diff * 0.35 : targetP;
            }
          }
        }
      } else {
        // Silent mode (voice OFF): advance smoothly at live playbackSpeed!
        const nextP = Math.min(1, Math.max(0, progressRef.current) + (dt * playbackSpeedRef.current) / totalMs);
        progressRef.current = nextP;
        onProgressChangeRef.current?.(nextP);
      }

      const normP = Math.max(0, Math.min(1, progressRef.current));
      const pState = sampleSmoothTimelineAtTime(primaryTimeline, normP * totalMs);
      const fState = fastTimeline
        ? sampleSmoothTimelineAtTime(fastTimeline, Math.min(1, normP * 1.25) * fastTotalMs)
        : null;

      if (pState) {
        liveCursorPrimaryRef.current =
          pState.finished && primaryTimeline.endCursor
            ? primaryTimeline.endCursor
            : {
                blockId: pState.blockId,
                charIndex: pState.charIndex,
                x: pState.x,
                y: pState.y,
              };
        if (pState.finished) {
          frontierAfterStepRef.current.set(stepIndex, primaryTimeline.endPassageFrontier);
        }
      }
      if (fState) {
        liveCursorFastRef.current =
          fState.finished && fastTimeline?.endCursor
            ? fastTimeline.endCursor
            : {
                blockId: fState.blockId,
                charIndex: fState.charIndex,
                x: fState.x,
                y: fState.y,
              };
      }

      setResult((prev) => {
        const nextMap = pState?.annotationProgress ?? null;
        let stableProgress = nextMap;
        if (prev.annotationProgress && nextMap && prev.annotationProgress.size === nextMap.size) {
          let identical = true;
          for (const [k, v] of nextMap) {
            const pv = prev.annotationProgress.get(k);
            if (pv === undefined || Math.abs(pv - v) > 1e-4) {
              identical = false;
              break;
            }
          }
          if (identical) stableProgress = prev.annotationProgress;
        }
        return {
          primary: pState,
          comparisonFast: fState,
          annotationProgress: stableProgress,
          stepKey,
        };
      });

      const isDone = sync ? sync.audioFinished && normP >= 0.999 : normP >= 0.999;
      if (!isDone) {
        rafId = window.requestAnimationFrame(tick);
      } else if (!completedNotifiedRef.current) {
        completedNotifiedRef.current = true;
        onStepGazeComplete?.();
      }
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    enabled,
    isPlaying,
    hasPlaybackStarted,
    primaryTimeline,
    fastTimeline,
    activeTargets,
    onStepGazeComplete,
    stepKey,
    stepIndex,
  ]);

  return result;
}
