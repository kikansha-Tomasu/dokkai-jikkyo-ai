import {
  getActiveSpeechClock,
  setActiveSpeechRate,
  speakCommentary,
  stopSpeaking,
} from '@/lib/speech.ts';
import { DEFAULT_SETTINGS } from '@/lib/storage.ts';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api.ts')>();
  return {
    ...actual,
    fetchHuggingFaceTtsAudio: vi.fn(async () => ({
      audioBase64: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
      mimeType: 'audio/wav',
    })),
  };
});

interface FakeAudioElement {
  playbackRate: number;
  duration: number;
  currentTime: number;
  onloadedmetadata: (() => void) | null;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  play: () => Promise<void>;
  pause: () => void;
}

interface MockUtterance {
  text: string;
  rate: number;
  onboundary: ((ev: { charIndex: number }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

describe('commentary playback resilience', () => {
  const originalAudio = globalThis.Audio;
  const originalUtterance = globalThis.SpeechSynthesisUtterance;
  const originalWindow = globalThis.window;

  afterEach(() => {
    stopSpeaking();
    Object.defineProperty(globalThis, 'Audio', {
      value: originalAudio,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: originalUtterance,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
    vi.clearAllMocks();
  });

  it('turns a blocked HTMLAudio play() into a reported error without an unhandled rejection', async () => {
    const played: FakeAudioElement[] = [];
    class FakeAudio implements FakeAudioElement {
      playbackRate = 1;
      duration = NaN;
      currentTime = 0;
      onloadedmetadata: (() => void) | null = null;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        played.push(this);
      }
      play() {
        return Promise.reject(new Error('NotAllowedError: autoplay blocked'));
      }
      pause() {
        // no-op
      }
    }
    Object.defineProperty(globalThis, 'Audio', {
      value: FakeAudio,
      configurable: true,
      writable: true,
    });

    const onError = vi.fn();
    const onEnd = vi.fn();
    await expect(
      speakCommentary('設問を先読みします。', {
        settings: { ...DEFAULT_SETTINGS, ttsEngine: 'huggingface_tts' },
        disableBrowserFallback: true,
        onError,
        onEnd,
      }),
    ).resolves.toBeUndefined();

    expect(played).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toContain('再生に失敗');
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('does not report twice when onerror fires before play() rejects', async () => {
    class FakeAudio implements FakeAudioElement {
      playbackRate = 1;
      duration = NaN;
      currentTime = 0;
      onloadedmetadata: (() => void) | null = null;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play() {
        // Media decode failure emits `error` first, then play() rejects.
        this.onerror?.();
        return Promise.reject(new Error('NotSupportedError'));
      }
      pause() {
        // no-op
      }
    }
    Object.defineProperty(globalThis, 'Audio', {
      value: FakeAudio,
      configurable: true,
      writable: true,
    });

    const onError = vi.fn();
    const onEnd = vi.fn();
    await expect(
      speakCommentary('設問を先読みします。', {
        settings: { ...DEFAULT_SETTINGS, ttsEngine: 'huggingface_tts' },
        disableBrowserFallback: true,
        onError,
        onEnd,
      }),
    ).resolves.toBeUndefined();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('completes after a live rate change during the browser fallback', async () => {
    class FakeAudio implements FakeAudioElement {
      playbackRate = 1;
      duration = NaN;
      currentTime = 0;
      onloadedmetadata: (() => void) | null = null;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play() {
        return Promise.reject(new Error('NotAllowedError: autoplay blocked'));
      }
      pause() {
        // no-op
      }
    }
    Object.defineProperty(globalThis, 'Audio', {
      value: FakeAudio,
      configurable: true,
      writable: true,
    });

    const spoken: MockUtterance[] = [];
    class FakeUtterance implements MockUtterance {
      text: string;
      rate = 1;
      onboundary: ((ev: { charIndex: number }) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    const fakeSynthesis = {
      cancel: () => {
        const prev = spoken[spoken.length - 1];
        prev?.onerror?.();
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

    const onError = vi.fn();
    const onEnd = vi.fn();
    const text = '設問を先読みします。続けて筆者の主張を確認しましょう。';
    await speakCommentary(text, {
      settings: { ...DEFAULT_SETTINGS, ttsEngine: 'huggingface_tts' },
      onError,
      onEnd,
    });

    // Fallback is silent by design: the user hears browser speech instead of an error banner.
    expect(onError).not.toHaveBeenCalled();
    expect(spoken).toHaveLength(1);

    spoken[0].onboundary?.({ charIndex: 10 });
    setActiveSpeechRate(1.5);
    expect(spoken).toHaveLength(2);
    expect(onEnd).not.toHaveBeenCalled();

    spoken[1].onend?.();
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('resumes the browser fallback from the requested progress instead of replaying from the start', async () => {
    class FakeAudio implements FakeAudioElement {
      playbackRate = 1;
      duration = NaN;
      currentTime = 0;
      onloadedmetadata: (() => void) | null = null;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play() {
        return Promise.reject(new Error('NotAllowedError: autoplay blocked'));
      }
      pause() {
        // no-op
      }
    }
    Object.defineProperty(globalThis, 'Audio', {
      value: FakeAudio,
      configurable: true,
      writable: true,
    });

    const spoken: MockUtterance[] = [];
    class FakeUtterance implements MockUtterance {
      text: string;
      rate = 1;
      onboundary: ((ev: { charIndex: number }) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(text: string) {
        this.text = text;
      }
    }
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', {
      value: FakeUtterance,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        speechSynthesis: {
          cancel: () => spoken[spoken.length - 1]?.onerror?.(),
          getVoices: () => [{ lang: 'ja-JP' }, { lang: 'en-US' }],
          speak: (u: MockUtterance) => spoken.push(u),
        },
      },
      configurable: true,
      writable: true,
    });

    const onStart = vi.fn();
    const text = '第2段落冒頭の逆接「しかし」を読んで四角で囲む。ここから筆者の主張が始まるので丁寧に確認しよう。';
    await speakCommentary(text, {
      settings: { ...DEFAULT_SETTINGS, ttsEngine: 'huggingface_tts' },
      startProgress: 0.45,
      onStart,
    });

    expect(spoken).toHaveLength(1);
    expect(spoken[0].text.length).toBeLessThan(text.length);
    expect(text.endsWith(spoken[0].text)).toBe(true);
    const clock = getActiveSpeechClock();
    expect(clock?.progress).toBeGreaterThanOrEqual(0.4);
    expect(clock?.progress).toBeLessThan(0.55);
    expect(onStart).toHaveBeenCalledWith(
      'browser',
      expect.objectContaining({ offsetSec: expect.any(Number), rate: expect.any(Number) }),
    );
  });
});
