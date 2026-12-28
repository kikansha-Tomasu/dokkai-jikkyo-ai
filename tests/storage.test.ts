import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  deleteSessionFromHistory,
  loadHistory,
  loadSettings,
  saveSessionToHistory,
  saveSettings,
} from '@/lib/storage.ts';
import type { ExamSession } from '@shared/types.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => { map.delete(key); },
    setItem: (key: string, value: string) => { map.set(key, String(value)); },
  };
}

describe('storage (localStorage persistence)', () => {
  const originalLocalStorage = globalThis.localStorage;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  describe('loadSettings / saveSettings', () => {
    it('returns DEFAULT_SETTINGS when nothing is stored', () => {
      const settings = loadSettings();
      expect(settings).toEqual(DEFAULT_SETTINGS);
    });

    it('persists preferences without persisting the API key', () => {
      // Pre-set migration keys so they don't override our test value
      localStorage.setItem('dokkai_jikkyo_local_ai_migrated_v2', '1');
      localStorage.setItem('dokkai_jikkyo_hf_tts_migrated_v2', '1');
      localStorage.setItem('dokkai_jikkyo_auto_voice_migrated_v1', '1');
      const custom = { ...DEFAULT_SETTINGS, aiProvider: 'gemini' as const, apiKey: 'test-key' };
      saveSettings(custom);
      const loaded = loadSettings();
      expect(loaded.aiProvider).toBe('gemini');
      expect(loaded.apiKey).toBe('');
      const saved = localStorage.getItem('dokkai_jikkyo_settings_v1')!;
      expect(saved).not.toContain('test-key');
      expect(JSON.parse(saved)).not.toHaveProperty('apiKey');
    });

    it('removes a legacy persisted API key while preserving other settings', () => {
      localStorage.setItem(
        'dokkai_jikkyo_settings_v1',
        JSON.stringify({ ...DEFAULT_SETTINGS, model: 'gemini-4-neon', apiKey: 'legacy-secret' }),
      );

      const loaded = loadSettings();

      expect(loaded.apiKey).toBe('');
      expect(loaded.model).toBe('gemini-4-neon');
      const saved = localStorage.getItem('dokkai_jikkyo_settings_v1')!;
      expect(saved).not.toContain('legacy-secret');
      expect(JSON.parse(saved)).not.toHaveProperty('apiKey');
    });

    it('normalizes invalid HF voice to F1', () => {
      localStorage.setItem('dokkai_jikkyo_settings_v1', JSON.stringify({ hfTtsVoice: 'INVALID' }));
      const loaded = loadSettings();
      expect(loaded.hfTtsVoice).toBe('F1');
    });

    it('normalizes invalid Gemini voice to Zephyr', () => {
      localStorage.setItem('dokkai_jikkyo_settings_v1', JSON.stringify({ geminiTtsVoice: 'INVALID' }));
      const loaded = loadSettings();
      expect(loaded.geminiTtsVoice).toBe('Zephyr');
    });

    it('returns DEFAULT_SETTINGS on corrupted JSON', () => {
      localStorage.setItem('dokkai_jikkyo_settings_v1', '{invalid json');
      const loaded = loadSettings();
      expect(loaded).toEqual(DEFAULT_SETTINGS);
    });

    it('merges partial settings with defaults', () => {
      localStorage.setItem('dokkai_jikkyo_settings_v1', JSON.stringify({ model: 'gemini-4-neon' }));
      const loaded = loadSettings();
      expect(loaded.model).toBe('gemini-4-neon');
      expect(loaded.aiProvider).toBe(DEFAULT_SETTINGS.aiProvider);
    });
  });

  describe('loadHistory / saveSessionToHistory / deleteSessionFromHistory', () => {
    const makeSession = (id: string): ExamSession => ({
      id,
      createdAt: new Date().toISOString(),
      source: 'upload',
      subject: 'modern_jp',
      title: `Test Session ${id}`,
      writingDirection: 'vertical',
      blocks: [],
      questions: [],
      steps: [],
      readingMap: {
        mainTheme: 'test',
        thesisSummary: 'test',
        structureNodes: [],
        overallAdvice: 'test',
      },
    });

    it('returns empty array when no history', () => {
      expect(loadHistory()).toEqual([]);
    });

    it('saves and loads a session', () => {
      const session = makeSession('s1');
      const history = saveSessionToHistory(session);
      expect(history).toHaveLength(1);
      expect(history[0].id).toBe('s1');
      expect(loadHistory()).toHaveLength(1);
    });

    it('prepends new sessions to history', () => {
      saveSessionToHistory(makeSession('s1'));
      const history = saveSessionToHistory(makeSession('s2'));
      expect(history[0].id).toBe('s2');
      expect(history[1].id).toBe('s1');
    });

    it('deduplicates sessions by id', () => {
      saveSessionToHistory(makeSession('s1'));
      const updated = { ...makeSession('s1'), title: 'Updated' };
      const history = saveSessionToHistory(updated);
      expect(history).toHaveLength(1);
      expect(history[0].title).toBe('Updated');
    });

    it('limits history to MAX_HISTORY_ITEMS (25)', () => {
      for (let i = 0; i < 30; i++) {
        saveSessionToHistory(makeSession(`s${i}`));
      }
      expect(loadHistory().length).toBeLessThanOrEqual(25);
    });

    it('deletes a session by id', () => {
      saveSessionToHistory(makeSession('s1'));
      saveSessionToHistory(makeSession('s2'));
      const history = deleteSessionFromHistory('s1');
      expect(history).toHaveLength(1);
      expect(history[0].id).toBe('s2');
      expect(loadHistory()).toHaveLength(1);
    });

    it('returns empty array on corrupted history JSON', () => {
      localStorage.setItem('dokkai_jikkyo_history_v1', '{bad json');
      expect(loadHistory()).toEqual([]);
    });

    it('returns empty array when history is not an array', () => {
      localStorage.setItem('dokkai_jikkyo_history_v1', JSON.stringify({ not: 'array' }));
      expect(loadHistory()).toEqual([]);
    });

    it('filters out corrupt entries that would crash history rendering', () => {
      const valid = makeSession('ok');
      const badSubject = { ...valid, id: 'bad-subject', subject: 'unknown_subject' };
      const badMissingSteps = {
        id: 'bad-steps',
        createdAt: valid.createdAt,
        source: 'upload',
        subject: 'modern_jp',
        title: 'bad',
        writingDirection: 'vertical',
        blocks: [],
        questions: [],
        readingMap: valid.readingMap,
      };
      const badNullStep = { ...valid, id: 'bad-null-step', steps: [null] };
      const badReadingMap = {
        ...valid,
        id: 'bad-map',
        readingMap: { mainTheme: 'x', thesisSummary: 'x', overallAdvice: 'x' },
      };
      localStorage.setItem(
        'dokkai_jikkyo_history_v1',
        JSON.stringify([valid, badSubject, badMissingSteps, badNullStep, badReadingMap]),
      );
      expect(loadHistory().map((s) => s.id)).toEqual(['ok']);
    });

    it('does not report a session as saved when every history write fails', () => {
      saveSessionToHistory(makeSession('existing'));
      const originalSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = () => {
        throw new Error('quota exceeded');
      };
      try {
        const result = saveSessionToHistory(makeSession('unsaved'));
        expect(result.map((s) => s.id)).toEqual(['existing']);
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });

    it('notifies the user when older sessions lose page images due to quota limits', () => {
      const older = {
        ...makeSession('older'),
        pageImages: [{ pageIndex: 0, dataUrl: 'data:image/png;base64,OLDER_IMAGE', width: 1, height: 1 }],
      };
      saveSessionToHistory(older);
      const newest = {
        ...makeSession('newest'),
        pageImages: [{ pageIndex: 0, dataUrl: 'data:image/png;base64,NEWER_IMAGE', width: 1, height: 1 }],
      };
      const originalSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = (key: string, value: string) => {
        if (
          key === 'dokkai_jikkyo_history_v1' &&
          value.includes('OLDER_IMAGE') &&
          value.includes('NEWER_IMAGE')
        ) {
          throw new Error('quota exceeded');
        }
        originalSetItem(key, value);
      };
      const notice = vi.fn();
      try {
        const result = saveSessionToHistory(newest, notice);
        expect(result[0].id).toBe('newest');
        expect(result[1].pageImages).toBeUndefined();
        expect(notice).toHaveBeenCalledTimes(1);
        expect(notice.mock.calls[0][0]).toContain('過去のセッションの問題画像を削除');
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });

    it('notifies the user when the newest session also loses its page images', () => {
      const newest = {
        ...makeSession('newest'),
        pageImages: [{ pageIndex: 0, dataUrl: 'data:image/png;base64,NEWER_IMAGE', width: 1, height: 1 }],
      };
      const originalSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = (key: string, value: string) => {
        if (key === 'dokkai_jikkyo_history_v1' && value.includes('NEWER_IMAGE')) {
          throw new Error('quota exceeded');
        }
        originalSetItem(key, value);
      };
      const notice = vi.fn();
      try {
        const result = saveSessionToHistory(newest, notice);
        expect(result[0].id).toBe('newest');
        expect(result[0].pageImages).toBeUndefined();
        expect(notice).toHaveBeenCalledTimes(1);
        expect(notice.mock.calls[0][0]).toContain('最新のセッションでも閲覧できません');
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });

    it('notifies the user when not even the session itself could be persisted', () => {
      const originalSetItem = localStorage.setItem.bind(localStorage);
      localStorage.setItem = () => {
        throw new Error('quota exceeded');
      };
      const notice = vi.fn();
      try {
        const result = saveSessionToHistory(makeSession('unsaved'), notice);
        expect(result).toEqual([]);
        expect(notice).toHaveBeenCalledTimes(1);
        expect(notice.mock.calls[0][0]).toContain('保存できませんでした');
      } finally {
        localStorage.setItem = originalSetItem;
      }
    });
  });

  it('discards a legacy API key even when a migration flag write fails', () => {
    const originalSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key: string, value: string) => {
      if (key.includes('migrated')) throw new Error('quota exceeded');
      originalSetItem(key, value);
    };
    try {
      localStorage.setItem(
        'dokkai_jikkyo_settings_v1',
        JSON.stringify({ ...DEFAULT_SETTINGS, apiKey: 'keep-me' }),
      );
      const loaded = loadSettings();
      expect(loaded.apiKey).toBe('');
      const saved = localStorage.getItem('dokkai_jikkyo_settings_v1')!;
      expect(saved).not.toContain('keep-me');
      expect(JSON.parse(saved)).not.toHaveProperty('apiKey');
    } finally {
      localStorage.setItem = originalSetItem;
    }
  });

  it('preserves provider and TTS choices but requires API keys again after reload', () => {
    // First load on fresh storage (no migration keys yet)
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    saveSettings({
      ...DEFAULT_SETTINGS,
      aiProvider: 'gemini',
      apiKey: 'AIzaSyTestKey1234567890',
      ttsEngine: 'browser',
    });
    const reloaded = loadSettings();
    expect(reloaded.aiProvider).toBe('gemini');
    expect(reloaded.ttsEngine).toBe('browser');
    expect(reloaded.apiKey).toBe('');
    expect(localStorage.getItem('dokkai_jikkyo_settings_v1')).not.toContain('AIzaSyTestKey1234567890');
  });

  it('sanitizes corrupt non-string fields in stored settings without crashing', () => {
    localStorage.setItem(
      'dokkai_jikkyo_settings_v1',
      JSON.stringify({ apiKey: null, model: 123, aiProvider: 'bogus', defaultPlaybackSpeed: -1 }),
    );
    const loaded = loadSettings();
    expect(loaded.apiKey).toBe('');
    expect(loaded.model).toBe(DEFAULT_SETTINGS.model);
    expect(loaded.aiProvider).toBe('local');
    expect(loaded.defaultPlaybackSpeed).toBe(DEFAULT_SETTINGS.defaultPlaybackSpeed);
  });
});