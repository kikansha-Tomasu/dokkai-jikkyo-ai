import {
  computeAudioBufferRms,
  pauseActiveSpeech,
  setActiveSpeechRate,
  snapBrowserResumeCharIndex,
  speakCommentary,
  stopSpeaking,
} from '@/lib/speech.ts';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '@/lib/storage.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

interface MockUtterance {
  text: string;
  lang: string;
  rate: number;
  voice: unknown;
  onboundary: ((ev: { charIndex: number }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

describe('storage autoVoiceNarration migration & browser live rate/seek sync', () => {
  const originalLocalStorage = globalThis.localStorage;
  const originalWindow = globalThis.window;
  const originalUtterance = globalThis.SpeechSynthesisUtterance;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    stopSpeaking();
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: originalUtterance,
      configurable: true,
      writable: true,
    });
  });

  it('migrates legacy localStorage autoVoiceNarration: false to true once while preserving later manual OFF choices', () => {
    // Simulate a returning user who saved settings under the old default (autoVoiceNarration: false)
    localStorage.setItem(
      'dokkai_jikkyo_settings_v1',
      JSON.stringify({
        ...DEFAULT_SETTINGS,
        autoVoiceNarration: false,
      }),
    );

    const migrated = loadSettings();
    expect(migrated.autoVoiceNarration).toBe(true);

    // If the user explicitly turns autoVoiceNarration OFF afterwards, respect that choice on reload!
    saveSettings({ ...migrated, autoVoiceNarration: false });
    const reloaded = loadSettings();
    expect(reloaded.autoVoiceNarration).toBe(false);
  });

  it('snaps browser resume char indices cleanly without cutting English words in half', () => {
    const en = 'First read the passage carefully and identify the main argument.';
    // Index 20 lands right inside "carefully" -> snaps back to start of "carefully"
    const idx = snapBrowserResumeCharIndex(en, 26);
    expect(en.slice(idx)).toMatch(/^carefully/);

    const jp = '第2段落冒頭の逆接「しかし」を読んで四角で囲む。';
    expect(snapBrowserResumeCharIndex(jp, 7)).toBe(7);
  });

  it('computes non-zero RMS on real speech waveforms and 0 on digital silence', () => {
    const sine = new Float32Array(4410);
    for (let i = 0; i < sine.length; i++) {
      sine[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / 44100);
    }
    const silent = new Float32Array(4410);

    const mockSpeechBuf = {
      numberOfChannels: 1,
      getChannelData: () => sine,
    } as unknown as AudioBuffer;
    const mockSilentBuf = {
      numberOfChannels: 1,
      getChannelData: () => silent,
    } as unknown as AudioBuffer;

    const speechRms = computeAudioBufferRms(mockSpeechBuf);
    const silentRms = computeAudioBufferRms(mockSilentBuf);
    expect(speechRms).toBeGreaterThan(0.15);
    expect(silentRms).toBe(0);
  });

  it('applies live playback speed changes mid-sentence in browser Web Speech fallback without restarting from 0 or firing premature onEnd', async () => {
    const spoken: MockUtterance[] = [];
    let cancelCount = 0;

    class FakeUtterance implements MockUtterance {
      text: string;
      lang = '';
      rate = 1;
      voice: unknown = null;
      onboundary: ((ev: { charIndex: number }) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    const fakeSynthesis = {
      cancel: () => {
        cancelCount += 1;
        // Real browsers fire onerror/onend asynchronously on the cancelled utterance — simulate it!
        const prev = spoken[spoken.length - 1];
        if (prev?.onerror) {
          prev.onerror();
        }
      },
      getVoices: () => [{ lang: 'ja-JP' }, { lang: 'en-US' }],
      speak: (u: MockUtterance) => {
        spoken.push(u);
      },
    };

    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: FakeUtterance,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: { speechSynthesis: fakeSynthesis },
      configurable: true,
      writable: true,
    });

    const monologue =
      '第2段落冒頭の逆接「しかし」を読んで四角で囲む。ここから筆者の主張が始まるので丁寧に確認しよう。';
    let endedCount = 0;

    await speakCommentary(monologue, {
      rate: 1.0,
      settings: { ...DEFAULT_SETTINGS, ttsEngine: 'browser' },
      onEnd: () => {
        endedCount += 1;
      },
    });

    expect(spoken.length).toBe(1);
    expect(spoken[0].rate).toBe(1.0);
    expect(spoken[0].text).toBe(monologue);

    // Simulate speaking halfway through the sentence via onboundary
    spoken[0].onboundary?.({ charIndex: 24 });

    // Change speed LIVE to 1.5x mid-sentence!
    setActiveSpeechRate(1.5);

    expect(cancelCount).toBeGreaterThanOrEqual(2);
    // Old cancelled utterance MUST NOT have triggered premature onEnd!
    expect(endedCount).toBe(0);
    // New utterance starts from mid-sentence (char 24+) at 1.5x speed!
    expect(spoken.length).toBe(2);
    expect(spoken[1].rate).toBe(1.5);
    expect(spoken[1].text.length).toBeLessThan(monologue.length);
    expect(monologue.endsWith(spoken[1].text)).toBe(true);

    // Simulate speaking further and changing speed again to 2.0x
    spoken[1].onboundary?.({ charIndex: 10 });
    setActiveSpeechRate(2.0);
    expect(endedCount).toBe(0);
    expect(spoken.length).toBe(3);
    expect(spoken[2].rate).toBe(2.0);
    expect(spoken[2].text.length).toBeLessThan(spoken[1].text.length);

    // Pause cleanly records progress, and final onend after completion notifies exactly once
    spoken[2].onend?.();
    expect(endedCount).toBe(1);
    expect(pauseActiveSpeech()).toBeNull();
  });
});
