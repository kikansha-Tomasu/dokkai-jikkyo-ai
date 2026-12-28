import { warmupHuggingFaceVoice, type ServerHealth } from '@/lib/api.ts';
import { isDemoOnlyStaticHost } from '@/lib/environment.ts';
import { speakCommentary, stopSpeaking } from '@/lib/speech.ts';
import { useDialogFocus } from '@/lib/useDialogFocus.ts';
import type {
  AppSettings,
  GeminiLiveModelId,
  GeminiModelId,
  GeminiTtsVoice,
  HfTtsVoice,
} from '@shared/types.ts';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Play,
  Radio,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import React, { useState } from 'react';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  health: ServerHealth;
  onSave: (next: AppSettings) => void;
  onClose: () => void;
}

const MODELS: Array<{ id: GeminiModelId; label: string; desc: string }> = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（推奨）', desc: '高速・高精度な読解と画像解析' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', desc: '難関大の高度な評論文・記述添削向け' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', desc: '速度と精度のバランス重視' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', desc: '最高精度の推論モデル' },
];

const HF_VOICES: Array<{ id: HfTtsVoice; label: string }> = [
  { id: 'F1', label: 'F1（女性・明るく明快）' },
  { id: 'F2', label: 'F2（女性・落ち着いた論理）' },
  { id: 'M1', label: 'M1（男性・明るく明快）' },
  { id: 'M2', label: 'M2（男性・落ち着いた論理）' },
];

const TTS_VOICES: Array<{ id: GeminiTtsVoice; label: string }> = [
  { id: 'Zephyr', label: 'Zephyr（女性・明るく明快）' },
  { id: 'Kore', label: 'Kore（女性・落ち着いた論理）' },
  { id: 'Puck', label: 'Puck（男性・明るく明快）' },
  { id: 'Sadaltager', label: 'Sadaltager（男性・落ち着いた論理）' },
];

const LIVE_MODELS: Array<{ id: GeminiLiveModelId; label: string }> = [
  { id: 'gemini-3.8-live', label: 'Gemini 3.8 Live（推奨）' },
  { id: 'gemini-3.8-live-extended-thinking', label: 'Gemini 3.8 Live Extended Thinking' },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  health,
  onSave,
  onClose,
}) => {
  const dialogRef = useDialogFocus<HTMLDivElement>(isOpen, onClose);
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [showKey, setShowKey] = useState(false);
  const [voicePreviewState, setVoicePreviewState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  React.useEffect(() => {
    setDraft(settings);
    setVoiceError(null);
    if (!isOpen) {
      stopSpeaking();
      setVoicePreviewState('idle');
    }
  }, [settings, isOpen]);

  const handleVoiceChange = (nextVoice: HfTtsVoice) => {
    stopSpeaking();
    setVoicePreviewState('idle');
    setVoiceError(null);
    setDraft((prev) => ({ ...prev, hfTtsVoice: nextVoice }));
    if (!isDemoOnlyStaticHost) void warmupHuggingFaceVoice(nextVoice);
  };

  const handleTogglePreviewVoice = () => {
    if (voicePreviewState !== 'idle') {
      stopSpeaking();
      setVoicePreviewState('idle');
      return;
    }
    setVoiceError(null);
    setVoicePreviewState('loading');
    void speakCommentary(
      'まず設問を先読みします。"Many people assume that" は一般通説のサインです。',
      {
        rate: 1.0,
        settings: draft,
        health,
        disableBrowserFallback: !isDemoOnlyStaticHost && draft.ttsEngine === 'huggingface_tts',
        onLoadingChange: (loading) => {
          setVoicePreviewState((cur) => (loading ? 'loading' : cur === 'loading' ? 'playing' : cur));
        },
        onStart: () => setVoicePreviewState('playing'),
        onEnd: () => setVoicePreviewState('idle'),
        onError: (msg) => {
          setVoiceError(msg);
          setVoicePreviewState('idle');
        },
      },
    );
  };

  if (!isOpen) return null;

  const isGeminiMode = draft.aiProvider === 'gemini';

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#DFD8CA] bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-[#EFEAE0] pb-3.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-[#1C1E21]" />
            <h2 id="settings-modal-title" className="text-base font-bold text-[#1C1E21]">
              AI・音声設定
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#5B677A] hover:bg-[#F1F5F9]"
            aria-label="設定を閉じる"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-5 text-sm">
          {isDemoOnlyStaticHost && (
            <div
              role="note"
              className="rounded-xl border border-[#D6A64A] bg-[#FFF6DF] p-3 text-[11px] text-[#6B4E10]"
            >
              GitHub Pages 版ではデモモードとブラウザ標準音声が固定です。サーバー機能の設定は保存されません。
            </div>
          )}

          {/* 1. AI Engine Selection: API-Free Local AI (Default) vs Optional Gemini Cloud */}
          <div>
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[#334155]">
              <Cpu className="h-3.5 w-3.5 text-[#047857]" />
              AIエンジン
            </p>
            <div className="space-y-2">
              <label
                className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition ${
                  !isGeminiMode
                    ? 'border-[#047857] bg-[#ECFDF5]/60'
                    : 'border-[#EAE3D5] bg-[#FAF8F4] hover:bg-[#F4F0E8]'
                }`}
              >
                <input
                  type="radio"
                  name="ai-provider"
                  checked={!isGeminiMode}
                  onChange={() =>
                    setDraft({
                      ...draft,
                      aiProvider: 'local',
                      ttsEngine: draft.ttsEngine === 'gemini_tts' ? 'huggingface_tts' : draft.ttsEngine,
                    })
                  }
                  className="mt-0.5 accent-[#047857]"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-[#1C1E21]">
                      {isDemoOnlyStaticHost ? 'デモモード（ブラウザ内）' : 'ローカルAI（API不要・推奨）'}
                    </span>
                    {health.ok && !isDemoOnlyStaticHost && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#D1FAE5] px-2 py-0.5 text-[10px] font-bold text-[#065F46]">
                        <CheckCircle2 className="h-3 w-3" />
                        {health.localLlmAvailable ? '利用可能' : '標準解析モード'}
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#525866]">
                    {isDemoOnlyStaticHost
                      ? 'サンプル問題で操作を体験できます（実際の解析ではありません）'
                      : health.localLlmModel
                        ? `${health.localLlmModel}${health.localLlmGpu ? ` / ${health.localLlmGpu}` : ''} + RapidOCR`
                        : '解析・OCR・作問・採点・質問チャットをAPIキーなしで実行'}
                  </div>
                  {health.localLlmError && (
                    <div role="alert" className="mt-1 text-[11px] text-[#991B1B]">
                      {health.localLlmError}
                    </div>
                  )}
                </div>
              </label>

              {!isDemoOnlyStaticHost && (
                <label
                  className={`flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 transition ${
                    isGeminiMode
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/60'
                      : 'border-[#EAE3D5] bg-[#FAF8F4] hover:bg-[#F4F0E8]'
                  }`}
                >
                  <input
                    type="radio"
                    name="ai-provider"
                    checked={isGeminiMode}
                    onChange={() => setDraft({ ...draft, aiProvider: 'gemini' })}
                    className="accent-[#1D4ED8]"
                  />
                  <span className="text-xs font-bold text-[#1C1E21]">Gemini API（クラウド・任意）</span>
                </label>
              )}
            </div>
          </div>

          {/* Explicit demo-mode opt-in: silent demo fallback is never used for real analysis */}
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#EAE3D5] bg-white p-3">
            <input
              type="checkbox"
              checked={draft.preferDemoMode}
              disabled={isDemoOnlyStaticHost}
              onChange={(e) => setDraft({ ...draft, preferDemoMode: e.target.checked })}
              className="mt-0.5 accent-[#1D4ED8]"
            />
            <span className="min-w-0">
              <span className="block text-xs font-bold text-[#1C1E21]">デモモード</span>
              <span className="mt-0.5 block text-[11px] text-[#525866]">
                {isDemoOnlyStaticHost
                  ? 'GitHub Pages 版では常にデモモードです（実際の解析結果ではありません）'
                  : 'サーバーに接続できない場合もサンプル問題で体験します（実際の解析結果ではありません）'}
              </span>
            </span>
          </label>

          {/* Gemini Cloud Options (shown ONLY when Gemini mode is selected) */}
          {isGeminiMode && !isDemoOnlyStaticHost && (
            <div className="space-y-4 rounded-xl border border-[#DBEAFE] bg-[#EFF6FF]/40 p-3.5">
              <div>
                <label htmlFor="gemini-api-key-input" className="flex items-center gap-1.5 text-xs font-bold text-[#334155]">
                  <KeyRound className="h-3.5 w-3.5 text-[#1D4ED8]" />
                  Gemini API キー
                </label>
                {health.hasServerApiKey && (
                  <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#047857]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    サーバー環境変数に設定済み（空欄のまま利用可）
                  </p>
                )}
                <div className="relative mt-2">
                  <input
                    id="gemini-api-key-input"
                    type={showKey ? 'text' : 'password'}
                    value={draft.apiKey}
                    onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
                    placeholder="AIzaSy..."
                    autoComplete="off"
                    className="w-full rounded-xl border border-[#D8D0C1] bg-white py-2 pl-3 pr-10 text-xs text-[#1C1E21] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#5B677A] hover:text-[#1C1E21]"
                    aria-label={showKey ? 'APIキーを隠す' : 'APIキーを表示'}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-[#525866]">
                  APIキーはこのタブのメモリ内だけで使用し、localStorageには保存しません。再読み込み後は再入力が必要です。
                </p>
                {!health.hasServerApiKey && !draft.apiKey.trim() && (
                  <p className="mt-1.5 text-[11px] font-semibold text-[#B45309]">
                    Gemini API を利用するには API キーの入力が必要です（未入力の場合はローカルAIをご利用ください）。
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="gemini-model-select" className="mb-1 block text-xs font-bold text-[#334155]">
                  モデル
                </label>
                <select
                  id="gemini-model-select"
                  value={draft.model}
                  onChange={(e) => setDraft({ ...draft, model: e.target.value as GeminiModelId })}
                  className="w-full rounded-xl border border-[#D8D0C1] bg-white px-3 py-2 text-xs text-[#1C1E21] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} — {m.desc}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="gemini-live-select" className="mb-1 flex items-center gap-1 text-xs font-bold text-[#334155]">
                  <Radio className="h-3.5 w-3.5 text-[#047857]" />
                  Gemini Live モデル
                </label>
                <select
                  id="gemini-live-select"
                  value={draft.liveModel}
                  onChange={(e) => setDraft({ ...draft, liveModel: e.target.value as GeminiLiveModelId })}
                  className="w-full rounded-xl border border-[#D8D0C1] bg-white px-3 py-2 text-xs text-[#1C1E21] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {LIVE_MODELS.map((lm) => (
                    <option key={lm.id} value={lm.id}>
                      {lm.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {/* 2. TTS Engine & Speaker Voice */}
          <div className="rounded-xl border border-[#EAE3D5] bg-[#FAF8F4] p-3.5">
            <p className="mb-2 flex items-center gap-1.5 text-xs font-bold text-[#334155]">
              <Volume2 className="h-3.5 w-3.5 text-[#1C1E21]" />
              音声読み上げ
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {!isDemoOnlyStaticHost && (
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-xs transition ${
                    draft.ttsEngine === 'huggingface_tts'
                      ? 'border-[#1C1E21] bg-white'
                      : 'border-[#E5DFD3] bg-[#FAF8F4]'
                  }`}
                >
                  <input
                    type="radio"
                    name="tts-engine"
                    checked={draft.ttsEngine === 'huggingface_tts'}
                    onChange={() => {
                      stopSpeaking();
                      setVoicePreviewState('idle');
                      setDraft({ ...draft, ttsEngine: 'huggingface_tts' });
                    }}
                    className="mt-0.5 accent-[#1C1E21]"
                  />
                  <div>
                    <div className="font-bold text-[#1C1E21]">ローカルAI音声（推奨）</div>
                    <div className="text-[11px] text-[#5B677A]">API不要・日英ハイブリッド</div>
                  </div>
                </label>
              )}

              <label
                className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-xs transition ${
                  draft.ttsEngine === 'browser'
                    ? 'border-[#1C1E21] bg-white'
                    : 'border-[#E5DFD3] bg-[#FAF8F4]'
                }`}
              >
                <input
                  type="radio"
                  name="tts-engine"
                  checked={draft.ttsEngine === 'browser'}
                  onChange={() => {
                    stopSpeaking();
                    setVoicePreviewState('idle');
                    setDraft({ ...draft, ttsEngine: 'browser' });
                  }}
                  className="mt-0.5 accent-[#1C1E21]"
                />
                <div>
                  <div className="font-bold text-[#1C1E21]">ブラウザ標準音声</div>
                  <div className="text-[11px] text-[#5B677A]">軽量フォールバック</div>
                </div>
              </label>

              {isGeminiMode && !isDemoOnlyStaticHost && (
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-xs transition sm:col-span-2 ${
                    draft.ttsEngine === 'gemini_tts'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/70'
                      : 'border-[#E5DFD3] bg-[#FAF8F4]'
                  }`}
                >
                  <input
                    type="radio"
                    name="tts-engine"
                    checked={draft.ttsEngine === 'gemini_tts'}
                    onChange={() => {
                      stopSpeaking();
                      setVoicePreviewState('idle');
                      setDraft({ ...draft, ttsEngine: 'gemini_tts' });
                    }}
                    className="mt-0.5 accent-[#1D4ED8]"
                  />
                  <div>
                    <div className="font-bold text-[#1C1E21]">Gemini 3.8 TTS（API利用）</div>
                  </div>
                </label>
              )}
            </div>

            {draft.ttsEngine === 'huggingface_tts' && (
              <div className="mt-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <label htmlFor="hf-tts-voice" className="mb-1 block text-[11px] font-bold text-[#525866]">
                      話者ボイス
                    </label>
                    <select
                      id="hf-tts-voice"
                      value={draft.hfTtsVoice || 'F1'}
                      onChange={(e) => handleVoiceChange(e.target.value as HfTtsVoice)}
                      className="w-full rounded-xl border border-[#D8D0C1] bg-white px-3 py-2 text-xs text-[#1C1E21] focus:border-[#1C1E21] focus:outline-none"
                    >
                      {HF_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={handleTogglePreviewVoice}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[#1C1E21] bg-[#1C1E21] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#334155]"
                  >
                    {voicePreviewState === 'loading' ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" /> 生成中...
                      </>
                    ) : voicePreviewState === 'playing' ? (
                      <>
                        <Square className="h-3 w-3 fill-current" /> 停止
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> 試聴（日・英）
                      </>
                    )}
                  </button>
                </div>

                {voiceError && (
                  <p role="alert" className="mt-2 flex items-center gap-1.5 text-[11px] font-medium text-[#B91C1C]">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{voiceError}</span>
                  </p>
                )}
              </div>
            )}

            {draft.ttsEngine === 'gemini_tts' && isGeminiMode && !isDemoOnlyStaticHost && (
              <div className="mt-3">
                <label htmlFor="gemini-tts-voice" className="mb-1 block text-[11px] font-bold text-[#525866]">
                  話者ボイス
                </label>
                <select
                  id="gemini-tts-voice"
                  value={draft.geminiTtsVoice}
                  onChange={(e) =>
                    setDraft({ ...draft, geminiTtsVoice: e.target.value as GeminiTtsVoice })
                  }
                  className="w-full rounded-xl border border-[#D8D0C1] bg-white px-3 py-2 text-xs text-[#1C1E21] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {TTS_VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* 3. Playback Toggle */}
          <div className="rounded-xl border border-[#EAE3D5] bg-[#FAF8F4] p-3.5">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span className="text-xs font-bold text-[#1C1E21]">過程モードで音声実況を自動ON</span>
              <input
                type="checkbox"
                checked={draft.autoVoiceNarration}
                onChange={(e) => setDraft({ ...draft, autoVoiceNarration: e.target.checked })}
                className="h-4 w-4 accent-[#1C1E21]"
              />
            </label>
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#DFD8CA] px-4 py-2 text-xs font-semibold text-[#525866] hover:bg-[#FAF8F4]"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft);
              onClose();
            }}
            className="rounded-xl bg-[#1C1E21] px-5 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#334155]"
          >
            設定を保存
          </button>
        </div>
      </div>
    </div>
  );
};
