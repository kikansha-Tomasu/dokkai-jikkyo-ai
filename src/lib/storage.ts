import { isDemoOnlyStaticHost } from '@/lib/environment.ts';
import type { AppSettings, ExamSession, Subject } from '@shared/types.ts';

const SETTINGS_KEY = 'dokkai_jikkyo_settings_v1';
const HF_TTS_MIGRATION_KEY = 'dokkai_jikkyo_hf_tts_migrated_v2';
const LOCAL_AI_MIGRATION_KEY = 'dokkai_jikkyo_local_ai_migrated_v2';
const AUTO_VOICE_MIGRATION_KEY = 'dokkai_jikkyo_auto_voice_migrated_v1';
const HISTORY_KEY = 'dokkai_jikkyo_history_v1';
const MAX_HISTORY_ITEMS = 25;

const VALID_HF_VOICES = new Set(['F1', 'F2', 'M1', 'M2']);
const VALID_GEMINI_VOICES = new Set(['Zephyr', 'Kore', 'Puck', 'Sadaltager']);
const VALID_AI_PROVIDERS = new Set<AppSettings['aiProvider']>(['local', 'gemini']);
const VALID_TTS_ENGINES = new Set<AppSettings['ttsEngine']>(['huggingface_tts', 'browser', 'gemini_tts']);
const VALID_LIVE_MODELS = new Set<AppSettings['liveModel']>([
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
]);
const VALID_SUBJECTS = new Set<Subject>(['modern_jp', 'classical_jp', 'kanbun', 'english']);

/** localStorage writes can fail (quota, private mode); never let that discard in-memory state. */
function trySetItem(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Reject corrupt/legacy history entries before they can crash the render tree. */
function isExamSession(value: unknown): value is ExamSession {
  if (!isRecord(value)) return false;
  const readingMap = value.readingMap;
  return (
    typeof value.id === 'string' &&
    typeof value.createdAt === 'string' &&
    !Number.isNaN(Date.parse(value.createdAt)) &&
    VALID_SUBJECTS.has(value.subject as Subject) &&
    typeof value.title === 'string' &&
    Array.isArray(value.blocks) &&
    value.blocks.every(isRecord) &&
    Array.isArray(value.questions) &&
    value.questions.every(isRecord) &&
    Array.isArray(value.steps) &&
    value.steps.every(
      (step) =>
        isRecord(step) &&
        Array.isArray(step.annotations) &&
        step.annotations.every(
          (annotation) => isRecord(annotation) && isRecord(annotation.target),
        ),
    ) &&
    isRecord(readingMap) &&
    Array.isArray(readingMap.structureNodes)
  );
}

const STATIC_SETTINGS_DEFAULTS: Partial<AppSettings> = isDemoOnlyStaticHost
  ? { aiProvider: 'local', preferDemoMode: true, ttsEngine: 'browser' }
  : {};

export const DEFAULT_SETTINGS: AppSettings = {
  aiProvider: 'local',
  apiKey: '',
  model: 'gemini-4-hydrogen',
  preferDemoMode: false,
  autoVoiceNarration: true,
  defaultPlaybackSpeed: 1,
  ttsEngine: 'huggingface_tts',
  hfTtsVoice: 'F1',
  geminiTtsVoice: 'Zephyr',
  liveModel: 'gemini-3.8-live',
  ...STATIC_SETTINGS_DEFAULTS,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return DEFAULT_SETTINGS;
    // Older versions persisted browser-entered API keys. Drop them during
    // migration; credentials are kept in app memory only.
    let changed = Object.prototype.hasOwnProperty.call(parsed, 'apiKey');
    const merged: AppSettings = {
      aiProvider: VALID_AI_PROVIDERS.has(parsed.aiProvider as AppSettings['aiProvider'])
        ? (parsed.aiProvider as AppSettings['aiProvider'])
        : DEFAULT_SETTINGS.aiProvider,
      apiKey: DEFAULT_SETTINGS.apiKey,
      model:
        typeof parsed.model === 'string' && parsed.model.trim()
          ? (parsed.model as AppSettings['model'])
          : DEFAULT_SETTINGS.model,
      preferDemoMode:
        typeof parsed.preferDemoMode === 'boolean'
          ? parsed.preferDemoMode
          : DEFAULT_SETTINGS.preferDemoMode,
      autoVoiceNarration:
        typeof parsed.autoVoiceNarration === 'boolean'
          ? parsed.autoVoiceNarration
          : DEFAULT_SETTINGS.autoVoiceNarration,
      defaultPlaybackSpeed:
        typeof parsed.defaultPlaybackSpeed === 'number' &&
        Number.isFinite(parsed.defaultPlaybackSpeed) &&
        parsed.defaultPlaybackSpeed > 0
          ? parsed.defaultPlaybackSpeed
          : DEFAULT_SETTINGS.defaultPlaybackSpeed,
      ttsEngine: VALID_TTS_ENGINES.has(parsed.ttsEngine as AppSettings['ttsEngine'])
        ? (parsed.ttsEngine as AppSettings['ttsEngine'])
        : DEFAULT_SETTINGS.ttsEngine,
      hfTtsVoice:
        typeof parsed.hfTtsVoice === 'string'
          ? (parsed.hfTtsVoice as AppSettings['hfTtsVoice'])
          : DEFAULT_SETTINGS.hfTtsVoice,
      geminiTtsVoice:
        typeof parsed.geminiTtsVoice === 'string'
          ? (parsed.geminiTtsVoice as AppSettings['geminiTtsVoice'])
          : DEFAULT_SETTINGS.geminiTtsVoice,
      liveModel: VALID_LIVE_MODELS.has(parsed.liveModel as AppSettings['liveModel'])
        ? (parsed.liveModel as AppSettings['liveModel'])
        : DEFAULT_SETTINGS.liveModel,
    };
    // Normalize legacy voice IDs seamlessly (old F3 = amitaro_normal -> new F1; old Sulafat -> Zephyr)
    if (!VALID_HF_VOICES.has(merged.hfTtsVoice)) {
      merged.hfTtsVoice = 'F1';
      changed = true;
    }
    if (!VALID_GEMINI_VOICES.has(merged.geminiTtsVoice)) {
      merged.geminiTtsVoice = 'Zephyr';
      changed = true;
    }
    // One-time seamless upgrade to Hugging Face local TTS for existing saved settings
    if (!localStorage.getItem(HF_TTS_MIGRATION_KEY)) {
      trySetItem(HF_TTS_MIGRATION_KEY, '1');
      if (merged.ttsEngine !== 'huggingface_tts') {
        merged.ttsEngine = 'huggingface_tts';
        changed = true;
      }
    }
    // One-time seamless switch to API-free Local AI (preserves any saved Gemini key if user switches back)
    if (!localStorage.getItem(LOCAL_AI_MIGRATION_KEY)) {
      trySetItem(LOCAL_AI_MIGRATION_KEY, '1');
      if (merged.aiProvider !== 'local') {
        merged.aiProvider = 'local';
        changed = true;
      }
      if (merged.ttsEngine === 'gemini_tts') {
        merged.ttsEngine = 'huggingface_tts';
        changed = true;
      }
    }
    // One-time seamless upgrade from the old default (autoVoiceNarration: false -> true)
    // so existing users get 1-click narration out of the box; any subsequent manual OFF choice is preserved!
    if (!localStorage.getItem(AUTO_VOICE_MIGRATION_KEY)) {
      trySetItem(AUTO_VOICE_MIGRATION_KEY, '1');
      if (!merged.autoVoiceNarration) {
        merged.autoVoiceNarration = true;
        changed = true;
      }
    }
    // Static demo builds have no server to serve local AI or local audio. Apply
    // these after migrations so a one-time migration cannot re-enable them.
    if (isDemoOnlyStaticHost) {
      if (merged.aiProvider !== 'local') {
        merged.aiProvider = 'local';
        changed = true;
      }
      if (!merged.preferDemoMode) {
        merged.preferDemoMode = true;
        changed = true;
      }
      if (merged.ttsEngine !== 'browser') {
        merged.ttsEngine = 'browser';
        changed = true;
      }
    }
    if (changed) saveSettings(merged);
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AppSettings): void {
  trySetItem(
    SETTINGS_KEY,
    JSON.stringify({
      aiProvider: settings.aiProvider,
      model: settings.model,
      preferDemoMode: settings.preferDemoMode,
      autoVoiceNarration: settings.autoVoiceNarration,
      defaultPlaybackSpeed: settings.defaultPlaybackSpeed,
      ttsEngine: settings.ttsEngine,
      hfTtsVoice: settings.hfTtsVoice,
      geminiTtsVoice: settings.geminiTtsVoice,
      liveModel: settings.liveModel,
    }),
  );
  trySetItem(HF_TTS_MIGRATION_KEY, '1');
  trySetItem(LOCAL_AI_MIGRATION_KEY, '1');
  trySetItem(AUTO_VOICE_MIGRATION_KEY, '1');
}

export function loadHistory(): ExamSession[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isExamSession) : [];
  } catch {
    return [];
  }
}

export function saveSessionToHistory(
  session: ExamSession,
  onNotice?: (message: string) => void,
): ExamSession[] {
  const existing = loadHistory().filter((s) => s.id !== session.id);
  const next = [session, ...existing].slice(0, MAX_HISTORY_ITEMS);

  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    return next;
  } catch {
    // If large base64 pageImages exceed localStorage quota, store text-backed version for older items
    const compacted = next.map((item, idx) =>
      idx === 0 ? item : { ...item, pageImages: undefined },
    );
    const hadOlderImages = next.slice(1).some((item) => item.pageImages?.length);
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(compacted));
      if (hadOlderImages) {
        onNotice?.(
          '保存容量の制限により、過去のセッションの問題画像を削除してテキストのみ保存しました。最新のセッションの画像は保持されています。',
        );
      }
      return compacted;
    } catch {
      const strippedAll = next.map((item) => ({ ...item, pageImages: undefined }));
      if (trySetItem(HISTORY_KEY, JSON.stringify(strippedAll))) {
        onNotice?.(
          '保存容量の制限により、問題画像を削除してテキストのみ保存しました。画像は最新のセッションでも閲覧できません。',
        );
        return strippedAll;
      }
      // Nothing was persisted — reflect the actual stored state instead of an
      // optimistic session that will vanish on reload.
      onNotice?.('保存容量が不足しているため、このセッションを履歴に保存できませんでした。');
      return loadHistory();
    }
  }
}

export function deleteSessionFromHistory(sessionId: string): ExamSession[] {
  const next = loadHistory().filter((s) => s.id !== sessionId);
  trySetItem(HISTORY_KEY, JSON.stringify(next));
  return next;
}
