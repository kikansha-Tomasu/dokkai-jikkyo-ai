import { CameraCaptureModal } from '@/components/CameraCaptureModal.tsx';
import {
  analyzeExamRequest,
  checkServerHealth,
  formatApiError,
  type ServerHealth,
} from '@/lib/api.ts';
import { isDemoOnlyStaticHost } from '@/lib/environment.ts';
import { enhanceDocumentDataUrl } from '@/lib/imageEnhancer.ts';
import { renderImageFile } from '@/lib/imagePageRenderer.ts';
import { createSampleExamImageSession } from '@/lib/sampleExamImage.ts';
import { SUBJECT_META } from '@shared/techniques.ts';
import type { AppSettings, ExamSession, PageImageData, Subject } from '@shared/types.ts';
import {
  AlertCircle,
  Camera,
  FileImage,
  FileText,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

interface UploadWorkspaceProps {
  settings: AppSettings;
  health: ServerHealth;
  onSessionReady: (session: ExamSession) => void;
  onOpenSettings: () => void;
}

const SUBJECT_CHOICES: Array<{ id: Subject | 'auto'; label: string }> = [
  { id: 'auto', label: '自動判定' },
  { id: 'modern_jp', label: '現代文' },
  { id: 'classical_jp', label: '古文' },
  { id: 'kanbun', label: '漢文' },
  { id: 'english', label: '英語' },
];

const FOUR_SUBJECTS: Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];

export const UploadWorkspace: React.FC<UploadWorkspaceProps> = ({
  settings,
  health,
  onSessionReady,
  onOpenSettings,
}) => {
  const [subjectHint, setSubjectHint] = useState<Subject | 'auto'>('auto');
  const [inputMode, setInputMode] = useState<'file' | 'text'>('file');
  const [pages, setPages] = useState<PageImageData[]>([]);
  const [rawText, setRawText] = useState('');
  const [focusNote, setFocusNote] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isRenderingFiles, setIsRenderingFiles] = useState(false);
  const [isEnhancingPages, setIsEnhancingPages] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [queuedJobs, setQueuedJobs] = useState(0);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isValidationError, setIsValidationError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queueTimerRef = useRef<number | null>(null);
  const analysisCancelledRef = useRef(false);

  useEffect(
    () => () => {
      analysisCancelledRef.current = true;
      if (queueTimerRef.current !== null) window.clearInterval(queueTimerRef.current);
    },
    [],
  );

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setErrorMsg(null);
    setIsValidationError(false);
    setIsRenderingFiles(true);
    try {
      const remainingSlots = Math.max(0, 6 - pages.length);
      if (remainingSlots === 0) {
        setIsValidationError(true);
        setErrorMsg('ページ数は最大6ページまでです。不要なページを削除してから追加してください。');
        return;
      }
      const rendered: PageImageData[] = [];
      let truncated = false;
      for (const file of files) {
        if (rendered.length >= remainingSlots) {
          truncated = true;
          break;
        }
        if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          // PDF.js is large; load it only when a PDF is actually selected.
          const { pdfFileToPageImages } = await import('@/lib/pdfRenderer.ts');
          const pdfPages = await pdfFileToPageImages(file, rendered.length);
          if (pdfPages.length > remainingSlots - rendered.length) {
            truncated = true;
          }
          rendered.push(...pdfPages.slice(0, remainingSlots - rendered.length));
        } else if (file.type.startsWith('image/')) {
          rendered.push(await renderImageFile(file, rendered.length));
        }
      }
      if (rendered.length === 0) {
        setIsValidationError(true);
        setErrorMsg('PNG・JPG・WebP画像またはPDFファイルを選択してください。');
      } else {
        setPages((prev) =>
          [...prev, ...rendered].slice(0, 6).map((p, idx) => ({ ...p, pageIndex: idx })),
        );
        if (truncated) {
          setIsValidationError(true);
          setErrorMsg('最大6ページまでのため、7ページ目以降は省略されました。');
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.trim() : '';
      setIsValidationError(true);
      setErrorMsg(
        msg && /[ぁ-んァ-ン一-龯]/.test(msg)
          ? msg
          : 'ファイルの読み込みに失敗しました。ページを再読み込みして再度お試しください。',
      );
    } finally {
      setIsRenderingFiles(false);
    }
  };

  const handleAnalyze = async () => {
    setErrorMsg(null);
    setIsValidationError(false);
    if (inputMode === 'file' && pages.length === 0) {
      setIsValidationError(true);
      setErrorMsg('まず試験問題の画像またはPDFを追加してください。');
      return;
    }
    if (inputMode === 'text' && rawText.trim().length < 20) {
      setIsValidationError(true);
      setErrorMsg('本文や設問のテキストを20文字以上入力してください。');
      return;
    }

    analysisCancelledRef.current = false;
    setIsAnalyzing(true);
    const pollQueue = () => {
      void checkServerHealth().then((h) => {
        if (!analysisCancelledRef.current) setQueuedJobs(h.localLlmQueued ?? 0);
      });
    };
    pollQueue();
    if (queueTimerRef.current !== null) window.clearInterval(queueTimerRef.current);
    queueTimerRef.current = window.setInterval(pollQueue, 3000);
    try {
      const { session, usedDemoFallback } = await analyzeExamRequest({
        settings,
        health,
        subjectHint,
        pageImages: inputMode === 'file' ? pages : undefined,
        rawText: inputMode === 'text' ? rawText : undefined,
        userFocusNote: focusNote.trim() || undefined,
      });
      if (usedDemoFallback && !settings.preferDemoMode && !isDemoOnlyStaticHost) {
        if (analysisCancelledRef.current) return;
        const missingGeminiKey =
          settings.aiProvider === 'gemini' && !settings.apiKey.trim() && !health.hasServerApiKey;
        setErrorMsg(
          missingGeminiKey
            ? 'Gemini APIキーが未設定です。AI設定からAPIキーを入力するか、ローカルAIに切り替えてください。'
            : 'サーバーに接続できないため解析できませんでした。バックエンドの起動を確認するか、AI設定でデモモードを明示してください。',
        );
        return;
      }
      if (analysisCancelledRef.current) return;
      onSessionReady(session);
    } catch (err) {
      if (analysisCancelledRef.current) return;
      setErrorMsg(formatApiError(err));
    } finally {
      if (queueTimerRef.current !== null) {
        window.clearInterval(queueTimerRef.current);
        queueTimerRef.current = null;
      }
      if (!analysisCancelledRef.current) {
        setQueuedJobs(0);
        setIsAnalyzing(false);
      }
    }
  };

  const handleEnhanceAllPages = async () => {
    if (pages.length === 0 || isEnhancingPages) return;
    setErrorMsg(null);
    setIsValidationError(false);
    setIsEnhancingPages(true);
    try {
      const updated: PageImageData[] = [];
      for (const p of pages) {
        const res = await enhanceDocumentDataUrl(p.dataUrl, {
          preset: 'scan_color',
          rotationDeg: 0,
          autoDeskew: true,
          autoTrimMargins: true,
        });
        if (analysisCancelledRef.current) return;
        updated.push({
          ...p,
          dataUrl: res.dataUrl,
          width: res.width,
          height: res.height,
        });
      }
      if (!analysisCancelledRef.current) {
        setPages(updated);
      }
    } catch (err) {
      if (!analysisCancelledRef.current) {
        setErrorMsg(formatApiError(err));
      }
    } finally {
      if (!analysisCancelledRef.current) {
        setIsEnhancingPages(false);
      }
    }
  };

  const handleLaunchSampleImage = (subj: Subject) => {
    const sampleSession = createSampleExamImageSession(subj);
    onSessionReady(sampleSession);
  };

  return (
    <div className="mx-auto max-w-[1160px] px-4 pb-16 pt-6 sm:px-6">
      <h1 className="sr-only">読解実況 — 問題取り込み</h1>
      {/* Keep progress outside aria-busy so it is announced while work runs.
          Errors are announced once by the visible role="alert" banner below. */}
      <p role="status" aria-live="polite" className="sr-only">
        {isRenderingFiles
          ? '画像を読み込み中です。'
          : isEnhancingPages
            ? '画像を補正中です。'
            : isAnalyzing
              ? isDemoOnlyStaticHost
                ? 'サンプル問題を読み込み中です（実際の解析ではありません）。'
                : 'AIが問題を解析中です。'
              : ''}
      </p>
      {/* Main Upload / Input Card */}
      <section
        className="rounded-3xl border border-[#DFD8CA] bg-white p-6 shadow-sm sm:p-7"
        aria-busy={isAnalyzing || isRenderingFiles || isEnhancingPages}
      >
        {/* Step 1: Subject Selector */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFEAE0] pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[#525866]">科目：</span>
            {SUBJECT_CHOICES.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={subjectHint === opt.id}
                onClick={() => setSubjectHint(opt.id)}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                  subjectHint === opt.id
                    ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                    : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#475569] hover:bg-[#F1ECE2]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Input Mode Switch */}
          <div className="inline-flex rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-1">
            <button
              type="button"
              aria-pressed={inputMode === 'file'}
              onClick={() => setInputMode('file')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                inputMode === 'file'
                  ? 'bg-white text-[#1C1E21] shadow-xs'
                  : 'text-[#5B677A] hover:text-[#1C1E21]'
              }`}
            >
              <FileImage className="h-3.5 w-3.5" />
              画像・PDF
            </button>
            <button
              type="button"
              aria-pressed={inputMode === 'text'}
              onClick={() => setInputMode('text')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                inputMode === 'text'
                  ? 'bg-white text-[#1C1E21] shadow-xs'
                  : 'text-[#5B677A] hover:text-[#1C1E21]'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              テキスト入力
            </button>
          </div>
        </div>

        {/* Step 2: File Dropzone or Textarea */}
        <div className="mt-5">
          {inputMode === 'file' ? (
            <div>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                    setIsDragging(false);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (!isEnhancingPages) {
                    handleFiles(e.dataTransfer.files);
                  }
                }}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition ${
                  isDragging
                    ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                    : 'border-[#D8D0C1] bg-[#FAF8F3] hover:border-[#94A3B8] hover:bg-[#F5F1E8]'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,application/pdf,.pdf"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                {isRenderingFiles ? (
                  <>
                    <Loader2 className="h-9 w-9 animate-spin text-[#1D4ED8]" />
                    <p className="mt-3 text-sm font-bold text-[#1C1E21]">
                      PDF・画像を高解像度ページへ変換しています...
                    </p>
                  </>
                ) : (
                  <>
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#E5DFD3] bg-white shadow-xs">
                      <UploadCloud className="h-5 w-5 text-[#1C1E21]" />
                    </span>
                    <p className="mt-2.5 text-sm font-bold text-[#1C1E21]">
                      画像・PDFをドロップ
                    </p>
                    <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isEnhancingPages || pages.length >= 6}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1C1E21] px-4 py-2 text-xs font-bold text-white shadow-2xs transition hover:bg-[#334155] disabled:opacity-45"
                      >
                        <FileImage className="h-4 w-4" />
                        画像・PDFを選択
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsCameraOpen(true)}
                        disabled={isEnhancingPages || pages.length >= 6}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#DFD8CA] bg-white px-4 py-2 text-xs font-bold text-[#1C1E21] shadow-2xs transition hover:border-[#1C1E21] disabled:opacity-45"
                      >
                        <Camera className="h-4 w-4" />
                        カメラ撮影
                      </button>
                    </div>
                  </>
                )}
              </div>

              {/* Uploaded Pages Preview Strip */}
              {pages.length > 0 && (
                <div className="mt-4">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[#334155]">
                      取り込み済みページ（{pages.length}枚）
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => void handleEnhanceAllPages()}
                        disabled={isEnhancingPages}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-[11px] font-bold text-[#1E40AF] hover:bg-[#DBEAFE] disabled:opacity-50"
                      >
                        {isEnhancingPages ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        傾き・コントラスト最適化
                      </button>
                      <button
                        type="button"
                        onClick={() => setPages([])}
                        disabled={isEnhancingPages}
                        className="text-[#B91C1C] hover:underline disabled:opacity-45"
                      >
                        すべてクリア
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
                    {pages.map((p, idx) => (
                      <div
                        key={`${p.label}-${idx}`}
                        className="group relative overflow-hidden rounded-xl border border-[#DFD8CA] bg-[#FAF8F3]"
                      >
                        <img
                          src={p.dataUrl}
                          alt={p.label || `Page ${idx + 1}`}
                          className="h-32 w-full object-cover object-top"
                        />
                        <div className="flex items-center justify-between bg-white/95 px-2 py-1 text-[10px] font-semibold text-[#334155]">
                          <span className="truncate">P.{idx + 1}</span>
                          <button
                            type="button"
                            disabled={isEnhancingPages}
                            onClick={(e) => {
                              e.stopPropagation();
                              setPages((prev) =>
                                prev
                                  .filter((_, i) => i !== idx)
                                  .map((item, nIdx) => ({ ...item, pageIndex: nIdx })),
                              );
                            }}
                            className="rounded p-0.5 text-[#5B677A] hover:bg-[#FEE2E2] hover:text-[#B91C1C] disabled:opacity-40"
                            aria-label={`ページ${idx + 1}を削除`}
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
          ) : (
            <div>
              <label htmlFor="raw-exam-textarea" className="mb-1.5 block text-xs font-bold text-[#334155]">
                問題文・設問テキストを貼り付け
              </label>
              <textarea
                id="raw-exam-textarea"
                rows={8}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="ここに現代文・古文・漢文・英語の本文と設問をそのまま貼り付けてください..."
                className="w-full rounded-2xl border border-[#D8D0C1] bg-[#FAF8F3] p-4 text-sm leading-relaxed text-[#1C1E21] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
              />
            </div>
          )}
        </div>

        {/* Optional Focus Note + Submit */}
        <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
          <input
            type="text"
            value={focusNote}
            onChange={(e) => setFocusNote(e.target.value)}
            aria-label="要望メモ（任意）"
            placeholder="要望メモ（任意）"
            className="flex-1 rounded-xl border border-[#DFD8CA] bg-[#FAF8F4] px-3.5 py-2.5 text-xs text-[#1C1E21] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
          />

          <button
            type="button"
            onClick={handleAnalyze}
            disabled={isAnalyzing || isRenderingFiles || isEnhancingPages}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1C1E21] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#334155] disabled:opacity-50"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {isDemoOnlyStaticHost
                  ? 'デモ読み込み中...'
                  : `解析中...${queuedJobs > 0 ? `（待ち ${queuedJobs} 件）` : ''}`}
              </>
            ) : (
              <>
                <Play className="h-4 w-4" />
                実況を開始
              </>
            )}
          </button>
        </div>

        {isAnalyzing && queuedJobs > 0 && (
          <p role="status" className="mt-2 text-xs text-[#5B677A]">
            ローカルAIが他の解析を処理中です。順番に開始します。
          </p>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#991B1B]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
              <span>{errorMsg}</span>
              {!isValidationError && (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="shrink-0 rounded-lg border border-current px-2 py-1 font-bold underline underline-offset-2"
                >
                  AI設定を開く
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Instant 1-Click Sample Exam Sheets */}
      <section className="mt-6">
        <h2 className="mb-2.5 text-xs font-bold text-[#525866]">
          サンプル問題
        </h2>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FOUR_SUBJECTS.map((subj) => {
            const meta = SUBJECT_META[subj];
            return (
              <button
                key={subj}
                type="button"
                onClick={() => handleLaunchSampleImage(subj)}
                className="group flex items-center justify-between rounded-2xl border border-[#DFD8CA] bg-white px-4 py-3.5 text-left shadow-xs transition hover:border-[#1C1E21]"
              >
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${meta.badgeClass}`}
                >
                  {meta.name}
                </span>
                <span className="text-xs font-bold text-[#334155] group-hover:text-[#1C1E21]">
                  開く →
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <CameraCaptureModal
        isOpen={isCameraOpen}
        maxPages={Math.max(0, 6 - pages.length)}
        onImportPages={(captured) => {
          setErrorMsg(null);
          setIsValidationError(false);
          setInputMode('file');
          setPages((prev) =>
            [...prev, ...captured].slice(0, 6).map((p, idx) => ({ ...p, pageIndex: idx })),
          );
        }}
        onClose={() => setIsCameraOpen(false)}
      />
    </div>
  );
};
