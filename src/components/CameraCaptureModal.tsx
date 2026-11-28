import {
  enhanceDocumentDataUrl,
  type DocumentEnhancePreset,
} from '@/lib/imageEnhancer.ts';
import { useDialogFocus } from '@/lib/useDialogFocus.ts';
import type { PageImageData } from '@shared/types.ts';
import {
  AlertCircle,
  Camera,
  Check,
  Loader2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';

interface CameraCaptureModalProps {
  isOpen: boolean;
  maxPages?: number;
  onImportPages: (pages: PageImageData[]) => void;
  onClose: () => void;
}

const MAX_CAPTURE_EDGE = 1600;

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  isOpen,
  maxPages = 6,
  onImportPages,
  onClose,
}) => {
  const dialogRef = useDialogFocus<HTMLDivElement>(isOpen, onClose);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** Invalidated by every stop/restart so a late getUserMedia cannot revive the camera. */
  const cameraRequestRef = useRef(0);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [capturedPages, setCapturedPages] = useState<PageImageData[]>([]);
  const [flashActive, setFlashActive] = useState(false);
  const [enhancePreset, setEnhancePreset] = useState<DocumentEnhancePreset>('scan_color');
  const [autoDeskewAndTrim, setAutoDeskewAndTrim] = useState(true);
  const [rotationDeg, setRotationDeg] = useState(0);
  const [isProcessingShot, setIsProcessingShot] = useState(false);
  const [lastCorrectionInfo, setLastCorrectionInfo] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    cameraRequestRef.current += 1;
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopStream();
      const requestId = cameraRequestRef.current;
      setErrorMsg(null);

      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg(
          'このブラウザはWebカメラ撮影（getUserMedia）に対応していません。画像ファイル選択をご利用ください。',
        );
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: mode },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch {
          // Fallback to default camera when facingMode constraint fails on desktop webcams
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (requestId !== cameraRequestRef.current) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        if (requestId !== cameraRequestRef.current) return;
        setCameraReady(true);
      } catch (err) {
        if (requestId !== cameraRequestRef.current) return;
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('denied') || msg.includes('NotAllowed')) {
          setErrorMsg('カメラへのアクセスが拒否されました。ブラウザのカメラ権限を許可してから再試行してください。');
        } else if (msg.includes('NotFound') || msg.toLowerCase().includes('requested device not found')) {
          setErrorMsg('接続されているWebカメラが見つかりませんでした。カメラの接続を確認するか、ファイルアップロードをご利用ください。');
        } else {
          setErrorMsg('Webカメラを起動できませんでした。他アプリがカメラを使用していないか確認してください。');
        }
      }
    },
    [stopStream],
  );

  // Reset captured pages only when the modal opens/closes (never when switching facingMode!)
  useEffect(() => {
    if (isOpen) {
      setCapturedPages([]);
      setLastCorrectionInfo(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      void startCamera(facingMode);
    } else {
      stopStream();
    }
    return () => stopStream();
  }, [isOpen, facingMode, startCamera, stopStream]);

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !cameraReady || video.videoWidth === 0 || video.videoHeight === 0) return;

    const scale = Math.min(1, MAX_CAPTURE_EDGE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, width, height);
    const rawDataUrl = canvas.toDataURL('image/png');

    setFlashActive(true);
    window.setTimeout(() => setFlashActive(false), 180);

    setIsProcessingShot(true);
    try {
      const enhanced = await enhanceDocumentDataUrl(rawDataUrl, {
        preset: enhancePreset,
        rotationDeg,
        autoDeskew: autoDeskewAndTrim,
        autoTrimMargins: autoDeskewAndTrim,
      });

      const skewText =
        Math.abs(enhanced.detectedSkewDeg) >= 0.5
          ? `傾き自動補正 ${enhanced.detectedSkewDeg > 0 ? '+' : ''}${enhanced.detectedSkewDeg.toFixed(1)}°`
          : '水平OK';
      setLastCorrectionInfo(
        `${skewText} / ${
          enhancePreset === 'scan_bw'
            ? '白黒クリア処理済'
            : enhancePreset === 'scan_color'
              ? '書類スキャン強調済'
              : '標準カラー'
        }`,
      );

      setCapturedPages((prev) => [
        ...prev,
        {
          pageIndex: prev.length,
          dataUrl: enhanced.dataUrl,
          width: enhanced.width,
          height: enhanced.height,
          label: `カメラ撮影_${prev.length + 1}.png`,
        },
      ]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '撮影画像の補正に失敗しました。');
    } finally {
      setIsProcessingShot(false);
    }
  };

  const handleConfirmImport = () => {
    if (capturedPages.length === 0) return;
    stopStream();
    onImportPages(capturedPages);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-[#DFD8CA] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#EFEAE0] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#C92A2A]">
              <Camera className="h-4 w-4" />
            </span>
            <div>
              <h2 id="camera-modal-title" className="text-sm font-bold text-[#1C1E21]">
                Webカメラで問題用紙を撮影
              </h2>
              <p className="text-[11px] text-[#5B677A]">
                複数ページの連続撮影にも対応しています（最大6枚）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#EFEAE0]"
              title="背面カメラ / 前面カメラを切り替え"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              カメラ切替
            </button>
            <button
              type="button"
              onClick={() => {
                stopStream();
                onClose();
              }}
              className="rounded-lg p-1.5 text-[#5B677A] hover:bg-[#F1F5F9]"
              aria-label="カメラ画面を閉じる"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Viewfinder */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="relative overflow-hidden rounded-2xl border border-[#2B2F36] bg-[#111317] aspect-video">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full object-contain ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
            />

            {/* Document Alignment Frame Guides */}
            {cameraReady && (
              <div className="pointer-events-none absolute inset-4 rounded-xl border border-white/25">
                <span className="absolute -left-0.5 -top-0.5 h-6 w-6 rounded-tl-lg border-l-3 border-t-3 border-[#FBBF24]" />
                <span className="absolute -right-0.5 -top-0.5 h-6 w-6 rounded-tr-lg border-r-3 border-t-3 border-[#FBBF24]" />
                <span className="absolute -bottom-0.5 -left-0.5 h-6 w-6 rounded-bl-lg border-b-3 border-l-3 border-[#FBBF24]" />
                <span className="absolute -bottom-0.5 -right-0.5 h-6 w-6 rounded-br-lg border-b-3 border-r-3 border-[#FBBF24]" />
                <span className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-[11px] font-medium text-white/90">
                  文字がはっきり読める距離で問題用紙を枠内に合わせてください
                </span>
              </div>
            )}

            {/* Shutter Flash */}
            {flashActive && (
              <div className="pointer-events-none absolute inset-0 bg-white/80 transition-opacity" />
            )}

            {/* Loading or Error overlay */}
            {!cameraReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white">
                {errorMsg ? (
                  <div role="alert" className="flex flex-col items-center">
                    <AlertCircle className="h-9 w-9 text-[#FCA5A5]" />
                    <p className="mt-3 max-w-md text-xs leading-relaxed text-white/90">
                      {errorMsg}
                    </p>
                    <button
                      type="button"
                      onClick={() => void startCamera(facingMode)}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-bold text-[#1C1E21] hover:bg-[#F1F5F9]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      カメラを再試行
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-white/75">Webカメラを起動しています...</p>
                )}
              </div>
            )}
          </div>

          {cameraReady && errorMsg && (
            <div role="alert" className="mt-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#991B1B]">
              {errorMsg}
            </div>
          )}

          {/* Document Scan Optimization Controls */}
          <div className="mt-4 rounded-2xl border border-[#EFEAE0] bg-[#FAF8F4] p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-[#1C1E21]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#1D4ED8]" />
                撮影画像の自動傾き補正・コントラスト最適化
              </span>
              {lastCorrectionInfo && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[10px] font-bold text-[#065F46]">
                  <Sparkles className="h-3 w-3" />
                  {lastCorrectionInfo}
                </span>
              )}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'scan_color', label: '書類スキャン強調（推奨）' },
                  { id: 'scan_bw', label: '白黒クリア（OCR特化）' },
                  { id: 'original', label: '標準カラー' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEnhancePreset(opt.id)}
                  aria-pressed={enhancePreset === opt.id}
                  className={`rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                    enhancePreset === opt.id
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1E40AF]'
                      : 'border-[#DFD8CA] bg-white text-[#525866] hover:bg-[#F1ECE2]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}

              <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[#334155]">
                <input
                  type="checkbox"
                  checked={autoDeskewAndTrim}
                  onChange={(e) => setAutoDeskewAndTrim(e.target.checked)}
                  className="accent-[#1D4ED8]"
                />
                自動傾き補正＆余白トリミング
              </label>

              <button
                type="button"
                onClick={() => setRotationDeg((d) => (d + 90) % 360)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DFD8CA] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#334155] hover:bg-[#F1ECE2]"
                title="撮影画像を90度回転"
              >
                <RotateCw className="h-3 w-3" />
                90°回転 ({rotationDeg}°)
              </button>
            </div>
          </div>

          {/* Shutter Action Row */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[#525866]">
              撮影済み: <strong className="text-[#1C1E21]">{capturedPages.length} / {maxPages}枚</strong>
            </span>
            <button
              type="button"
              onClick={() => void handleCapture()}
              disabled={!cameraReady || isProcessingShot || capturedPages.length >= maxPages}
              className="inline-flex items-center gap-2 rounded-full bg-[#C92A2A] px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#B91C1C] disabled:opacity-40"
            >
              {isProcessingShot ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  傾き・コントラスト最適化中...
                </>
              ) : (
                <>
                  <Camera className="h-4 w-4" />
                  シャッターを切る（撮影）
                </>
              )}
            </button>
          </div>

          {/* Captured Thumbnails Strip */}
          {capturedPages.length > 0 && (
            <div className="mt-4 rounded-2xl border border-[#EFEAE0] bg-[#FAF8F4] p-3">
              <p className="mb-2 text-[11px] font-bold text-[#525866]">撮影済みページ</p>
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
                {capturedPages.map((p, idx) => (
                  <div
                    key={`${p.label}-${idx}`}
                    className="relative overflow-hidden rounded-xl border border-[#DFD8CA] bg-white"
                  >
                    <img
                      src={p.dataUrl}
                      alt={p.label}
                      className="h-24 w-full object-cover"
                    />
                    <div className="flex items-center justify-between px-1.5 py-1 text-[10px] font-bold text-[#334155]">
                      <span>P.{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCapturedPages((prev) =>
                            prev
                              .filter((_, i) => i !== idx)
                              .map((item, nIdx) => ({ ...item, pageIndex: nIdx })),
                          )
                        }
                        className="rounded p-0.5 text-[#5B677A] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                        aria-label={`撮影ページ${idx + 1}を削除`}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#EFEAE0] bg-[#FAF8F4] px-5 py-3">
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            className="rounded-xl border border-[#DFD8CA] bg-white px-4 py-2 text-xs font-semibold text-[#525866] hover:bg-[#F1ECE2]"
          >
            キャンセル
          </button>
          <button
            type="button"
            disabled={capturedPages.length === 0}
            onClick={handleConfirmImport}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1E21] px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#334155] disabled:opacity-40"
          >
            <Check className="h-4 w-4" />
            撮影した {capturedPages.length} 枚を取り込む
          </button>
        </div>
      </div>
    </div>
  );
};
