import {
  fetchGeminiTtsAudio,
  fetchHuggingFaceTtsAudio,
  shouldUseLiveApi,
  type ServerHealth,
} from '@/lib/api.ts';
import { isDemoOnlyStaticHost } from '@/lib/environment.ts';
import type { AppSettings, StepPhase } from '@shared/types.ts';

interface CachedAudioAsset {
  bytes: Uint8Array;
  mimeType: string;
  objectUrl: string;
  decodedBuffer?: AudioBuffer;
}

export interface SpeechClockSnapshot {
  currentSec: number;
  durationSec: number;
  progress: number;
}

export interface SpeechStartTelemetry {
  durationSec: number;
  offsetSec: number;
  audioCtxState?: string;
  bufferRms?: number;
  rate: number;
}

interface ActiveSpeechTrack {
  gen: number;
  kind: 'webaudio' | 'htmlaudio' | 'browser';
  audioCtx?: AudioContext;
  source?: AudioBufferSourceNode;
  htmlAudio?: HTMLAudioElement;
  durationSec: number;
  baseOffsetSec: number;
  startedAtSec: number;
  playbackRate: number;
  bufferRms?: number;
  /** Live browser Web Speech state enabling mid-sentence speed changes without restarting from 0 */
  browserText?: string;
  browserCharOffset?: number;
  browserUtteranceToken?: number;
  browserOnEnd?: () => void;
}

let activeHtmlAudio: HTMLAudioElement | null = null;
let activeBufferSource: AudioBufferSourceNode | null = null;
let activeLevelRafId: number | null = null;
let activeSpeechTrack: ActiveSpeechTrack | null = null;
let sharedAudioCtx: AudioContext | null = null;
let speechGeneration = 0;

const ttsAssetCache = new Map<string, CachedAudioAsset>();
const inflightTtsRequests = new Map<string, Promise<CachedAudioAsset>>();

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * Synchronously creates & resumes a shared Web Audio API AudioContext inside a user gesture.
 * Unlike HTMLAudioElement.play() called after a slow async fetch (which browsers block with
 * NotAllowedError once the 5-second gesture window expires), an unlocked AudioContext stays
 * running indefinitely for the entire session so even first-time speaker loads always play!
 */
export function unlockAudioPlayback(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

/**
 * Returns the live playback clock (seconds & normalized [0..1] progress) of the currently
 * speaking commentary track so eye-gaze & pencil animations stay 100% locked to the audio!
 */
export function getActiveSpeechClock(): SpeechClockSnapshot | null {
  const tr = activeSpeechTrack;
  if (!tr || tr.gen !== speechGeneration) return null;

  if (tr.kind === 'webaudio' && tr.audioCtx) {
    const elapsedMedia = Math.max(0, tr.audioCtx.currentTime - tr.startedAtSec) * tr.playbackRate;
    const currentSec = Math.min(tr.durationSec, tr.baseOffsetSec + elapsedMedia);
    const durationSec = Math.max(0.05, tr.durationSec);
    return {
      currentSec,
      durationSec,
      progress: Math.max(0, Math.min(1, currentSec / durationSec)),
    };
  }

  if (tr.kind === 'htmlaudio' && tr.htmlAudio) {
    const durationSec =
      Number.isFinite(tr.htmlAudio.duration) && tr.htmlAudio.duration > 0
        ? tr.htmlAudio.duration
        : Math.max(0.05, tr.durationSec);
    const currentSec = Math.min(durationSec, tr.htmlAudio.currentTime || 0);
    return {
      currentSec,
      durationSec,
      progress: Math.max(0, Math.min(1, currentSec / durationSec)),
    };
  }

  // Browser Web Speech fallback estimate
  const nowSec = typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000;
  const elapsedMedia = Math.max(0, nowSec - tr.startedAtSec) * tr.playbackRate;
  const durationSec = Math.max(0.5, tr.durationSec);
  const currentSec = Math.min(durationSec, tr.baseOffsetSec + elapsedMedia);
  return {
    currentSec,
    durationSec,
    progress: Math.max(0, Math.min(1, currentSec / durationSec)),
  };
}

/**
 * Adjusts the playback speed of the active narration LIVE in place without restarting from 0:00!
 */
export function setActiveSpeechRate(rate: number): void {
  const tr = activeSpeechTrack;
  if (!tr || tr.gen !== speechGeneration) return;
  const clamped = Math.max(0.5, Math.min(2.2, rate));

  if (tr.kind === 'webaudio' && tr.audioCtx && tr.source) {
    const now = tr.audioCtx.currentTime;
    tr.baseOffsetSec = Math.min(
      tr.durationSec,
      tr.baseOffsetSec + Math.max(0, now - tr.startedAtSec) * tr.playbackRate,
    );
    tr.startedAtSec = now;
    tr.playbackRate = clamped;
    try {
      tr.source.playbackRate.setValueAtTime(clamped, now);
    } catch {
      tr.source.playbackRate.value = clamped;
    }
    return;
  }

  if (tr.kind === 'htmlaudio' && tr.htmlAudio) {
    tr.playbackRate = clamped;
    tr.htmlAudio.playbackRate = clamped;
    return;
  }

  // Browser fallback: apply rate change LIVE mid-sentence from the exact current character position!
  const nowSec = typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000;
  const curSec = Math.min(
    tr.durationSec,
    tr.baseOffsetSec + Math.max(0, nowSec - tr.startedAtSec) * tr.playbackRate,
  );
  tr.baseOffsetSec = curSec;
  tr.startedAtSec = nowSec;
  tr.playbackRate = clamped;

  if (tr.browserText && isSpeechSupported()) {
    const progress = Math.max(0, Math.min(0.98, curSec / Math.max(0.5, tr.durationSec)));
    const estimatedIdx = Math.floor(progress * tr.browserText.length);
    const baseIdx =
      typeof tr.browserCharOffset === 'number' && tr.browserCharOffset > 0
        ? Math.max(tr.browserCharOffset, Math.floor(estimatedIdx * 0.7))
        : estimatedIdx;
    const resumeIdx = snapBrowserResumeCharIndex(tr.browserText, baseIdx);
    const remaining = tr.browserText.slice(resumeIdx).trim();

    const nextToken = (tr.browserUtteranceToken ?? 0) + 1;
    tr.browserUtteranceToken = nextToken;
    tr.browserCharOffset = resumeIdx;

    if (!remaining) {
      const doneCb = tr.browserOnEnd;
      if (activeSpeechTrack?.gen === tr.gen) activeSpeechTrack = null;
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
      doneCb?.();
      return;
    }

    speakWithBrowserSpeech(remaining, {
      rate: clamped,
      isCurrent: () =>
        tr.gen === speechGeneration &&
        activeSpeechTrack === tr &&
        tr.browserUtteranceToken === nextToken,
      onCharBoundary: (relOffset) => {
        if (activeSpeechTrack === tr && tr.browserUtteranceToken === nextToken) {
          tr.browserCharOffset = Math.min(tr.browserText!.length, resumeIdx + relOffset);
        }
      },
      onEnd: () => {
        if (activeSpeechTrack === tr && tr.browserUtteranceToken === nextToken) {
          activeSpeechTrack = null;
          tr.browserOnEnd?.();
        }
      },
    });
  }
}

/**
 * Captures the exact playback position and cleanly pauses/stops active audio so resuming
 * continues from the exact same timestamp!
 */
export function pauseActiveSpeech(): SpeechClockSnapshot | null {
  const snap = getActiveSpeechClock();
  stopSpeaking();
  return snap;
}

export function stopSpeaking(): void {
  speechGeneration += 1;
  activeSpeechTrack = null;

  if (activeLevelRafId !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(activeLevelRafId);
    activeLevelRafId = null;
  }

  if (activeBufferSource) {
    try {
      activeBufferSource.onended = null;
      activeBufferSource.stop();
      activeBufferSource.disconnect();
    } catch {
      // ignore
    }
    activeBufferSource = null;
  }

  if (activeHtmlAudio) {
    try {
      activeHtmlAudio.onended = null;
      activeHtmlAudio.onerror = null;
      activeHtmlAudio.pause();
      activeHtmlAudio.currentTime = 0;
    } catch {
      // ignore
    }
    activeHtmlAudio = null;
  }

  if (isSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

function base64ToAudioAsset(audioBase64: string, mimeType: string): CachedAudioAsset {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const safeMime = mimeType || 'audio/wav';
  const blob = new Blob([bytes], { type: safeMime });
  return {
    bytes,
    mimeType: safeMime,
    objectUrl: URL.createObjectURL(blob),
  };
}

function storeCachedAsset(cacheKey: string, asset: CachedAudioAsset): void {
  if (ttsAssetCache.size >= 60) {
    const oldest = ttsAssetCache.keys().next().value;
    if (oldest) {
      const oldAsset = ttsAssetCache.get(oldest);
      if (oldAsset) URL.revokeObjectURL(oldAsset.objectUrl);
      ttsAssetCache.delete(oldest);
    }
  }
  ttsAssetCache.set(cacheKey, asset);
}

/**
 * Snaps a character offset cleanly so browser Web Speech resume never slices an ASCII word in half.
 */
export function snapBrowserResumeCharIndex(text: string, rawIndex: number): number {
  const clamped = Math.max(0, Math.min(text.length, Math.floor(rawIndex)));
  if (clamped === 0 || clamped >= text.length) return clamped;
  // If we landed mid-ASCII-word, step back to the start of that word
  let idx = clamped;
  while (idx > 0 && /[A-Za-z0-9'’-]/.test(text[idx - 1]) && /[A-Za-z0-9'’-]/.test(text[idx])) {
    idx -= 1;
  }
  return idx;
}

/**
 * Computes true RMS loudness across decoded PCM audio samples (0 = digital silence).
 */
export function computeAudioBufferRms(buffer: AudioBuffer): number {
  try {
    const channelCount = Math.max(1, buffer.numberOfChannels);
    const data = buffer.getChannelData(0);
    if (!data || data.length === 0) return 0;
    const step = Math.max(1, Math.floor(data.length / 8192));
    let sumSq = 0;
    let count = 0;
    for (let i = 0; i < data.length; i += step) {
      const s = data[i];
      sumSq += s * s;
      count += 1;
    }
    if (channelCount > 1 && count > 0 && sumSq === 0) {
      const ch1 = buffer.getChannelData(1);
      for (let i = 0; i < ch1.length; i += step) {
        sumSq += ch1[i] * ch1[i];
      }
    }
    return count > 0 ? Math.sqrt(sumSq / count) : 0;
  } catch {
    return 0;
  }
}

function splitBrowserFallbackSegments(
  text: string,
): Array<{ lang: 'ja-JP' | 'en-US'; text: string; startOffset: number }> {
  const hasJa = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/.test(text);
  if (!hasJa) return [{ lang: 'en-US', text, startOffset: 0 }];

  const parts: Array<{ lang: 'ja-JP' | 'en-US'; text: string; startOffset: number }> = [];
  const re =
    /"([A-Za-z][A-Za-z0-9'’\-,.;:!?() ]{1,240})"|(?<![A-Za-z0-9])([A-Za-z]{2,}(?:\s+[A-Za-z0-9'’\-,.]+){1,24})(?![A-Za-z0-9])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const beforeRaw = text.slice(last, m.index);
    const before = beforeRaw.trim();
    if (before) {
      const leadWs = beforeRaw.length - beforeRaw.trimStart().length;
      parts.push({ lang: 'ja-JP', text: before, startOffset: last + leadWs });
    }
    const en = (m[1] ?? m[2] ?? '').trim();
    if (en) {
      parts.push({ lang: 'en-US', text: en, startOffset: m.index });
    }
    last = m.index + m[0].length;
  }
  const tailRaw = text.slice(last);
  const tail = tailRaw.trim();
  if (tail) {
    const leadWs = tailRaw.length - tailRaw.trimStart().length;
    parts.push({ lang: 'ja-JP', text: tail, startOffset: last + leadWs });
  }
  return parts.length > 0 ? parts : [{ lang: 'ja-JP', text, startOffset: 0 }];
}

export function speakWithBrowserSpeech(
  text: string,
  options: {
    rate?: number;
    onEnd?: () => void;
    onCharBoundary?: (charOffset: number) => void;
    isCurrent?: () => boolean;
  } = {},
): void {
  if (!isSpeechSupported() || !text.trim()) {
    options.onEnd?.();
    return;
  }

  const gen = speechGeneration;
  const checkCurrent = () =>
    options.isCurrent ? options.isCurrent() : gen === speechGeneration;

  try {
    window.speechSynthesis.cancel();
    const segments = splitBrowserFallbackSegments(text);
    const voices = window.speechSynthesis.getVoices();
    const jaVoice = voices.find((v) => v.lang.startsWith('ja'));
    const enVoice = voices.find((v) => v.lang.startsWith('en'));
    const rate = Math.max(0.5, Math.min(2.2, options.rate ?? 1.02));

    let idx = 0;
    const speakNext = () => {
      if (!checkCurrent()) return;
      if (idx >= segments.length) {
        options.onEnd?.();
        return;
      }
      const seg = segments[idx++];
      const utterance = new SpeechSynthesisUtterance(seg.text);
      utterance.lang = seg.lang;
      utterance.rate = rate;
      const picked = seg.lang === 'en-US' ? enVoice : jaVoice;
      if (picked) utterance.voice = picked;
      utterance.onboundary = (ev) => {
        if (!checkCurrent()) return;
        if (typeof ev.charIndex === 'number') {
          options.onCharBoundary?.(seg.startOffset + ev.charIndex);
        }
      };
      utterance.onend = () => {
        if (!checkCurrent()) return;
        options.onCharBoundary?.(seg.startOffset + seg.text.length);
        speakNext();
      };
      utterance.onerror = () => {
        if (!checkCurrent()) return;
        speakNext();
      };
      window.speechSynthesis.speak(utterance);
    };
    speakNext();
  } catch {
    if (checkCurrent()) options.onEnd?.();
  }
}

async function resolveHfAudioAsset(
  text: string,
  settings?: AppSettings,
  phase?: StepPhase,
): Promise<CachedAudioAsset> {
  const voice = settings?.hfTtsVoice || 'F1';
  const cacheKey = `hf::${voice}::${phase ?? 'reading'}::${text}`;
  const cached = ttsAssetCache.get(cacheKey);
  if (cached) return cached;

  const inflight = inflightTtsRequests.get(cacheKey);
  if (inflight) return inflight;

  const req = fetchHuggingFaceTtsAudio({ text, voice, speed: 1.03, phase })
    .then(({ audioBase64, mimeType }) => {
      const asset = base64ToAudioAsset(audioBase64, mimeType);
      storeCachedAsset(cacheKey, asset);
      return asset;
    })
    .finally(() => {
      inflightTtsRequests.delete(cacheKey);
    });

  inflightTtsRequests.set(cacheKey, req);
  return req;
}

/**
 * Quietly pre-synthesizes and caches audio for upcoming commentary steps
 * so switching steps starts expressive Hugging Face playback with 0ms wait.
 */
export function prefetchCommentaryAudio(
  text: string,
  options: { settings?: AppSettings; health?: ServerHealth; phase?: StepPhase } = {},
): void {
  const clean = text.trim();
  if (!clean) return;
  if (isDemoOnlyStaticHost) return;
  const engine = options.settings?.ttsEngine ?? 'huggingface_tts';
  if (engine !== 'huggingface_tts') return;
  if (options.health && options.health.ok === false) return;
  void resolveHfAudioAsset(clean, options.settings, options.phase).catch(() => {
    // Silent prefetch failure; live playback will retry or report cleanly
  });
}

/** Shared resume calculation so every speech engine starts from the same position. */
function resolveBrowserSpeechResume(
  text: string,
  options: Pick<SpeakCommentaryOptions, 'startProgress' | 'startOffsetSec'>,
): { estDur: number; reqProg: number; sliceIdx: number; resumedText: string } {
  const estDur = Math.max(1.8, text.length * 0.14);
  const reqProg =
    typeof options.startProgress === 'number'
      ? Math.max(0, Math.min(0.92, options.startProgress))
      : typeof options.startOffsetSec === 'number'
        ? Math.max(0, Math.min(0.92, options.startOffsetSec / estDur))
        : 0;
  const sliceIdx =
    reqProg > 0.05 ? snapBrowserResumeCharIndex(text, Math.floor(text.length * reqProg)) : 0;
  return {
    estDur,
    reqProg,
    sliceIdx,
    resumedText: sliceIdx > 0 ? text.slice(sliceIdx).trim() || text : text,
  };
}

/** Start browser Web Speech as a fallback while keeping the live animation clock attached. */
function startBrowserFallback(
  gen: number,
  text: string,
  rate: number,
  options: SpeakCommentaryOptions,
  onEnd?: () => void,
): void {
  if (gen !== speechGeneration) return;
  const { estDur, reqProg, sliceIdx, resumedText } = resolveBrowserSpeechResume(text, options);
  const browserTrack: ActiveSpeechTrack = {
    gen,
    kind: 'browser',
    durationSec: estDur,
    baseOffsetSec: reqProg * estDur,
    startedAtSec: typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000,
    playbackRate: Math.max(0.5, Math.min(2.2, rate)),
    browserText: text,
    browserCharOffset: sliceIdx,
    browserUtteranceToken: 1,
    browserOnEnd: () => {
      if (gen === speechGeneration) onEnd?.();
    },
  };
  activeSpeechTrack = browserTrack;
  options.onStart?.('browser', {
    durationSec: estDur,
    offsetSec: reqProg * estDur,
    audioCtxState: 'browser_speech',
    rate: browserTrack.playbackRate,
  });
  speakWithBrowserSpeech(resumedText, {
    rate: browserTrack.playbackRate,
    isCurrent: () =>
      gen === speechGeneration &&
      activeSpeechTrack === browserTrack &&
      browserTrack.browserUtteranceToken === 1,
    onCharBoundary: (offset) => {
      if (activeSpeechTrack === browserTrack && browserTrack.browserUtteranceToken === 1) {
        browserTrack.browserCharOffset = Math.min(text.length, sliceIdx + offset);
      }
    },
    onEnd: () => {
      if (activeSpeechTrack === browserTrack && browserTrack.browserUtteranceToken === 1) {
        activeSpeechTrack = null;
        browserTrack.browserOnEnd?.();
      }
    },
  });
}

/** Last-resort guard for unexpected audio setup errors (e.g. Audio constructor unavailable). */
function reportAssetPlaybackFailure(
  gen: number,
  text: string,
  rate: number,
  options: SpeakCommentaryOptions,
  err: unknown,
): void {
  if (gen !== speechGeneration) return;
  const raw = err instanceof Error ? err.message.trim() : '';
  options.onError?.(raw || '音声の再生に失敗しました。');
  if (options.disableBrowserFallback) {
    options.onEnd?.();
  } else {
    startBrowserFallback(gen, text, rate, options, options.onEnd);
  }
}

/**
 * Unified commentary/tutor narrator:
 * 1. Default: Local AI Voice (`Style-Bert-VITS2` JP + `Supertonic-3` EN, 44.1kHz local ONNX, zero API key)
 * 2. Optional: Gemini 3.8 Flash TTS when selected & connected
 * 3. Fallback: Bilingual browser Web Speech API
 */
export interface SpeakCommentaryOptions {
  rate?: number;
  /** Dynamic speed getter consulted when audio finishes loading/decoding */
  getRate?: () => number;
  /** Resume from exact normalized progress [0..1] within the audio track */
  startProgress?: number;
  /** Resume from exact offset in seconds within the audio track */
  startOffsetSec?: number;
  settings?: AppSettings;
  health?: ServerHealth;
  style?: string;
  phase?: StepPhase;
  disableBrowserFallback?: boolean;
  onLoadingChange?: (loading: boolean) => void;
  onAudioLevel?: (level: number) => void;
  onStart?: (
    engineUsed: 'huggingface_tts' | 'gemini_tts' | 'browser',
    info?: SpeechStartTelemetry,
  ) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}

export async function speakCommentary(
  text: string,
  options: SpeakCommentaryOptions = {},
): Promise<void> {
  const clean = text.trim();
  if (!clean) {
    options.onEnd?.();
    return;
  }

  // Synchronously unlock Web Audio API inside the user gesture before any await!
  const audioCtx = unlockAudioPlayback();

  stopSpeaking();
  const gen = speechGeneration;
  const engine = options.settings?.ttsEngine ?? 'huggingface_tts';
  const readLiveRate = () =>
    Math.max(0.5, Math.min(2.2, options.getRate ? options.getRate() : (options.rate ?? 1)));

  const playAsset = async (
    asset: CachedAudioAsset,
    engineUsed: 'huggingface_tts' | 'gemini_tts',
  ): Promise<boolean> => {
    if (gen !== speechGeneration) return true;

    // Prefer Web Audio API AudioContext playback so long async fetches never hit HTMLAudio NotAllowedError
    // AND decoded AudioBuffers allow 0ms seek/resume + live glitch-free playbackRate changes!
    if (audioCtx) {
      try {
        if (audioCtx.state === 'suspended') {
          await Promise.race([
            audioCtx.resume(),
            new Promise<never>((_, reject) =>
              window.setTimeout(() => reject(new Error('AudioContext resume timed out')), 500),
            ),
          ]);
        }
        if (audioCtx.state !== 'running') {
          throw new Error(`AudioContext not running (${audioCtx.state})`);
        }
        let decoded = asset.decodedBuffer;
        if (!decoded) {
          // Copy underlying ArrayBuffer because decodeAudioData detaches its input buffer
          const copy = asset.bytes.slice().buffer;
          decoded = await audioCtx.decodeAudioData(copy);
          asset.decodedBuffer = decoded;
        }
        if (gen !== speechGeneration) return true;

        const playbackRate = readLiveRate();
        const durationSec = Math.max(0.05, decoded.duration);
        const requestedOffset =
          typeof options.startOffsetSec === 'number'
            ? options.startOffsetSec
            : typeof options.startProgress === 'number'
              ? options.startProgress * durationSec
              : 0;
        const offsetSec = Math.max(0, Math.min(Math.max(0, durationSec - 0.04), requestedOffset));

        const source = audioCtx.createBufferSource();
        source.buffer = decoded;
        source.playbackRate.value = playbackRate;
        activeBufferSource = source;

        const stopMeter = () => {
          if (activeLevelRafId !== null && typeof window !== 'undefined') {
            window.cancelAnimationFrame(activeLevelRafId);
            activeLevelRafId = null;
          }
          options.onAudioLevel?.(0);
        };

        if (options.onAudioLevel && typeof window !== 'undefined') {
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          analyser.connect(audioCtx.destination);
          const timeData = new Float32Array(analyser.fftSize);
          const pumpLevel = () => {
            if (gen !== speechGeneration || activeBufferSource !== source) {
              stopMeter();
              return;
            }
            analyser.getFloatTimeDomainData(timeData);
            let sum = 0;
            for (let i = 0; i < timeData.length; i++) {
              sum += timeData[i] * timeData[i];
            }
            const rms = Math.sqrt(sum / timeData.length);
            options.onAudioLevel?.(Math.min(1, rms * 4.2));
            activeLevelRafId = window.requestAnimationFrame(pumpLevel);
          };
          activeLevelRafId = window.requestAnimationFrame(pumpLevel);
        } else {
          source.connect(audioCtx.destination);
        }

        source.onended = () => {
          if (activeBufferSource === source) activeBufferSource = null;
          if (activeSpeechTrack?.gen === gen) activeSpeechTrack = null;
          stopMeter();
          if (gen === speechGeneration) options.onEnd?.();
        };

        const bufferRms = computeAudioBufferRms(decoded);
        activeSpeechTrack = {
          gen,
          kind: 'webaudio',
          audioCtx,
          source,
          durationSec,
          baseOffsetSec: offsetSec,
          startedAtSec: audioCtx.currentTime,
          playbackRate,
          bufferRms,
        };

        options.onStart?.(engineUsed, {
          durationSec,
          offsetSec,
          audioCtxState: audioCtx.state,
          bufferRms,
          rate: playbackRate,
        });
        source.start(0, offsetSec);
        return true;
      } catch {
        // Fall through to HTMLAudioElement if decodeAudioData fails on any codec
      }
    }

    if (gen !== speechGeneration) return true;
    const htmlRate = readLiveRate();
    const audio = new Audio(asset.objectUrl);
    audio.playbackRate = htmlRate;
    activeHtmlAudio = audio;
    let playFailed = false;
    const estDuration = Math.max(1.0, clean.length * 0.14);

    audio.onloadedmetadata = () => {
      if (gen !== speechGeneration) return;
      const realDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : estDuration;
      const reqOff =
        typeof options.startOffsetSec === 'number'
          ? options.startOffsetSec
          : typeof options.startProgress === 'number'
            ? options.startProgress * realDur
            : 0;
      const clampedOff = Math.max(0, Math.min(Math.max(0, realDur - 0.05), reqOff));
      if (clampedOff > 0.02) {
        try {
          audio.currentTime = clampedOff;
        } catch {
          // ignore
        }
      }
      if (activeSpeechTrack?.gen === gen) {
        activeSpeechTrack.durationSec = realDur;
        activeSpeechTrack.baseOffsetSec = clampedOff;
      }
    };
    audio.onended = () => {
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      if (activeSpeechTrack?.gen === gen) activeSpeechTrack = null;
      if (gen === speechGeneration) options.onEnd?.();
    };
    const handlePlaybackFailure = () => {
      // `error` and a rejected play() can describe the same failure: handle it exactly once.
      if (playFailed) return;
      playFailed = true;
      if (activeHtmlAudio === audio) activeHtmlAudio = null;
      if (activeSpeechTrack?.gen === gen) activeSpeechTrack = null;
      if (gen !== speechGeneration) return;
      if (options.disableBrowserFallback) {
        options.onError?.('音声の再生に失敗しました。ブラウザの音声再生許可を確認してください。');
        options.onEnd?.();
      } else {
        startBrowserFallback(gen, clean, htmlRate, options, options.onEnd);
      }
    };
    audio.onerror = handlePlaybackFailure;

    const initOffset =
      typeof options.startOffsetSec === 'number'
        ? options.startOffsetSec
        : typeof options.startProgress === 'number'
          ? options.startProgress * estDuration
          : 0;
    activeSpeechTrack = {
      gen,
      kind: 'htmlaudio',
      htmlAudio: audio,
      durationSec: estDuration,
      baseOffsetSec: initOffset,
      startedAtSec: typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000,
      playbackRate: htmlRate,
    };
    options.onStart?.(engineUsed, {
      durationSec: estDuration,
      offsetSec: initOffset,
      audioCtxState: 'htmlaudio',
      rate: htmlRate,
    });
    try {
      await audio.play();
    } catch {
      // Autoplay can be blocked (NotAllowedError) or interrupted (AbortError).
      // Never leave callers with an unhandled rejection or a stuck loading state.
      handlePlaybackFailure();
    }
    return true;
  };

  // 1. Local AI Voice (Style-Bert-VITS2 JP + Supertonic-3 EN)
  if (engine === 'huggingface_tts' && !isDemoOnlyStaticHost && options.health?.ok !== false) {
    options.onLoadingChange?.(true);
    try {
      const asset = await resolveHfAudioAsset(clean, options.settings, options.phase);
      options.onLoadingChange?.(false);
      if (gen !== speechGeneration) return;
      try {
        await playAsset(asset, 'huggingface_tts');
      } catch (err) {
        reportAssetPlaybackFailure(gen, clean, readLiveRate(), options, err);
      }
      return;
    } catch (err) {
      options.onLoadingChange?.(false);
      if (gen !== speechGeneration) return;
      const errMsg = err instanceof Error ? err.message : 'ローカル音声の生成に失敗しました。';
      options.onError?.(errMsg);
      if (options.disableBrowserFallback) {
        options.onEnd?.();
        return;
      }
    }
  }

  // 2. Gemini 3.8 TTS (optional when explicitly selected & API connected)
  const useGeminiTts =
    engine === 'gemini_tts' &&
    options.health &&
    shouldUseLiveApi(options.settings!, options.health);

  if (useGeminiTts && options.settings) {
    options.onLoadingChange?.(true);
    try {
      const voice = options.settings.geminiTtsVoice || 'Zephyr';
      const cacheKey = `gemini::${voice}::${clean}`;
      let asset = ttsAssetCache.get(cacheKey);

      if (!asset) {
        const { audioBase64, mimeType } = await fetchGeminiTtsAudio({
          settings: options.settings,
          text: clean,
          voice,
          style: options.style,
        });
        asset = base64ToAudioAsset(audioBase64, mimeType);
        storeCachedAsset(cacheKey, asset);
      }

      options.onLoadingChange?.(false);
      if (gen !== speechGeneration) return;
      try {
        await playAsset(asset, 'gemini_tts');
      } catch (err) {
        reportAssetPlaybackFailure(gen, clean, readLiveRate(), options, err);
      }
      return;
    } catch (err) {
      options.onLoadingChange?.(false);
      if (gen !== speechGeneration) return;
      options.onError?.(err instanceof Error ? err.message : 'Gemini TTS の音声生成に失敗しました。');
      if (options.disableBrowserFallback) {
        options.onEnd?.();
        return;
      }
    }
  }

  if (gen !== speechGeneration) return;
  const { estDur, reqProg, sliceIdx, resumedText } = resolveBrowserSpeechResume(clean, options);
  const browserRate = readLiveRate();
  const browserTrack: ActiveSpeechTrack = {
    gen,
    kind: 'browser',
    durationSec: estDur,
    baseOffsetSec: reqProg * estDur,
    startedAtSec: typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000,
    playbackRate: browserRate,
    browserText: clean,
    browserCharOffset: sliceIdx,
    browserUtteranceToken: 1,
    browserOnEnd: () => {
      if (gen === speechGeneration) options.onEnd?.();
    },
  };
  activeSpeechTrack = browserTrack;
  options.onStart?.('browser', {
    durationSec: estDur,
    offsetSec: reqProg * estDur,
    audioCtxState: 'browser_speech',
    rate: browserRate,
  });
  speakWithBrowserSpeech(resumedText, {
    rate: browserRate,
    isCurrent: () =>
      gen === speechGeneration &&
      activeSpeechTrack === browserTrack &&
      browserTrack.browserUtteranceToken === 1,
    onCharBoundary: (relOffset) => {
      if (activeSpeechTrack === browserTrack && browserTrack.browserUtteranceToken === 1) {
        browserTrack.browserCharOffset = Math.min(clean.length, sliceIdx + relOffset);
      }
    },
    onEnd: () => {
      if (activeSpeechTrack === browserTrack && browserTrack.browserUtteranceToken === 1) {
        activeSpeechTrack = null;
        browserTrack.browserOnEnd?.();
      }
    },
  });
}

// --- Browser SpeechRecognition (Voice Input for Hands-Free Q&A Conversation) ---

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [index: number]: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as SpeechRecognitionCtor | null;
}

export function isVoiceInputSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export interface VoiceRecognitionHandle {
  stop: () => void;
}

export function startVoiceRecognition(callbacks: {
  onInterim?: (transcript: string) => void;
  onFinal: (transcript: string) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
}): VoiceRecognitionHandle | null {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError?.('このブラウザは音声認識に対応していません。テキスト入力をご利用ください。');
    return null;
  }

  try {
    const rec = new Ctor();
    rec.lang = 'ja-JP';
    rec.continuous = false;
    rec.interimResults = true;

    let finalTranscript = '';

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const part = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalTranscript += part;
        } else {
          interim += part;
        }
      }
      if (interim || finalTranscript) {
        callbacks.onInterim?.((finalTranscript + interim).trim());
      }
    };

    rec.onerror = (event) => {
      if (event.error === 'not-allowed') {
        callbacks.onError?.('マイクの使用が許可されていません。ブラウザのマイク権限を確認してください。');
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        callbacks.onError?.(`音声認識エラー: ${event.error}`);
      }
    };

    rec.onend = () => {
      const cleaned = finalTranscript.trim();
      if (cleaned) {
        callbacks.onFinal(cleaned);
      }
      callbacks.onEnd?.();
    };

    rec.start();
    return {
      stop: () => {
        try {
          rec.stop();
        } catch {
          // ignore
        }
      },
    };
  } catch {
    callbacks.onError?.('音声認識を開始できませんでした。');
    return null;
  }
}
