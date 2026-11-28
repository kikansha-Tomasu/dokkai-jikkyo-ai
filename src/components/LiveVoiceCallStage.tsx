import type { LiveConnectionState } from '@/lib/geminiLiveClient.ts';
import {
  Camera,
  CameraOff,
  Check,
  FileImage,
  Hand,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Sparkles,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';

interface LiveVoiceCallStageProps {
  mode: 'gemini_live' | 'local_live';
  modelLabel: string;
  connectionState: LiveConnectionState;
  isMuted: boolean;
  micLevel: number;
  aiLevel: number;
  userInterim: string;
  aiInterim: string;
  hasPaperSnapshot: boolean;
  isCapturingSpeech?: boolean;
  liveNotice?: string | null;
  onToggleMute: () => void;
  onInterrupt: () => void;
  onHangUp: () => void;
  onSendVideoFrame: (jpegBase64: string) => void;
  onSendPaperSnapshot: () => void;
  onFlushUtterance?: () => void;
}

const BAR_WEIGHTS = [0.45, 0.72, 0.95, 1.0, 0.88, 0.66, 0.42];
const MAX_LIVE_VIDEO_EDGE = 768;

export const LiveVoiceCallStage: React.FC<LiveVoiceCallStageProps> = ({
  mode,
  modelLabel,
  connectionState,
  isMuted,
  micLevel,
  aiLevel,
  userInterim,
  aiInterim,
  hasPaperSnapshot,
  isCapturingSpeech = false,
  liveNotice = null,
  onToggleMute,
  onInterrupt,
  onHangUp,
  onSendVideoFrame,
  onSendPaperSnapshot,
  onFlushUtterance,
}) => {
  const [elapsed, setElapsed] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);
  const [sentSnapshotToast, setSentSnapshotToast] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const frameIntervalRef = useRef<number | null>(null);
  /** A pending getUserMedia must not activate the camera after hang-up. */
  const cameraRequestRef = useRef(0);

  useEffect(() => {
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  const stopLiveCamera = useCallback(() => {
    cameraRequestRef.current += 1;
    if (frameIntervalRef.current !== null) {
      window.clearInterval(frameIntervalRef.current);
      frameIntervalRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOn(false);
  }, []);

  useEffect(() => {
    return () => stopLiveCamera();
  }, [stopLiveCamera]);

  const captureVideoFrame = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    const scale = Math.min(1, MAX_LIVE_VIDEO_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);
    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.72);
    onSendVideoFrame(jpegDataUrl);
  }, [onSendVideoFrame]);

  const handleToggleCamera = async () => {
    setCameraNotice(null);
    if (cameraOn) {
      stopLiveCamera();
      return;
    }
    stopLiveCamera();
    const requestId = cameraRequestRef.current;

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraNotice('このブラウザはカメラ共有に対応していません。');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      if (requestId !== cameraRequestRef.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      streamRef.current = stream;
      setCameraOn(true);

      // Stream 1 FPS JPEG frames cleanly over Gemini Live `video` channel
      frameIntervalRef.current = window.setInterval(captureVideoFrame, 1000);
    } catch {
      if (requestId !== cameraRequestRef.current) return;
      setCameraNotice('カメラを起動できませんでした（未接続または権限未許可）。');
      stopLiveCamera();
    }
  };

  // Attach active camera stream reliably once <video> mounts
  useEffect(() => {
    if (!cameraOn || !videoRef.current || !streamRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => undefined);
  }, [cameraOn]);

  const handleSnapPaper = () => {
    onSendPaperSnapshot();
    setSentSnapshotToast(true);
    window.setTimeout(() => setSentSnapshotToast(false), 1800);
  };

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  const isSpeaking = connectionState === 'speaking';
  const isConnecting = connectionState === 'connecting';
  const isThinking = connectionState === 'thinking';
  const activeEnergy = isSpeaking
    ? Math.max(0.24, aiLevel)
    : isMuted
      ? 0.04
      : Math.max(isCapturingSpeech ? 0.32 : 0.08, micLevel);

  const statusText = isConnecting
    ? mode === 'gemini_live'
      ? 'Gemini Live へ接続中...'
      : 'ローカルライブ通話を準備中...'
    : isSpeaking
      ? 'AI講師が回答中（声で割り込み可）'
      : isThinking
        ? 'AI講師が根拠を確認中...'
        : isMuted
          ? 'マイクはミュート中です'
          : isCapturingSpeech
            ? '聞き取り中 — 話し終えると自動応答します'
            : '双方向通話中 — そのまま話しかけてください';

  return (
    <div
      role="region"
      aria-label="リアルタイム音声通話パネル"
      className="mx-3 mt-3 rounded-2xl border border-[#2D333D] bg-gradient-to-br from-[#181B20] via-[#1F242D] to-[#161920] p-3.5 text-white shadow-md"
    >
      {/* Top Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#065F46]/60 px-2.5 py-0.5 text-[10px] font-bold text-[#6EE7B7] ring-1 ring-[#10B981]/40">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#34D399]" />
            LIVE
          </span>
          <span className="text-[11px] font-bold text-white/90">
            {modelLabel}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-white/65">
          <span className="inline-flex items-center gap-1" title="エコー防止のためイヤホン推奨">
            <Headphones className="h-3 w-3" />
            <span className="hidden sm:inline">イヤホン推奨</span>
          </span>
          <span className="font-mono font-semibold text-white/85">
            {mm}:{ss}
          </span>
        </div>
      </div>

      {/* Reactive Dual Waveform + Status + Optional PiP Camera Preview */}
      <div className="mt-2.5 flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2">
        <div className="flex h-8 w-14 shrink-0 items-center justify-center gap-1" aria-hidden="true">
          {isConnecting ? (
            <Loader2 className="h-5 w-5 animate-spin text-[#60A5FA]" />
          ) : (
            BAR_WEIGHTS.map((w, idx) => {
              const barHeight = Math.max(4, Math.round(6 + activeEnergy * w * 22));
              return (
                <span
                  key={idx}
                  className="w-1.5 rounded-full transition-all duration-100"
                  style={{
                    height: `${barHeight}px`,
                    backgroundColor: isSpeaking
                      ? '#60A5FA'
                      : isThinking
                        ? '#FBBF24'
                        : isMuted
                          ? '#64748B'
                          : '#34D399',
                  }}
                />
              );
            })
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div
            role="status"
            aria-live="polite"
            className="flex items-start gap-1.5 text-[11px] font-bold leading-snug text-white"
          >
            {isSpeaking ? (
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
            ) : (
              <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#34D399]" />
            )}
            <span>{statusText}</span>
          </div>

          {(userInterim || aiInterim) && (
            <p aria-live="off" className="mt-1 line-clamp-2 text-[11px] leading-snug text-white/80">
              {aiInterim ? `講師: ${aiInterim}` : `あなた: ${userInterim}`}
            </p>
          )}
        </div>

        {cameraOn && (
          <div className="relative h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-white/25 bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            <span className="absolute bottom-0.5 right-0.5 rounded bg-black/70 px-1 text-[8px] font-bold text-[#6EE7B7]">
              1fps
            </span>
          </div>
        )}
      </div>

      {liveNotice && (
        <p role="status" className="mt-2 rounded-lg bg-white/10 px-2.5 py-1 text-[10px] text-white/80">
          {liveNotice}
        </p>
      )}

      {cameraNotice && (
        <p role="alert" className="mt-2 rounded-lg bg-[#7F1D1D]/50 px-2.5 py-1 text-[10px] text-[#FECACA]">
          {cameraNotice}
        </p>
      )}

      {/* Controls: Mic Mute / Flush Speech / Camera (Gemini Live) / Paper Snapshot / Barge-in / Hang up */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleMute}
            disabled={isConnecting}
            aria-label="マイクをミュート"
            aria-pressed={isMuted}
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition ${
              isMuted
                ? 'bg-[#F59E0B] text-[#1C1E21]'
                : 'bg-white/12 text-white hover:bg-white/20'
            }`}
          >
            {isMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            ミュート
          </button>

          {mode === 'local_live' && isCapturingSpeech && onFlushUtterance && (
            <button
              type="button"
              onClick={onFlushUtterance}
              className="inline-flex items-center gap-1 rounded-xl bg-[#10B981] px-2.5 py-1.5 text-[11px] font-bold text-[#052E16] transition hover:bg-[#34D399]"
            >
              <Check className="h-3.5 w-3.5" />
              話し終えた
            </button>
          )}

          {/* Live Camera Video Sharing (Gemini Live WebSocket only) */}
          {mode === 'gemini_live' && (
            <button
              type="button"
              onClick={() => void handleToggleCamera()}
              disabled={isConnecting}
              aria-pressed={cameraOn}
              className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-[11px] font-bold transition ${
                cameraOn
                  ? 'bg-[#2563EB] text-white'
                  : 'bg-white/12 text-white hover:bg-white/20'
              }`}
              title="手元の問題集やノートをWebカメラで共有しながら通話します"
            >
              {cameraOn ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
              カメラ共有
            </button>
          )}

          {/* Send Current Exam Paper Snapshot (Gemini Live multimodal only) */}
          {mode === 'gemini_live' && hasPaperSnapshot && (
            <button
              type="button"
              onClick={handleSnapPaper}
              disabled={isConnecting}
              className="inline-flex items-center gap-1 rounded-xl bg-white/12 px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-white/20"
              title="表示中の問題用紙画像をAI講師へスナップショット送信します"
            >
              {sentSnapshotToast ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#34D399]" /> 送信済
                </>
              ) : (
                <>
                  <FileImage className="h-3.5 w-3.5" /> 紙面共有
                </>
              )}
            </button>
          )}

          {isSpeaking && (
            <button
              type="button"
              onClick={onInterrupt}
              className="inline-flex items-center gap-1 rounded-xl bg-[#2563EB] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#3B82F6]"
            >
              <Hand className="h-3.5 w-3.5" />
              割り込む
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            stopLiveCamera();
            onHangUp();
          }}
          className="inline-flex items-center gap-1 rounded-xl bg-[#DC2626] px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#B91C1C]"
        >
          <PhoneOff className="h-3.5 w-3.5" />
          終了
        </button>
      </div>
    </div>
  );
};
