import { ImageOverlayStage } from '@/components/ImageOverlayStage.tsx';
import { PlaybackDock, type PlaybackAudioTelemetry } from '@/components/PlaybackDock.tsx';
import { ResultSummaryPanel } from '@/components/ResultSummaryPanel.tsx';
import { TextDocumentStage } from '@/components/TextDocumentStage.tsx';
import { TutorChatPanel } from '@/components/TutorChatPanel.tsx';
import type { ServerHealth } from '@/lib/api.ts';
import type { ExternalSyncClockState } from '@/hooks/useEyeGazeTracker.ts';
import {
  formatReadingPaceLabel,
  PENCIL_TEMPO_PRESETS,
  type PencilTempoPreset,
  type ReadingPacePreset,
} from '@/lib/eyeGaze.ts';
import {
  getActiveSpeechClock,
  pauseActiveSpeech,
  prefetchCommentaryAudio,
  setActiveSpeechRate,
  speakCommentary,
  stopSpeaking,
  unlockAudioPlayback,
} from '@/lib/speech.ts';
import { SUBJECT_META } from '@shared/techniques.ts';
import type {
  AnnotationCategory,
  AppSettings,
  Box2D,
  ChatMessage,
  CommentaryStep,
  ExamSession,
  InkMode,
  UserStudyNote,
  WritingDirection,
} from '@shared/types.ts';
import {
  AlignJustify,
  ArrowLeft,
  BookOpenText,
  Columns3,
  Eye,
  EyeOff,
  FileImage,
  Layers,
  MessageSquare,
  Palette,
  Pencil,
  PlayCircle,
  Printer,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface LiveStudioProps {
  session: ExamSession;
  settings: AppSettings;
  health: ServerHealth;
  onUpdateSession: (updated: ExamSession) => void;
  onBack: () => void;
  onRetryNewExam?: () => void;
}

const ALL_CATEGORIES: AnnotationCategory[] = [
  'logic',
  'contrast',
  'reference',
  'grammar',
  'evidence',
];

export const LiveStudio: React.FC<LiveStudioProps> = ({
  session,
  settings,
  health,
  onUpdateSession,
  onBack,
  onRetryNewExam,
}) => {
  const hasOverlayImages = useMemo(() => {
    if (!session.pageImages || session.pageImages.length === 0) return false;
    return session.steps.some((s) => s.annotations.some((a) => Boolean(a.target.box_2d)));
  }, [session]);

  const [viewMode, setViewMode] = useState<'process' | 'result'>('process');
  const [dockTab, setDockTab] = useState<'commentary' | 'chat'>('commentary');
  const [stageKind, setStageKind] = useState<'image' | 'text'>(
    hasOverlayImages ? 'image' : 'text',
  );
  const [writingDirection, setWritingDirection] = useState<WritingDirection>(
    session.writingDirection,
  );
  const [currentStepIndex, setCurrentStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [hasPlaybackStarted, setHasPlaybackStarted] = useState(false);
  const [isPausedMidStep, setIsPausedMidStep] = useState(false);
  const [hasCompletedFinalStep, setHasCompletedFinalStep] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(settings.defaultPlaybackSpeed || 1);
  const [voiceEnabled, setVoiceEnabled] = useState(settings.autoVoiceNarration);
  const [visibleCategories, setVisibleCategories] = useState<Set<AnnotationCategory>>(
    () => new Set(ALL_CATEGORIES),
  );
  const [highlightedAnnotationIds, setHighlightedAnnotationIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [inkMode, setInkMode] = useState<InkMode>('exam_black');
  const [showEyeGaze, setShowEyeGaze] = useState(true);
  const [pacePreset, setPacePreset] = useState<ReadingPacePreset>('average');
  const [pencilTempo, setPencilTempo] = useState<PencilTempoPreset>('natural');
  const [hasCustomBoxes, setHasCustomBoxes] = useState(false);
  const [activeImagePageIndex, setActiveImagePageIndex] = useState(0);
  const [audioTelemetry, setAudioTelemetry] = useState<PlaybackAudioTelemetry>({
    phase: 'idle',
    rate: settings.defaultPlaybackSpeed || 1,
  });

  // Preserve original boxes (both union box_2d and exact per-segment boxes_2d) for reset
  const originalBoxesRef = useRef<Map<string, { box_2d: Box2D; boxes_2d?: Box2D[] }>>(new Map());

  // Unified Master Step Playback Controller refs (keeps voice + eye 100% locked across Pause/Resume/Speed/Voice toggles!)
  const stepProgressRef = useRef<number>(0);
  const audioPhaseRef = useRef<'idle' | 'loading' | 'playing' | 'done'>('idle');
  const voiceRunIdRef = useRef<number>(0);
  const advanceTimerRef = useRef<number | null>(null);
  const silentReviewTimerRef = useRef<number | null>(null);

  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const healthRef = useRef(health);
  healthRef.current = health;
  const stepsRef = useRef(session.steps);
  stepsRef.current = session.steps;
  const currentStepIndexRef = useRef(currentStepIndex);
  currentStepIndexRef.current = currentStepIndex;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const subjectMeta = SUBJECT_META[session.subject];
  const steps = session.steps;
  const chatCount = session.chatHistory?.length ?? 0;

  const clearScheduledTimers = useCallback(() => {
    if (advanceTimerRef.current !== null) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    if (silentReviewTimerRef.current !== null) {
      window.clearTimeout(silentReviewTimerRef.current);
      silentReviewTimerRef.current = null;
    }
  }, []);

  const scheduleAdvanceToNextStep = useCallback(() => {
    if (advanceTimerRef.current !== null) return;
    advanceTimerRef.current = window.setTimeout(() => {
      advanceTimerRef.current = null;
      if (!isPlayingRef.current) return;
      const curIdx = currentStepIndexRef.current;
      if (curIdx < stepsRef.current.length - 1) {
        stepProgressRef.current = 0;
        audioPhaseRef.current = 'idle';
        setIsPausedMidStep(false);
        setCurrentStepIndex(curIdx + 1);
      } else {
        stepProgressRef.current = 1;
        audioPhaseRef.current = 'idle';
        setIsPausedMidStep(false);
        setHasCompletedFinalStep(true);
        setIsPlaying(false);
      }
    }, 340);
  }, []);

  // Starts voice narration for `stepIdx` cleanly from exact normalized `startProgress` [0..1]
  const startStepVoiceFrom = useCallback(
    (stepIdx: number, startProgress: number) => {
      const targetStep = stepsRef.current[stepIdx];
      if (!targetStep) return;

      clearScheduledTimers();
      const myRun = ++voiceRunIdRef.current;
      const safeStart = Math.max(0, Math.min(0.95, startProgress));
      stepProgressRef.current = safeStart;
      audioPhaseRef.current = 'loading';
      setAudioTelemetry((prev) => ({
        ...prev,
        phase: 'loading',
        rate: playbackSpeedRef.current,
      }));

      void speakCommentary(targetStep.monologue, {
        rate: playbackSpeedRef.current,
        getRate: () => playbackSpeedRef.current,
        startProgress: safeStart,
        settings: settingsRef.current,
        health: healthRef.current,
        phase: targetStep.phase,
        onStart: (engineUsed, info) => {
          if (myRun !== voiceRunIdRef.current) return;
          audioPhaseRef.current = 'playing';
          setAudioTelemetry({
            phase: 'playing',
            engine: engineUsed,
            audioCtxState: info?.audioCtxState,
            durationSec: info?.durationSec,
            offsetSec: info?.offsetSec,
            bufferRms: info?.bufferRms,
            rate: info?.rate ?? playbackSpeedRef.current,
          });
        },
        onEnd: () => {
          if (myRun !== voiceRunIdRef.current) return;
          stepProgressRef.current = 1;
          audioPhaseRef.current = 'done';
          setAudioTelemetry((prev) => ({
            ...prev,
            phase: 'done',
          }));
          scheduleAdvanceToNextStep();
        },
        onError: () => {
          if (myRun !== voiceRunIdRef.current) return;
          // Fall back gracefully to silent progression from current progress if audio errors
          audioPhaseRef.current = 'idle';
          setAudioTelemetry((prev) => ({
            ...prev,
            phase: 'idle',
          }));
        },
      });
    },
    [clearScheduledTimers, scheduleAdvanceToNextStep],
  );

  // Reset state cleanly ONLY when switching to a different session ID
  useEffect(() => {
    voiceRunIdRef.current += 1;
    clearScheduledTimers();
    stopSpeaking();
    stepProgressRef.current = 0;
    audioPhaseRef.current = 'idle';
    setViewMode('process');
    setDockTab('commentary');
    setStageKind(hasOverlayImages ? 'image' : 'text');
    setWritingDirection(session.writingDirection);
    setCurrentStepIndex(0);
    setIsPlaying(false);
    setHasPlaybackStarted(false);
    setIsPausedMidStep(false);
    setHasCompletedFinalStep(false);
    setVisibleCategories(new Set(ALL_CATEGORIES));
    setHighlightedAnnotationIds(new Set());
    setHasCustomBoxes(false);
    setActiveImagePageIndex(0);

    const origMap = new Map<string, { box_2d: Box2D; boxes_2d?: Box2D[] }>();
    for (const st of session.steps) {
      for (const ann of st.annotations) {
        if (ann.target.box_2d) {
          origMap.set(ann.id, {
            box_2d: [...ann.target.box_2d] as Box2D,
            boxes_2d: ann.target.boxes_2d?.map((b) => [...b] as Box2D),
          });
        }
      }
    }
    originalBoxesRef.current = origMap;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.id]);

  // Stop speech cleanly on component unmount only
  useEffect(() => {
    return () => {
      voiceRunIdRef.current += 1;
      clearScheduledTimers();
      stopSpeaking();
    };
  }, [clearScheduledTimers]);

  const pausePlaybackPreservingProgress = useCallback(() => {
    const paused = pauseActiveSpeech();
    if (paused && paused.progress > 0 && paused.progress < 0.995) {
      stepProgressRef.current = paused.progress;
    }
    voiceRunIdRef.current += 1;
    clearScheduledTimers();
    audioPhaseRef.current = 'idle';
    setAudioTelemetry((prev) => ({
      ...prev,
      phase: 'idle',
      offsetSec: paused ? paused.currentSec : prev.offsetSec,
    }));
    setIsPausedMidStep(stepProgressRef.current > 0.01 && stepProgressRef.current < 0.99);
    setIsPlaying(false);
  }, [clearScheduledTimers]);

  // Pause speech cleanly when switching to Result Mode or opening Chat tab (preserving mid-step progress!)
  useEffect(() => {
    if (viewMode === 'result' || dockTab === 'chat') {
      pausePlaybackPreservingProgress();
    }
  }, [viewMode, dockTab, pausePlaybackPreservingProgress]);

  // Pre-synthesize current & next step audio in background when Hugging Face TTS is active
  // so pressing "実況再生" or advancing steps starts natural audio with near-zero delay!
  useEffect(() => {
    if (viewMode !== 'process' || settings.ttsEngine !== 'huggingface_tts') return;
    const curStep = steps[currentStepIndex];
    const nextStep = steps[currentStepIndex + 1];
    if (curStep?.monologue) {
      prefetchCommentaryAudio(curStep.monologue, { settings, health, phase: curStep.phase });
    }
    if (nextStep?.monologue) {
      prefetchCommentaryAudio(nextStep.monologue, { settings, health, phase: nextStep.phase });
    }
  }, [viewMode, currentStepIndex, steps, settings, health]);

  const showEyeGazeRef = useRef(showEyeGaze);
  showEyeGazeRef.current = showEyeGaze;

  const scheduleSilentReviewTimer = useCallback(
    (activeStep: CommentaryStep) => {
      if (silentReviewTimerRef.current !== null) {
        window.clearTimeout(silentReviewTimerRef.current);
        silentReviewTimerRef.current = null;
      }
      const totalMs = Math.max(2000, Math.min(4800, activeStep.monologue.length * 34));
      const remainingFrac = Math.max(
        0.05,
        1 - (stepProgressRef.current >= 0.995 ? 0 : Math.max(0, stepProgressRef.current)),
      );
      const delayMs = Math.round((totalMs * remainingFrac) / Math.max(0.5, playbackSpeedRef.current));
      silentReviewTimerRef.current = window.setTimeout(() => {
        silentReviewTimerRef.current = null;
        stepProgressRef.current = 1;
        scheduleAdvanceToNextStep();
      }, delayMs);
    },
    [scheduleAdvanceToNextStep],
  );

  // Drive step audio / review-step timer ONLY when playback state or step index changes
  // (NEVER re-triggers on playbackSpeed, health, showEyeGaze, or annotation box drag!)
  useEffect(() => {
    const currentSteps = stepsRef.current;
    if (!isPlaying || viewMode !== 'process' || dockTab !== 'commentary' || currentSteps.length === 0) {
      return;
    }

    const activeStep = currentSteps[currentStepIndex];
    if (!activeStep) {
      setIsPlaying(false);
      return;
    }

    clearScheduledTimers();

    if (voiceEnabledRef.current) {
      // Resume from exact saved mid-step progress (0 on fresh step, e.g. 0.45 on resume!)
      const resumeAt = stepProgressRef.current >= 0.995 ? 0 : Math.max(0, stepProgressRef.current);
      startStepVoiceFrom(currentStepIndex, resumeAt);
    } else if (!showEyeGazeRef.current || activeStep.annotations.length === 0) {
      // Silent mode for review step (no eye targets) or when AI eye is hidden
      scheduleSilentReviewTimer(activeStep);
    }

    return () => {
      clearScheduledTimers();
    };
  }, [
    session.id,
    isPlaying,
    viewMode,
    dockTab,
    currentStepIndex,
    clearScheduledTimers,
    startStepVoiceFrom,
    scheduleSilentReviewTimer,
  ]);

  // Handle AI eye toggle during silent playback without interrupting voice narration
  useEffect(() => {
    if (!isPlaying || viewMode !== 'process' || dockTab !== 'commentary' || voiceEnabledRef.current) {
      return;
    }
    const activeStep = stepsRef.current[currentStepIndex];
    if (!activeStep) return;
    if (!showEyeGaze || activeStep.annotations.length === 0) {
      scheduleSilentReviewTimer(activeStep);
    } else if (silentReviewTimerRef.current !== null) {
      window.clearTimeout(silentReviewTimerRef.current);
      silentReviewTimerRef.current = null;
    }
  }, [showEyeGaze, isPlaying, viewMode, dockTab, currentStepIndex, scheduleSilentReviewTimer]);

  // Live audio-locked sync clock read at 60fps by useEyeGazeTracker!
  const getExternalSyncClock = useCallback((): ExternalSyncClockState | null => {
    if (!voiceEnabledRef.current) return null;
    const phase = audioPhaseRef.current;
    if (phase === 'loading') {
      return {
        progress: Math.max(0, Math.min(1, stepProgressRef.current)),
        waitingForAudio: true,
        audioFinished: false,
      };
    }
    if (phase === 'done') {
      return {
        progress: 1,
        waitingForAudio: false,
        audioFinished: true,
      };
    }
    if (phase === 'playing') {
      const clk = getActiveSpeechClock();
      if (clk) {
        stepProgressRef.current = Math.max(stepProgressRef.current, clk.progress);
        return {
          progress: stepProgressRef.current,
          waitingForAudio: false,
          audioFinished: false,
        };
      }
      return {
        progress: Math.max(0, Math.min(1, stepProgressRef.current)),
        waitingForAudio: false,
        audioFinished: false,
      };
    }
    return null;
  }, []);

  const handleStepProgressChange = useCallback((p: number) => {
    stepProgressRef.current = Math.max(0, Math.min(1, p));
  }, []);

  const handleStepGazeComplete = useCallback(() => {
    // In silent mode (or when audio errored back to idle), finishing eye-gaze advances to next step!
    if (!isPlayingRef.current) return;
    if (!voiceEnabledRef.current || audioPhaseRef.current === 'idle' || audioPhaseRef.current === 'done') {
      stepProgressRef.current = 1;
      scheduleAdvanceToNextStep();
    }
  }, [scheduleAdvanceToNextStep]);

  const handleTogglePlay = useCallback(() => {
    unlockAudioPlayback();
    setDockTab('commentary');
    if (viewMode !== 'process') {
      setViewMode('process');
    }
    setHasPlaybackStarted(true);

    if (isPlayingRef.current) {
      // PAUSE mid-step: save exact audio/eye progress and freeze right here!
      pausePlaybackPreservingProgress();
      return;
    }

    // RESUME / PLAY:
    // Only restart from step 0 if we completely finished the final step!
    if (currentStepIndex >= steps.length - 1 && stepProgressRef.current >= 0.995) {
      stepProgressRef.current = 0;
      audioPhaseRef.current = 'idle';
      setIsPausedMidStep(false);
      setHasCompletedFinalStep(false);
      setCurrentStepIndex(0);
      setIsPlaying(true);
      return;
    }

    // Otherwise resume seamlessly from exact mid-step `stepProgressRef.current`!
    setIsPausedMidStep(false);
    setHasCompletedFinalStep(false);
    setIsPlaying(true);
  }, [viewMode, currentStepIndex, steps.length, pausePlaybackPreservingProgress]);

  const handleSpeedChange = useCallback((nextSpeed: number) => {
    setPlaybackSpeed(nextSpeed);
    playbackSpeedRef.current = nextSpeed;
    // Apply speed change LIVE without stopping or restarting audio or eye!
    setActiveSpeechRate(nextSpeed);
    setAudioTelemetry((prev) => ({ ...prev, rate: nextSpeed }));
  }, []);

  const handleToggleVoice = useCallback(() => {
    unlockAudioPlayback();

    if (voiceEnabledRef.current) {
      // Turn voice OFF seamlessly from current mid-step position (eye keeps going silently from here!)
      const paused = pauseActiveSpeech();
      if (paused && paused.progress > 0 && paused.progress < 0.995) {
        stepProgressRef.current = paused.progress;
      }
      voiceRunIdRef.current += 1;
      clearScheduledTimers();
      audioPhaseRef.current = 'idle';
      voiceEnabledRef.current = false;
      setAudioTelemetry((prev) => ({
        ...prev,
        phase: 'idle',
        offsetSec: paused ? paused.currentSec : prev.offsetSec,
      }));
      setVoiceEnabled(false);

      // If currently playing a review step (0 annotations) or eye-gaze OFF, continue silent timer from remaining progress
      const curStep = stepsRef.current[currentStepIndexRef.current];
      if (isPlayingRef.current && curStep && (!showEyeGaze || curStep.annotations.length === 0)) {
        const totalMs = Math.max(2000, Math.min(4800, curStep.monologue.length * 34));
        const rem = Math.max(0.05, 1 - stepProgressRef.current);
        silentReviewTimerRef.current = window.setTimeout(() => {
          silentReviewTimerRef.current = null;
          stepProgressRef.current = 1;
          scheduleAdvanceToNextStep();
        }, Math.round((totalMs * rem) / Math.max(0.5, playbackSpeedRef.current)));
      }
      return;
    }

    // Turn voice ON on the VERY FIRST CLICK!
    voiceEnabledRef.current = true;
    setVoiceEnabled(true);
    setDockTab('commentary');
    if (viewMode !== 'process') {
      setViewMode('process');
    }

    if (isPlayingRef.current) {
      // Already playing silently: immediately join voice at the exact current eye position!
      const resumeAt = stepProgressRef.current >= 0.995 ? 0 : Math.max(0, stepProgressRef.current);
      startStepVoiceFrom(currentStepIndexRef.current, resumeAt);
    } else {
      // Paused or standby and user clicked "音声 ON": start playing immediately from the current offset!
      if (stepProgressRef.current >= 0.995) stepProgressRef.current = 0;
      setHasPlaybackStarted(true);
      setIsPausedMidStep(false);
      setIsPlaying(true);
    }
  }, [
    clearScheduledTimers,
    scheduleAdvanceToNextStep,
    showEyeGaze,
    startStepVoiceFrom,
    viewMode,
  ]);

  const handleStepChange = useCallback(
    (idx: number) => {
      voiceRunIdRef.current += 1;
      clearScheduledTimers();
      stopSpeaking();
      stepProgressRef.current = 0;
      audioPhaseRef.current = 'idle';
      setIsPlaying(false);
      setIsPausedMidStep(false);
      setHasCompletedFinalStep(false);
      setHasPlaybackStarted(true);
      setCurrentStepIndex(Math.max(0, Math.min(steps.length - 1, idx)));
    },
    [steps.length, clearScheduledTimers],
  );

  // Keyboard shortcuts in Process Mode (Space = Play/Pause, Left/Right = Prev/Next)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if (viewMode !== 'process' || dockTab !== 'commentary') return;
      if (e.code === 'Space') {
        if (target?.closest('button, a, [role="button"], [role="tab"]')) return;
        e.preventDefault();
        handleTogglePlay();
      } else if (e.key === 'ArrowRight') {
        if (target?.closest('[role="tablist"], [data-testid="vertical-passage-scroller"]')) return;
        e.preventDefault();
        handleStepChange(currentStepIndex + 1);
      } else if (e.key === 'ArrowLeft') {
        if (target?.closest('[role="tablist"], [data-testid="vertical-passage-scroller"]')) return;
        e.preventDefault();
        handleStepChange(currentStepIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewMode, dockTab, handleTogglePlay, handleStepChange, currentStepIndex]);

  const handleSelectAnnotationStep = useCallback(
    (stepNumber: number, annotationId: string) => {
      const idx = Math.max(0, stepNumber - 1);
      voiceRunIdRef.current += 1;
      clearScheduledTimers();
      stopSpeaking();
      stepProgressRef.current = 0;
      audioPhaseRef.current = 'idle';
      setHighlightedAnnotationIds(new Set([annotationId]));
      setViewMode('process');
      setDockTab('commentary');
      setIsPlaying(false);
      setIsPausedMidStep(false);
      setHasCompletedFinalStep(false);
      setHasPlaybackStarted(true);
      setCurrentStepIndex(idx);
    },
    [clearScheduledTimers],
  );

  const handleJumpToStepNumber = useCallback(
    (stepNumber: number) => {
      const idx = Math.max(0, Math.min(steps.length - 1, stepNumber - 1));
      const targetStep = steps[idx];
      if (targetStep) {
        setHighlightedAnnotationIds(new Set(targetStep.annotations.map((a) => a.id)));
      }
      voiceRunIdRef.current += 1;
      clearScheduledTimers();
      stopSpeaking();
      stepProgressRef.current = 0;
      audioPhaseRef.current = 'idle';
      setViewMode('process');
      setIsPlaying(false);
      setIsPausedMidStep(false);
      setHasCompletedFinalStep(false);
      setHasPlaybackStarted(true);
      setCurrentStepIndex(idx);
    },
    [steps, clearScheduledTimers],
  );

  const handleToggleCategory = useCallback((cat: AnnotationCategory) => {
    setVisibleCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        if (next.size > 1) next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  }, []);

  const handleJumpToQuestionStep = useCallback(
    (questionId: string) => {
      const foundIdx = steps.findIndex((s) => s.relatedQuestionId === questionId);
      if (foundIdx >= 0) {
        setDockTab('commentary');
        handleJumpToStepNumber(steps[foundIdx].stepNumber);
      }
    },
    [steps, handleJumpToStepNumber],
  );

  const handleUpdateAnnotationBox = useCallback(
    (annotationId: string, nextBox: Box2D) => {
      const updatedSteps = session.steps.map((st) => ({
        ...st,
        annotations: st.annotations.map((ann) => {
          if (ann.id !== annotationId) return ann;
          const prevBox = ann.target.box_2d;
          const dy = prevBox ? nextBox[0] - prevBox[0] : 0;
          const dx = prevBox ? nextBox[1] - prevBox[1] : 0;
          const shiftedBoxes = ann.target.boxes_2d?.map((b) => {
            const h = b[2] - b[0];
            const w = b[3] - b[1];
            const ny = Math.max(0, Math.min(1000 - h, b[0] + dy));
            const nx = Math.max(0, Math.min(1000 - w, b[1] + dx));
            return [ny, nx, ny + h, nx + w] as Box2D;
          });
          return {
            ...ann,
            target: {
              ...ann.target,
              box_2d: nextBox,
              ...(shiftedBoxes ? { boxes_2d: shiftedBoxes } : {}),
            },
          };
        }),
      }));
      setHasCustomBoxes(true);
      onUpdateSession({ ...session, steps: updatedSteps });
    },
    [session, onUpdateSession],
  );

  const handleResetBoxes = useCallback(() => {
    const orig = originalBoxesRef.current;
    const restoredSteps = session.steps.map((st) => ({
      ...st,
      annotations: st.annotations.map((ann) => {
        const saved = orig.get(ann.id);
        return saved
          ? {
              ...ann,
              target: {
                ...ann.target,
                box_2d: [...saved.box_2d] as Box2D,
                boxes_2d: saved.boxes_2d?.map((b) => [...b] as Box2D),
              },
            }
          : ann;
      }),
    }));
    setHasCustomBoxes(false);
    onUpdateSession({ ...session, steps: restoredSteps });
  }, [session, onUpdateSession]);

  const handleAddStudyNote = useCallback(
    (text: string) => {
      const note: UserStudyNote = {
        id: `note_${Date.now()}`,
        createdAt: new Date().toISOString(),
        stepNumber: steps[currentStepIndex]?.stepNumber,
        text,
      };
      onUpdateSession({
        ...session,
        studyNotes: [...(session.studyNotes ?? []), note],
      });
    },
    [session, steps, currentStepIndex, onUpdateSession],
  );

  const handleDeleteStudyNote = useCallback(
    (noteId: string) => {
      onUpdateSession({
        ...session,
        studyNotes: (session.studyNotes ?? []).filter((n) => n.id !== noteId),
      });
    },
    [session, onUpdateSession],
  );

  const handleUpdateChat = useCallback(
    (messages: ChatMessage[], interactionId?: string) => {
      onUpdateSession({
        ...session,
        chatHistory: messages,
        lastChatInteractionId: interactionId ?? session.lastChatInteractionId,
      });
    },
    [session, onUpdateSession],
  );

  const handlePrintReviewSheet = () => {
    stopSpeaking();
    setIsPlaying(false);
    setViewMode('result');
    setDockTab('commentary');
    // Allow React to flush Result Mode complete markings before opening browser Print / Save-as-PDF
    window.setTimeout(() => {
      window.print();
    }, 140);
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-12 pt-4 sm:px-6">
      {session.analysisWarning && (
        <div
          role="status"
          className="no-print mb-3 rounded-lg border border-[#D6A64A] bg-[#FFF6DF] px-4 py-2 text-[13px] text-[#6B4E10]"
        >
          {session.analysisWarning}
        </div>
      )}
      {/* Print-only Handout Header */}
      <div className="print-only mb-4 border-b-2 border-[#1C1E21] pb-2">
        <div className="flex items-baseline justify-between">
          <h1 className="font-jp-serif text-lg font-bold">
            読解実況AI 復習シート【{subjectMeta.name}】 {session.title}
          </h1>
          <span className="text-xs text-[#525866]">
            {new Date().toLocaleDateString('ja-JP')}
          </span>
        </div>
      </div>

      {/* Studio Control Header */}
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DFD8CA] bg-white px-4 py-3 shadow-xs">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs font-semibold text-[#334155] transition hover:bg-[#EFEAE0]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            戻る
          </button>
          <span
            className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold ${subjectMeta.badgeClass}`}
          >
            {subjectMeta.name}
          </span>
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold text-[#1C1E21] sm:text-base">
              {session.title}
            </h1>
          </div>
        </div>

        {/* Center / Right Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Primary Mode Switch: 過程モード vs 結果モード */}
          <div
            role="tablist"
            aria-label="表示モード切替"
            onKeyDown={(e) => {
              const next =
                e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'End'
                  ? 'result'
                  : e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'Home'
                    ? 'process'
                    : null;
              if (!next) return;
              e.preventDefault();
              setDockTab('commentary');
              setViewMode(next);
              document.getElementById(`view-mode-tab-${next}`)?.focus();
            }}
            className="inline-flex rounded-xl border border-[#DFD8CA] bg-[#F4F0E8] p-1"
          >
            <button
              type="button"
              id="view-mode-tab-process"
              role="tab"
              aria-selected={viewMode === 'process'}
              aria-controls={dockTab === 'chat' ? undefined : 'view-mode-panel'}
              tabIndex={viewMode === 'process' ? 0 : -1}
              onClick={() => {
                setDockTab('commentary');
                setViewMode('process');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-shadow ${
                viewMode === 'process'
                  ? 'bg-[#1C1E21] text-white shadow-xs'
                  : 'text-[#525866] hover:text-[#1C1E21]'
              }`}
            >
              <PlayCircle className="h-3.5 w-3.5" />
              過程モード
            </button>
            <button
              type="button"
              id="view-mode-tab-result"
              role="tab"
              aria-selected={viewMode === 'result'}
              aria-controls={dockTab === 'chat' ? undefined : 'view-mode-panel'}
              tabIndex={viewMode === 'result' ? 0 : -1}
              onClick={() => {
                setDockTab('commentary');
                setViewMode('result');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-shadow ${
                viewMode === 'result'
                  ? 'bg-[#C92A2A] text-white shadow-xs'
                  : 'text-[#525866] hover:text-[#1C1E21]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              結果モード
            </button>
          </div>

          {/* Image Overlay vs Structured Text switch (when uploaded images exist) */}
          {session.pageImages && session.pageImages.length > 0 && (
            <div className="inline-flex rounded-xl border border-[#DFD8CA] bg-white p-1">
              <button
                type="button"
                onClick={() => setStageKind('image')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-shadow ${
                  stageKind === 'image'
                    ? 'bg-[#EFF6FF] text-[#1E40AF]'
                    : 'text-[#5B677A] hover:text-[#1C1E21]'
                }`}
              >
                <FileImage className="h-3.5 w-3.5" />
                原稿画像
              </button>
              <button
                type="button"
                onClick={() => setStageKind('text')}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-shadow ${
                  stageKind === 'text'
                    ? 'bg-[#EFF6FF] text-[#1E40AF]'
                    : 'text-[#5B677A] hover:text-[#1C1E21]'
                }`}
              >
                <BookOpenText className="h-3.5 w-3.5" />
                テキスト
              </button>
            </div>
          )}

          {/* Vertical / Horizontal writing toggle for Japanese subjects in Text mode */}
          {stageKind === 'text' && session.subject !== 'english' && (
            <button
              type="button"
              onClick={() =>
                setWritingDirection((d) => (d === 'vertical' ? 'horizontal' : 'vertical'))
              }
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#DFD8CA] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#FAF8F4]"
              title="縦書き / 横書きを切り替え"
            >
              {writingDirection === 'vertical' ? (
                <>
                  <Columns3 className="h-3.5 w-3.5" />
                  縦書き
                </>
              ) : (
                <>
                  <AlignJustify className="h-3.5 w-3.5" />
                  横書き
                </>
              )}
            </button>
          )}

          {/* Human-Average Eye-Gaze Marker Toggle & Target Reading Pace Preset */}
          <div className="inline-flex items-center overflow-hidden rounded-xl border border-[#DFD8CA] bg-white">
            <button
              type="button"
              onClick={() => setShowEyeGaze((v) => !v)}
              aria-pressed={showEyeGaze}
              className={`inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1.5 text-xs font-semibold transition-shadow ${
                showEyeGaze
                  ? 'bg-[#EFF6FF] text-[#1E40AF]'
                  : 'bg-white text-[#525866] hover:bg-[#FAF8F4]'
              }`}
              title={`AIが見ている位置を目のマークで表示（現在：${formatReadingPaceLabel(session.subject, pacePreset)}）`}
            >
              {showEyeGaze ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              AI視線
            </button>
            {showEyeGaze && (
              <>
                <select
                  aria-label="読解視線の速度プリセット"
                  value={pacePreset}
                  onChange={(e) => setPacePreset(e.target.value as ReadingPacePreset)}
                  className="border-l border-[#E5DFD3] bg-white px-2 py-1.5 text-[11px] font-bold text-[#1E3A8A] focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                >
                  <option value="average">
                    人間平均（{formatReadingPaceLabel(session.subject, 'average')}）
                  </option>
                  <option value="kyotsu_fast">
                    共テ速読（{formatReadingPaceLabel(session.subject, 'kyotsu_fast')}）
                  </option>
                  <option value="deep_careful">
                    難関大精読（{formatReadingPaceLabel(session.subject, 'deep_careful')}）
                  </option>
                  <option value="compare_fast">
                    比較：平均 vs 速読
                  </option>
                </select>
                <select
                  aria-label="読了後にペンを引く速度とタメ"
                  value={pencilTempo}
                  onChange={(e) => setPencilTempo(e.target.value as PencilTempoPreset)}
                  className="border-l border-[#E5DFD3] bg-white px-2 py-1.5 text-[11px] font-semibold text-[#1C1E21] focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
                  title="語句を読み終えた後の認識のタメ（間）と、ペンで線を引く速度を調整します"
                >
                  {Object.values(PENCIL_TEMPO_PRESETS).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>

          {/* Exam Black Pencil (Default) vs Optional Review Color Toggle */}
          <button
            type="button"
            onClick={() =>
              setInkMode((m) => (m === 'exam_black' ? 'review_color' : 'exam_black'))
            }
            aria-pressed={inkMode === 'exam_black'}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-shadow ${
              inkMode === 'exam_black'
                ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                : 'border-[#DFD8CA] bg-white text-[#334155] hover:bg-[#FAF8F4]'
            }`}
            title="入試本番と同じ黒鉛筆1色表示（標準）と、復習用のカラー色分けを切り替え"
          >
            {inkMode === 'exam_black' ? (
              <>
                <Pencil className="h-3.5 w-3.5" />
                本番黒鉛筆
              </>
            ) : (
              <>
                <Palette className="h-3.5 w-3.5" />
                復習カラー
              </>
            )}
          </button>

          {/* Print / PDF Review Handout */}
          <button
            type="button"
            onClick={handlePrintReviewSheet}
            className="inline-flex items-center gap-1 whitespace-nowrap rounded-xl border border-[#DFD8CA] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#FAF8F4]"
            title="完成マーク・構造マップ・復習メモを印刷またはPDF保存します"
          >
            <Printer className="h-3.5 w-3.5" />
            PDF/印刷
          </button>

          {onRetryNewExam && (
            <button
              type="button"
              onClick={onRetryNewExam}
              className="whitespace-nowrap rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] px-3 py-1.5 text-xs font-bold text-[#3730A3] hover:bg-[#E0E7FF]"
            >
              別の問題に挑戦
            </button>
          )}
        </div>
      </div>

      {/* Main Split Workspace: Document Paper Stage + Live Commentary / Result / Q&A Tutor Dock */}
      <div className="print-sheet-grid grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.45fr)_440px]">
        <div className="min-w-0">
          {stageKind === 'image' && session.pageImages && session.pageImages.length > 0 ? (
            <ImageOverlayStage
              subject={session.subject}
              blocks={session.blocks}
              questions={session.questions}
              pages={session.pageImages}
              steps={steps}
              writingDirection={writingDirection}
              viewMode={viewMode}
              isPlaying={isPlaying}
              hasPlaybackStarted={hasPlaybackStarted}
              playbackSpeed={playbackSpeed}
              getExternalSyncClock={getExternalSyncClock}
              onStepProgressChange={handleStepProgressChange}
              currentStepIndex={currentStepIndex}
              visibleCategories={visibleCategories}
              highlightedAnnotationIds={highlightedAnnotationIds}
              inkMode={inkMode}
              showEyeGaze={showEyeGaze}
              pacePreset={pacePreset}
              pencilTempo={pencilTempo}
              onSelectStep={handleSelectAnnotationStep}
              onUpdateAnnotationBox={handleUpdateAnnotationBox}
              onResetBoxes={handleResetBoxes}
              hasCustomBoxes={hasCustomBoxes}
              onStepGazeComplete={handleStepGazeComplete}
              onActivePageChange={setActiveImagePageIndex}
            />
          ) : (
            <TextDocumentStage
              subject={session.subject}
              title={session.title}
              subtitle={session.subtitle}
              writingDirection={writingDirection}
              blocks={session.blocks}
              questions={session.questions}
              steps={steps}
              viewMode={viewMode}
              isPlaying={isPlaying}
              hasPlaybackStarted={hasPlaybackStarted}
              playbackSpeed={playbackSpeed}
              getExternalSyncClock={getExternalSyncClock}
              onStepProgressChange={handleStepProgressChange}
              currentStepIndex={currentStepIndex}
              visibleCategories={visibleCategories}
              highlightedAnnotationIds={highlightedAnnotationIds}
              inkMode={inkMode}
              showEyeGaze={showEyeGaze}
              pacePreset={pacePreset}
              pencilTempo={pencilTempo}
              userAnswers={session.userAttempt?.answers}
              userScratchMarks={session.userAttempt?.scratchMarks}
              onSelectStep={handleSelectAnnotationStep}
              onStepGazeComplete={handleStepGazeComplete}
            />
          )}
        </div>

        <div
          id="view-mode-panel"
          role={dockTab === 'chat' ? undefined : 'tabpanel'}
          aria-labelledby={dockTab === 'chat' ? undefined : `view-mode-tab-${viewMode}`}
          className="xl:sticky xl:top-20"
        >
          {/* Right Dock Switcher: 実況・解説 vs AI講師に質問（チャット＆音声会話） */}
          <div
            data-testid="dock-switcher"
            className="no-print mb-3 grid grid-cols-2 gap-1 rounded-xl border border-[#DFD8CA] bg-[#EFEAE0] p-1"
          >
            <button
              type="button"
              onClick={() => setDockTab('commentary')}
              aria-pressed={dockTab === 'commentary'}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-shadow ${
                dockTab === 'commentary'
                  ? 'bg-white text-[#1C1E21] shadow-xs'
                  : 'text-[#525866] hover:text-[#1C1E21]'
              }`}
            >
              {viewMode === 'process' ? (
                <>
                  <PlayCircle className="h-3.5 w-3.5 text-[#1C1E21]" />
                  実況
                </>
              ) : (
                <>
                  <Layers className="h-3.5 w-3.5 text-[#1C1E21]" />
                  解説
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => setDockTab('chat')}
              aria-pressed={dockTab === 'chat'}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-shadow ${
                dockTab === 'chat'
                  ? 'bg-[#1C1E21] text-white shadow-xs'
                  : 'text-[#334155] hover:bg-white/60'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              質問
              {chatCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.2 text-[10px] font-extrabold ${
                    dockTab === 'chat' ? 'bg-white/25 text-white' : 'bg-[#E2E8F0] text-[#1C1E21]'
                  }`}
                >
                  {chatCount}
                </span>
              )}
            </button>
          </div>

          {dockTab === 'chat' ? (
            <TutorChatPanel
              session={session}
              currentStepIndex={currentStepIndex}
              activePageIndex={activeImagePageIndex}
              settings={settings}
              health={health}
              onJumpToStep={handleJumpToStepNumber}
              onSwitchViewMode={(mode) => setViewMode(mode)}
              onUpdateChat={handleUpdateChat}
            />
          ) : viewMode === 'process' ? (
            <PlaybackDock
              steps={steps}
              currentStepIndex={currentStepIndex}
              isPlaying={isPlaying}
              hasPlaybackStarted={hasPlaybackStarted}
              isPausedMidStep={isPausedMidStep}
              hasCompletedFinalStep={hasCompletedFinalStep}
              playbackSpeed={playbackSpeed}
              voiceEnabled={voiceEnabled}
              audioTelemetry={audioTelemetry}
              onStepChange={handleStepChange}
              onTogglePlay={handleTogglePlay}
              onSpeedChange={handleSpeedChange}
              onToggleVoice={handleToggleVoice}
              onSwitchToResult={() => setViewMode('result')}
            />
          ) : (
            <ResultSummaryPanel
              readingMap={session.readingMap}
              questions={session.questions}
              steps={steps}
              userAttempt={session.userAttempt}
              studyNotes={session.studyNotes}
              visibleCategories={visibleCategories}
              highlightedAnnotationIds={highlightedAnnotationIds}
              onToggleCategory={handleToggleCategory}
              onHighlightEvidence={(ids) => setHighlightedAnnotationIds(new Set(ids))}
              onJumpToQuestionStep={handleJumpToQuestionStep}
              onAddStudyNote={handleAddStudyNote}
              onDeleteStudyNote={handleDeleteStudyNote}
            />
          )}
        </div>
      </div>
    </div>
  );
};
