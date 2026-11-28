import { buildStepBulletPoints } from '@/lib/stepBullets.ts';
import type { CommentaryStep } from '@shared/types.ts';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useMemo } from 'react';

export interface PlaybackAudioTelemetry {
  phase: 'idle' | 'loading' | 'playing' | 'done';
  engine?: string;
  audioCtxState?: string;
  durationSec?: number;
  offsetSec?: number;
  bufferRms?: number;
  rate: number;
}

interface PlaybackDockProps {
  steps: CommentaryStep[];
  currentStepIndex: number;
  isPlaying: boolean;
  hasPlaybackStarted?: boolean;
  isPausedMidStep?: boolean;
  hasCompletedFinalStep?: boolean;
  playbackSpeed: number;
  voiceEnabled: boolean;
  audioTelemetry?: PlaybackAudioTelemetry;
  onStepChange: (index: number) => void;
  onTogglePlay: () => void;
  onSpeedChange: (speed: number) => void;
  onToggleVoice: () => void;
  onSwitchToResult: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.5, 2];

export const PlaybackDock: React.FC<PlaybackDockProps> = ({
  steps,
  currentStepIndex,
  isPlaying,
  hasPlaybackStarted = false,
  isPausedMidStep = false,
  hasCompletedFinalStep = false,
  playbackSpeed,
  voiceEnabled,
  audioTelemetry,
  onStepChange,
  onTogglePlay,
  onSpeedChange,
  onToggleVoice,
  onSwitchToResult,
}) => {
  const step = steps[currentStepIndex];
  const bullets = useMemo(() => (step ? buildStepBulletPoints(step) : []), [step]);

  if (!step) {
    return (
      <div className="rounded-2xl border border-[#E5DFD3] bg-white p-6 text-center text-sm text-[#5B677A]">
        実況ステップがありません。
      </div>
    );
  }

  return (
    <aside
      aria-label="AI読解実況パネル"
      className="flex flex-col gap-3"
    >
      {/* Single Clean Card Focused Purely on Concise Step Key Points */}
      <div className="rounded-2xl border border-[#DFD8CA] bg-white p-5 shadow-sm">
        {!hasPlaybackStarted && !isPlaying ? (
          <div
            className="rounded-xl border border-[#EFEAE0] bg-[#FAF8F3] p-5 text-center text-sm text-[#334155]"
            aria-live="polite"
          >
            <p className="font-bold text-[#14171C]">待機中</p>
            <p className="mt-1 text-xs text-[#5B677A]">
              「実況再生」を押すと開始します。
            </p>
          </div>
        ) : (
          <>
            {/* Minimal Step Number + Title */}
            <div className="flex items-center gap-2">
              <span className="shrink-0 rounded-md bg-[#1C1E21] px-2 py-0.5 text-xs font-bold text-white">
                {step.stepNumber} / {steps.length}
              </span>
              <h3 className="text-sm font-bold leading-snug text-[#1C1E21] sm:text-base">
                {step.title}
              </h3>
            </div>

            {/* Concise Bullet-Point Step Notes (distinct from spoken narration) */}
            <div
              className="mt-3.5 rounded-xl border border-[#EFEAE0] bg-[#FAF8F3] p-4"
              aria-live="polite"
              data-testid="step-bullet-list"
            >
              <ul className="space-y-2 text-[13.5px] leading-snug text-[#14171C]">
                {bullets.map((item, idx) => (
                  <li key={`${step.id}_b_${idx}`} className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex min-w-[22px] shrink-0 items-center justify-center rounded bg-[#EFEAE0] px-1 py-0.5 text-[11px] font-bold text-[#1C1E21]">
                      {item.symbol}
                    </span>
                    <span className="min-w-0 flex-1">{item.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}

        {/* Minimal Step Progress Bars */}
        <div className="mt-4 flex items-center gap-1">
          {steps.map((s, idx) => {
            const isPast = idx < currentStepIndex;
            const isCurrent = idx === currentStepIndex;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onStepChange(idx)}
                title={`STEP ${s.stepNumber}: ${s.title}`}
                aria-label={`ステップ${s.stepNumber}: ${s.title}`}
                aria-current={isCurrent ? 'step' : undefined}
                className="step-progress-segment flex-1 py-1.5 focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
              >
                <span
                  className="block h-2 w-full rounded-full transition-all"
                  style={{
                    backgroundColor: isCurrent ? '#14171C' : isPast ? '#64748B' : '#E2E8F0',
                    transform: isCurrent ? 'scaleY(1.35)' : 'scaleY(1)',
                  }}
                />
              </button>
            );
          })}
        </div>

        {/* Clean Transport Controls */}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onStepChange(0)}
              disabled={currentStepIndex === 0}
              className="rounded-lg border border-[#E5DFD3] p-2 text-[#334155] hover:bg-[#F6F3EC] disabled:opacity-35"
              aria-label="最初のステップへ"
              title="最初へ"
            >
              <SkipBack className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onStepChange(Math.max(0, currentStepIndex - 1))}
              disabled={currentStepIndex === 0}
              className="rounded-lg border border-[#E5DFD3] p-2 text-[#334155] hover:bg-[#F6F3EC] disabled:opacity-35"
              aria-label="前のステップへ (左矢印)"
              title="前へ (←)"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onTogglePlay}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1E21] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#334155]"
              aria-label={`${isPlaying ? '一時停止' : isPausedMidStep ? '再開' : hasCompletedFinalStep ? '最初から再生' : '実況再生'} (Space)`}
            >
              {isPlaying ? (
                <>
                  <Pause className="h-4 w-4" />
                  一時停止
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  {isPausedMidStep
                    ? '再開'
                    : hasCompletedFinalStep
                      ? '最初から再生'
                      : '実況再生'}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => onStepChange(Math.min(steps.length - 1, currentStepIndex + 1))}
              disabled={currentStepIndex >= steps.length - 1}
              className="rounded-lg border border-[#E5DFD3] p-2 text-[#334155] hover:bg-[#F6F3EC] disabled:opacity-35"
              aria-label="次のステップへ (右矢印)"
              title="次へ (→)"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onStepChange(steps.length - 1)}
              disabled={currentStepIndex >= steps.length - 1}
              className="rounded-lg border border-[#E5DFD3] p-2 text-[#334155] hover:bg-[#F6F3EC] disabled:opacity-35"
              aria-label="最後のステップへ"
              title="最後へ"
            >
              <SkipForward className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleVoice}
              data-testid="voice-toggle-button"
              data-audio-phase={audioTelemetry?.phase ?? 'idle'}
              data-audio-engine={audioTelemetry?.engine ?? ''}
              data-audio-ctx={audioTelemetry?.audioCtxState ?? ''}
              data-audio-duration={
                typeof audioTelemetry?.durationSec === 'number'
                  ? audioTelemetry.durationSec.toFixed(2)
                  : ''
              }
              data-audio-offset={
                typeof audioTelemetry?.offsetSec === 'number'
                  ? audioTelemetry.offsetSec.toFixed(2)
                  : ''
              }
              data-audio-rms={
                typeof audioTelemetry?.bufferRms === 'number'
                  ? audioTelemetry.bufferRms.toFixed(4)
                  : ''
              }
              data-audio-rate={(audioTelemetry?.rate ?? playbackSpeed).toString()}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                voiceEnabled
                  ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                  : 'border-[#E5DFD3] bg-white text-[#525866] hover:bg-[#F6F3EC]'
              }`}
              aria-pressed={voiceEnabled}
              title="実況の音声読み上げを切り替え"
            >
              {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              {voiceEnabled ? '音声 ON' : '音声 OFF'}
            </button>

            <div className="flex items-center rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] p-0.5">
              {SPEED_OPTIONS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => onSpeedChange(spd)}
                  aria-pressed={playbackSpeed === spd}
                  aria-label={`再生速度 ${spd}x`}
                  className={`rounded-md px-1.5 py-1 text-[11px] font-bold transition ${
                    playbackSpeed === spd
                      ? 'bg-white text-[#1C1E21] shadow-xs'
                      : 'text-[#5B677A] hover:text-[#1C1E21]'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        </div>

        {hasCompletedFinalStep && !isPlaying && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#DFD8CA] bg-[#FAF8F3] px-3 py-2">
            <span className="text-xs font-semibold text-[#334155]">
              全ステップの実況が完了しました
            </span>
            <button
              type="button"
              onClick={onSwitchToResult}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C1E21] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#334155]"
            >
              <Layers className="h-3.5 w-3.5" />
              結果・解説を見る
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
