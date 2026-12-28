import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSettings } from '@shared/types.ts';

const SETTINGS_KEY = 'dokkai_jikkyo_settings_v1';

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    aiProvider: 'gemini',
    apiKey: 'dummy-key',
    model: 'gemini-4-hydrogen',
    preferDemoMode: false,
    autoVoiceNarration: true,
    defaultPlaybackSpeed: 1,
    ttsEngine: 'huggingface_tts',
    hfTtsVoice: 'F1',
    geminiTtsVoice: 'Zephyr',
    liveModel: 'gemini-3.8-live',
    ...overrides,
  };
}

function memoryStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

describe('GitHub Pages static-host behavior', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('window', { location: { hostname: 'localhost' } });
    vi.stubEnv('VITE_API_BASE_URL', '');
    vi.stubEnv('VITE_STATIC_HOST', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('keeps same-origin API paths when no external API base is configured', async () => {
    const { apiUrl } = await import('@/lib/environment.ts');
    expect(apiUrl('/api/health')).toBe('/api/health');
    expect(() => apiUrl('/health')).toThrow(/Invalid API path/);
  });

  it('prefixes a configured external API base exactly once', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test/');
    const { apiUrl, hasConfiguredApi } = await import('@/lib/environment.ts');
    expect(hasConfiguredApi).toBe(true);
    expect(apiUrl('/api/analyze')).toBe('https://api.example.test/api/analyze');
  });

  it('detects github.io hosts without an explicit build flag', async () => {
    vi.stubGlobal('window', { location: { hostname: 'kikansha-tomasu.github.io' } });
    const { isStaticHost, isDemoOnlyStaticHost } = await import('@/lib/environment.ts');
    expect(isStaticHost).toBe(true);
    expect(isDemoOnlyStaticHost).toBe(true);
  });

  it('reports settled offline health and disables server AI without fetching', async () => {
    vi.stubEnv('VITE_STATIC_HOST', 'true');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { checkServerHealth, shouldUseServerAi, shouldUseLiveApi } = await import('@/lib/api.ts');

    const health = await checkServerHealth();
    expect(health).toMatchObject({ checked: true, ok: false, hasServerApiKey: false });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(shouldUseServerAi(makeSettings(), health)).toBe(false);
    expect(shouldUseLiveApi(makeSettings(), health)).toBe(false);
  });

  it('rejects direct server calls before fetch in static demo mode', async () => {
    vi.stubEnv('VITE_STATIC_HOST', 'true');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { transcribeLocalAudioRequest } = await import('@/lib/api.ts');

    await expect(transcribeLocalAudioRequest({ audioBase64: 'AA==' })).rejects.toMatchObject({
      status: 503,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not prefetch server audio on a static demo host', async () => {
    vi.stubEnv('VITE_STATIC_HOST', 'true');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const { prefetchCommentaryAudio } = await import('@/lib/speech.ts');

    prefetchCommentaryAudio('設問を先読みします。', {
      settings: makeSettings(),
      health: {
        checked: true,
        ok: true,
        hasServerApiKey: false,
        defaultModel: 'gemini-4-hydrogen',
      },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uses the configured API origin even when hosted on github.io', async () => {
    vi.stubGlobal('window', { location: { hostname: 'kikansha-tomasu.github.io' } });
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.test');
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        checked: true,
        ok: true,
        hasServerApiKey: false,
        defaultModel: 'gemini-4-hydrogen',
      }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    const { checkServerHealth } = await import('@/lib/api.ts');

    const health = await checkServerHealth();
    expect(health.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.example.test/api/health',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('forces browser demo settings even when localStorage has stale server settings', async () => {
    vi.stubEnv('VITE_STATIC_HOST', 'true');
    const storage = memoryStorage({
      [SETTINGS_KEY]: JSON.stringify(makeSettings()),
      dokkai_jikkyo_hf_tts_migrated_v2: '1',
      dokkai_jikkyo_local_ai_migrated_v2: '1',
      dokkai_jikkyo_auto_voice_migrated_v1: '1',
    });
    vi.stubGlobal('localStorage', storage);
    const { DEFAULT_SETTINGS, loadSettings } = await import('@/lib/storage.ts');

    expect(DEFAULT_SETTINGS).toMatchObject({
      aiProvider: 'local',
      preferDemoMode: true,
      ttsEngine: 'browser',
    });
    const loaded = loadSettings();
    expect(loaded).toMatchObject({
      aiProvider: 'local',
      preferDemoMode: true,
      ttsEngine: 'browser',
    });
    expect(JSON.parse(storage.getItem(SETTINGS_KEY)!)).toMatchObject({
      aiProvider: 'local',
      preferDemoMode: true,
      ttsEngine: 'browser',
    });
    expect(storage.getItem(SETTINGS_KEY)).not.toContain('dummy-key');
    expect(JSON.parse(storage.getItem(SETTINGS_KEY)!)).not.toHaveProperty('apiKey');
  });
});
