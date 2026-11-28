import { env, pipeline } from '@huggingface/transformers';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { HfTtsVoice, StepPhase } from '../shared/types.ts';
import {
  applyBracketSensitiveJapaneseReadings,
  convertJapaneseChunkToAccurateReading,
  getJapaneseTokenizer,
  prepareJapaneseForStyleBertVits2,
} from './japaneseReading.ts';
import {
  getSbv2Status,
  isSbv2Available,
  isSbv2SpeakerCached,
  synthesizeJapaneseWithSbv2,
  warmupSbv2,
  type Sbv2SpeakerId,
} from './sbv2Bridge.ts';

export const HF_TTS_MODEL_ID = 'open-world-group/Supertonic-3-ONNX';
export const HF_HYBRID_MODEL_LABEL = 'Style-Bert-VITS2 × Supertonic-3';
const HF_VOICES_BASE_URL = `https://huggingface.co/${HF_TTS_MODEL_ID}/resolve/main/voices`;
const VALID_VOICES = new Set<HfTtsVoice>(['F1', 'F2', 'M1', 'M2']);

const CACHE_ROOT = path.resolve(process.cwd(), '.hf-cache');
const VOICE_CACHE_DIR = path.join(CACHE_ROOT, 'voices');
const WAV_DISK_CACHE_DIR = path.join(CACHE_ROOT, 'wav-cache');
const WAV_CACHE_VERSION = 'sbv2-hybrid-v5';
// Each unique text produces a new WAV. Bound the disk cache so repeated
// synthesis cannot fill the volume over a long-running session.
const MAX_WAV_CACHE_FILES = 500;
const MAX_WAV_CACHE_BYTES = 250 * 1024 * 1024;
env.cacheDir = CACHE_ROOT;

interface VoiceProfile {
  sbv2Speaker: Sbv2SpeakerId;
  sbv2Style: 'Neutral' | 'Happy';
  sbv2StyleWeight: number;
  sbv2SdpRatio: number;
  sbv2Noise: number;
  sbv2NoiseW: number;
  /** Matched Supertonic-3 voice for native English quotes & non-SBV2 fallback */
  supertonicVoice: string;
}

// Balanced 2x2 speaker roster matching gender count and acoustic traits:
// - Bright & clear (non-JVNV JP-Extra narrator pair):
//   F1 (amitaro_normal JP + F3 EN) <-> M1 (Sakura_Tokujiro JP + M1 EN)
// - Calm & logical (JVNV pair):
//   F2 (jvnv-F1-jp JP + F4 EN) <-> M2 (jvnv-M2-jp JP + M4 EN)
const VOICE_PROFILES: Record<HfTtsVoice, VoiceProfile> = {
  F1: {
    sbv2Speaker: 'amitaro_normal',
    sbv2Style: 'Neutral',
    sbv2StyleWeight: 1.0,
    sbv2SdpRatio: 0.26,
    sbv2Noise: 0.55,
    sbv2NoiseW: 0.72,
    supertonicVoice: 'F3',
  },
  F2: {
    sbv2Speaker: 'jvnv-F1-jp',
    sbv2Style: 'Neutral',
    sbv2StyleWeight: 1.0,
    sbv2SdpRatio: 0.25,
    sbv2Noise: 0.55,
    sbv2NoiseW: 0.72,
    supertonicVoice: 'F4',
  },
  M1: {
    sbv2Speaker: 'Sakura_Tokujiro',
    sbv2Style: 'Neutral',
    sbv2StyleWeight: 1.0,
    sbv2SdpRatio: 0.25,
    sbv2Noise: 0.55,
    sbv2NoiseW: 0.72,
    supertonicVoice: 'M1',
  },
  M2: {
    sbv2Speaker: 'jvnv-M2-jp',
    sbv2Style: 'Neutral',
    sbv2StyleWeight: 1.0,
    sbv2SdpRatio: 0.25,
    sbv2Noise: 0.55,
    sbv2NoiseW: 0.72,
    supertonicVoice: 'M4',
  },
};

function resolveEffectiveProfile(voice: HfTtsVoice): VoiceProfile {
  const base = VOICE_PROFILES[voice];
  // Gracefully fall back to bundled JVNV speakers if custom non-JVNV models aren't cached on a fresh machine
  if (base.sbv2Speaker === 'amitaro_normal' && !isSbv2SpeakerCached('amitaro_normal')) {
    return {
      ...base,
      sbv2Speaker: 'jvnv-F1-jp',
      sbv2Style: 'Happy',
      sbv2StyleWeight: 0.78,
    };
  }
  if (base.sbv2Speaker === 'Sakura_Tokujiro' && !isSbv2SpeakerCached('Sakura_Tokujiro')) {
    return {
      ...base,
      sbv2Speaker: 'jvnv-M1-jp',
      sbv2Style: 'Neutral',
      sbv2StyleWeight: 1.0,
    };
  }
  return base;
}

export interface SpeechChunk {
  lang: 'ja' | 'en';
  text: string;
  /** Pause in milliseconds appended after this chunk */
  pauseAfterMs: number;
}

export interface HfTtsResult {
  audioBase64: string;
  mimeType: string;
  sampleRate: number;
  durationSec: number;
  model: string;
  voice: HfTtsVoice;
  chunkCount: number;
  cached: boolean;
}

type TtsPipelineFn = (
  text: string,
  options: {
    speaker_embeddings: Float32Array | string;
    num_inference_steps?: number;
    speed?: number;
  },
) => Promise<{ audio: Float32Array; sampling_rate: number }>;

let pipelinePromise: Promise<TtsPipelineFn> | null = null;
let pipelineReady = false;
let lastLoadError: string | null = null;

// Serial queue so ONNX Runtime sessions never contend concurrently
let inferenceQueue: Promise<unknown> = Promise.resolve();

const voiceBufferCache = new Map<string, Float32Array>();
const wavResultCache = new Map<string, Omit<HfTtsResult, 'cached'>>();
const MAX_WAV_CACHE = 80;

export function normalizeHfVoice(raw?: string): HfTtsVoice {
  if (raw === 'F3') return 'F1';
  if (raw && VALID_VOICES.has(raw as HfTtsVoice)) {
    return raw as HfTtsVoice;
  }
  return 'F1';
}

export function getHfTtsStatus(): {
  model: string;
  ready: boolean;
  loading: boolean;
  readyVoices: HfTtsVoice[];
  error: string | null;
} {
  const sbv2 = getSbv2Status();
  const usingHybrid = sbv2.available;
  const loadedSet = new Set(sbv2.loadedSpeakers);
  const readyVoices = (['F1', 'F2', 'M1', 'M2'] as HfTtsVoice[]).filter((v) => {
    if (!usingHybrid) return pipelineReady;
    return loadedSet.has(resolveEffectiveProfile(v).sbv2Speaker);
  });
  return {
    model: usingHybrid ? HF_HYBRID_MODEL_LABEL : HF_TTS_MODEL_ID,
    ready: usingHybrid ? sbv2.ready || pipelineReady : pipelineReady,
    loading: Boolean(pipelinePromise && !pipelineReady),
    readyVoices,
    error: lastLoadError ?? sbv2.error,
  };
}

/**
 * Normalizes Japanese exam symbols (＝, ⇔, →, ◎, ×, ①-④, etc.) into natural spoken phrasing
 * while keeping English words and punctuation crisp for native English pronunciation.
 */
export function normalizeTextForSpeech(raw: string): string {
  let s = raw.trim();
  if (!s) return '';

  // Temporarily protect quoted ASCII English spans so Japanese symbol/ellipsis rules never corrupt them
  const protectedEnQuotes: string[] = [];
  s = s.replace(/"([A-Za-z][A-Za-z0-9'’\-,.;:!?() ]{0,260})"/g, (_, inner: string) => {
    const cleanedInner = inner
      .replace(/\s*\.\.\.\s*$/g, '')
      .replace(/\s*\.\.\.\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();
    const token = `__ENQ_${protectedEnQuotes.length}__`;
    protectedEnQuotes.push(`"${cleanedInner}"`);
    return token;
  });

  // Apply bracket/symbol-sensitive Japanese exam & classical/Kanbun readings BEFORE stripping brackets
  s = applyBracketSensitiveJapaneseReadings(s);

  // Replace circled numbers with natural Japanese readings (skip comma right before a particle)
  const circled: Record<string, string> = {
    '①': '1番',
    '②': '2番',
    '③': '3番',
    '④': '4番',
    '⑤': '5番',
    '⑥': '6番',
  };
  s = s.replace(/([①-⑥])(?=[はがのをにとでも])/g, (_, m: string) => circled[m] ?? m);
  s = s.replace(/[①-⑥]/g, (m) => `${circled[m] ?? m}、`);

  // Replace exam annotation symbols with natural spoken words
  s = s
    .replace(/（＋）|\(\+\)|\(＋\)/g, 'プラス')
    .replace(/（−）|\(-\)|\(−\)|（－）/g, 'マイナス')
    .replace(/＋/g, '、プラス、')
    .replace(/⇔/g, '、対比、')
    .replace(/＝/g, '、イコール、')
    .replace(/⇒|→/g, '、から、')
    .replace(/◎/g, '、正解の二重丸、')
    .replace(/×/g, '、バツ、')
    .replace(/STEP\s*(\d+)/gi, 'ステップ$1')
    .replace(/――|——|…+|\.\.\./g, '、')
    .replace(/：/g, '、')
    // Parenthetical English verb glosses like (〜を統合する) -> 、統合する、
    .replace(/[（(][〜～]を([^）)]+)[）)]/g, '、$1、')
    .replace(/[（(][〜～]([^）)]+)[）)]/g, '、$1、')
    .replace(/[「『][〜～]([^」』]+)[」』]/g, '、$1、')
    .replace(/[〜～]/g, '、')
    // Middle dot: keep Katakana loanwords seamless, use pause between Japanese words
    .replace(/(?<=[\u30A0-\u30FF])・(?=[\u30A0-\u30FF])/g, '')
    .replace(/・/g, '、')
    .replace(/【([^】]+)】/g, '$1。')
    // Quotes: add a gentle pause before opening quote and before standalone copula (`だ`/`です`), never before particles or `だけ`
    .replace(/[「『]/g, '、')
    .replace(/[」』](?=だ(?:[！!。、ねよぞ]|$)|です)/g, '、')
    .replace(/[」』]/g, '')
    .replace(/（([^）]+)）/g, '、$1、')
    // ASCII parens wrapping Japanese gloss vs English word like V(becomes)
    .replace(/\(([^()]*[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF][^()]*)\)/g, '、$1、')
    .replace(/\(([A-Za-z][A-Za-z0-9'’\-, ]+)\)/g, ' $1 ')
    .replace(/\s+/g, ' ')
    .replace(/、{2,}/g, '、')
    .replace(/、([。！？])/g, '$1')
    .replace(/([。！？])、/g, '$1')
    .replace(/^[、。]+/, '')
    .trim();

  // Restore protected English quotes
  s = s.replace(/__ENQ_(\d+)__/g, (_, idx) => protectedEnQuotes[Number(idx)] ?? '');

  return s;
}

const HAS_JAPANESE_RE = /[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF\u3400-\u4DBF]/;
const COMMON_SHORT_EN_WORDS = new Set([
  'it',
  'is',
  'of',
  'to',
  'in',
  'on',
  'as',
  'by',
  'or',
  'an',
  'we',
  'he',
  'at',
  'do',
  'be',
  'so',
  'no',
  'if',
  'us',
  'my',
]);

/**
 * Splits Japanese, English, or mixed Japanese+English exam commentary into clean,
 * natural language-tagged chunks (`ja` max ~95 chars, `en` max ~200 chars) so both
 * Japanese narration and quoted English passages are pronounced natively by Supertonic-3!
 */
export function splitBilingualSpeechChunks(rawText: string): SpeechChunk[] {
  const text = normalizeTextForSpeech(rawText);
  if (!text) return [];

  // Pure English (no Japanese characters at all)
  if (!HAS_JAPANESE_RE.test(text)) {
    return splitLongChunk(text, 'en', 200, 180);
  }

  // Mixed Japanese + English: detect quoted English phrases, multi-word / 3+ letter English spans,
  // or standalone common 2-letter lowercase English words (e.g. `it`, `is`, `of`).
  // Keep short uppercase exam labels like A, B, Q1, Q2, S, V, AI, SNS inside the Japanese flow.
  const englishSpanRe =
    /"([A-Za-z][A-Za-z0-9'’\-,.;:!?() ]{1,260})"|(?<![A-Za-z0-9])([A-Za-z]{2,}(?:['’][A-Za-z]+)?(?:\s+[A-Za-z0-9'’\-,.]+){1,30}|[A-Za-z]{2,}(?:['’][A-Za-z]+)?)(?![A-Za-z0-9])/g;

  const rawSegments: Array<{ lang: 'ja' | 'en'; text: string }> = [];
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = englishSpanRe.exec(text)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const isQuoted = match[1] !== undefined;
    const enContent = (match[1] ?? match[2] ?? '').trim();

    // Skip trivial uppercase exam abbreviations like "WPM", "AI", "PDF", "SVOC", "DMN", "SNS"
    const isShortAcronym = /^[A-Z]{2,4}$/.test(enContent);
    const isUnquotedTwoLetterNonWord =
      !isQuoted && enContent.length === 2 && !COMMON_SHORT_EN_WORDS.has(enContent);
    if (!enContent || isShortAcronym || isUnquotedTwoLetterNonWord) {
      continue;
    }

    const before = text.slice(lastIdx, start).trim();
    if (before) {
      rawSegments.push({ lang: 'ja', text: before });
    }
    rawSegments.push({ lang: 'en', text: enContent });
    lastIdx = end;
  }

  const tail = text.slice(lastIdx).trim();
  if (tail) {
    rawSegments.push({ lang: 'ja', text: tail });
  }

  // Merge adjacent segments of the same language
  const merged: Array<{ lang: 'ja' | 'en'; text: string }> = [];
  for (const seg of rawSegments) {
    const cleaned = seg.text.replace(/^[,、。.\s]+/, '').trim();
    if (!cleaned) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.lang === seg.lang) {
      prev.text = seg.lang === 'en' ? `${prev.text} ${cleaned}` : `${prev.text}${cleaned}`;
    } else {
      merged.push({ lang: seg.lang, text: cleaned });
    }
  }

  const result: SpeechChunk[] = [];
  for (let i = 0; i < merged.length; i++) {
    const seg = merged[i];
    const next = merged[i + 1];
    const maxLen = seg.lang === 'ja' ? 95 : 200;
    const continuesAcrossLang = Boolean(next && next.lang !== seg.lang);
    const endPause = !next ? 0 : continuesAcrossLang ? 75 : 160;
    const subChunks = splitLongChunk(seg.text, seg.lang, maxLen, endPause, continuesAcrossLang);
    result.push(...subChunks);
  }

  return result;
}

/**
 * Full speech-preparation pipeline for Supertonic-3:
 * 1. Normalizes exam symbols and splits into native Japanese (`ja`) and English (`en`) chunks.
 * 2. Converts every Japanese chunk into accurate kana reading (curated exam/classical/Kanbun
 *    dictionary + historical kana -> modern kana + kuromoji IPAdic morphological analysis)
 *    so Supertonic-3 never misreads Kanji or historical kana orthography.
 */
export async function prepareTaggedSpeechChunks(rawText: string): Promise<SpeechChunk[]> {
  const baseChunks = splitBilingualSpeechChunks(rawText);
  const prepared: SpeechChunk[] = [];

  for (let i = 0; i < baseChunks.length; i++) {
    const chunk = baseChunks[i];
    const next = baseChunks[i + 1];
    if (chunk.lang === 'en') {
      prepared.push(chunk);
      continue;
    }

    const reading = (await convertJapaneseChunkToAccurateReading(chunk.text))
      .replace(/\s+/g, '')
      .replace(/、{2,}/g, '、')
      .replace(/、([。！？])/g, '$1')
      .replace(/([。！？])、/g, '$1')
      .replace(/^[、。]+/, '')
      .trim();

    if (!reading) continue;

    const continuesIntoEn = Boolean(next && next.lang === 'en');
    // Kana expansion can lengthen Kanji-dense chunks; re-split gracefully so Supertonic-3 stays crisp
    if (reading.length > 115) {
      prepared.push(...splitLongChunk(reading, 'ja', 105, chunk.pauseAfterMs, continuesIntoEn));
    } else {
      prepared.push({
        lang: 'ja',
        text: ensureTrailingPunctuation(reading, 'ja', continuesIntoEn),
        pauseAfterMs: chunk.pauseAfterMs,
      });
    }
  }

  return prepared;
}

function splitLongChunk(
  text: string,
  lang: 'ja' | 'en',
  maxChars: number,
  finalPauseMs: number,
  continuesMidSentence = false,
): SpeechChunk[] {
  const clean = text.trim();
  if (!clean) return [];

  // Split by sentence boundaries first
  const sentenceParts =
    lang === 'ja'
      ? clean.split(/(?<=[。！？])/).map((p) => p.trim()).filter(Boolean)
      : clean.split(/(?<=[.!?])\s+/).map((p) => p.trim()).filter(Boolean);

  const pieces: string[] = [];
  for (const sent of sentenceParts) {
    if (sent.length <= maxChars) {
      const prev = pieces[pieces.length - 1];
      if (prev && prev.length + sent.length + 1 <= maxChars) {
        pieces[pieces.length - 1] = lang === 'en' ? `${prev} ${sent}` : `${prev}${sent}`;
      } else {
        pieces.push(sent);
      }
      continue;
    }

    // Sub-split overly long sentences along commas / clauses
    const subParts =
      lang === 'ja'
        ? sent.split(/(?<=、)/).map((p) => p.trim()).filter(Boolean)
        : sent.split(/(?<=[,;:])\s+/).map((p) => p.trim()).filter(Boolean);

    let buf = '';
    for (const part of subParts) {
      if (buf && buf.length + part.length + 1 > maxChars) {
        pieces.push(buf.trim());
        buf = part;
      } else {
        buf = buf ? (lang === 'en' ? `${buf} ${part}` : `${buf}${part}`) : part;
      }
      while (buf.length > maxChars) {
        const cut = lang === 'en' ? findWordBreak(buf, maxChars) : maxChars;
        pieces.push(buf.slice(0, cut).trim());
        buf = buf.slice(cut).trim();
      }
    }
    if (buf.trim()) {
      pieces.push(buf.trim());
    }
  }

  return pieces
    .filter(Boolean)
    .map((piece, idx, arr) => {
      const isLast = idx === arr.length - 1;
      return {
        lang,
        text: ensureTrailingPunctuation(piece, lang, isLast && continuesMidSentence),
        pauseAfterMs: isLast ? finalPauseMs : 140,
      };
    });
}

function findWordBreak(text: string, maxChars: number): number {
  const spaceIdx = text.lastIndexOf(' ', maxChars);
  return spaceIdx > Math.floor(maxChars * 0.4) ? spaceIdx : maxChars;
}

function ensureTrailingPunctuation(
  text: string,
  lang: 'ja' | 'en',
  continuesMidSentence = false,
): string {
  const t = text.trim();
  if (!t) return t;
  if (lang === 'ja') {
    if (/[。！？、]$/.test(t)) return t;
    return continuesMidSentence ? `${t}、` : `${t}。`;
  }
  if (/[.!?,;:]$/.test(t)) return t;
  return continuesMidSentence ? `${t},` : `${t}.`;
}

/**
 * Trims leading/trailing near-silence, applies gentle 8ms edge fades to avoid clicks,
 * matches per-chunk loudness gently so Japanese (Style-Bert-VITS2) and English (Supertonic-3)
 * blend seamlessly, and concatenates chunks into a single 16-bit PCM WAV buffer.
 */
export function buildConcatenatedWavBuffer(
  chunkArrays: Array<{ samples: Float32Array; pauseAfterMs: number }>,
  sampleRate: number,
): { buffer: Buffer; durationSec: number } {
  const processed: Array<{ samples: Float32Array; gain: number; pauseSamples: number }> = [];
  let totalSamples = 0;

  const targetRms = 0.135;

  for (const item of chunkArrays) {
    const trimmed = trimEdgeSilence(item.samples, sampleRate);
    applyEdgeFade(trimmed, Math.min(Math.floor(sampleRate * 0.008), Math.floor(trimmed.length / 4)));

    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < trimmed.length; i++) {
      const s = trimmed[i];
      sumSq += s * s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
    const rms = trimmed.length > 0 ? Math.sqrt(sumSq / trimmed.length) : 0;

    // Gentle per-chunk RMS matching clamped by peak ceiling (0.88) so JP & EN have matching volume
    let chunkGain = 1.0;
    if (rms > 0.005 && peak > 0.01) {
      const rmsGain = targetRms / rms;
      const peakCap = 0.88 / peak;
      chunkGain = Math.max(0.45, Math.min(2.2, Math.min(rmsGain, peakCap)));
    } else if (peak > 0.01) {
      chunkGain = Math.min(2.2, 0.86 / peak);
    }

    const pauseSamples = Math.max(0, Math.round((item.pauseAfterMs / 1000) * sampleRate));
    processed.push({ samples: trimmed, gain: chunkGain, pauseSamples });
    totalSamples += trimmed.length + pauseSamples;
  }

  if (totalSamples === 0) {
    totalSamples = Math.round(sampleRate * 0.1);
  }

  const dataByteLen = totalSamples * 2;
  const wav = Buffer.alloc(44 + dataByteLen);

  // RIFF / WAVE header (16-bit mono PCM)
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataByteLen, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); // PCM
  wav.writeUInt16LE(1, 22); // Mono
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28); // Byte rate
  wav.writeUInt16LE(2, 32); // Block align
  wav.writeUInt16LE(16, 34); // Bits per sample
  wav.write('data', 36);
  wav.writeUInt32LE(dataByteLen, 40);

  let offset = 44;
  for (const part of processed) {
    const g = part.gain;
    for (let i = 0; i < part.samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, part.samples[i] * g));
      const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
      wav.writeInt16LE(int16, offset);
      offset += 2;
    }
    // Pause samples stay zero (already zero-filled by Buffer.alloc)
    offset += part.pauseSamples * 2;
  }

  return {
    buffer: wav,
    durationSec: totalSamples / sampleRate,
  };
}

function trimEdgeSilence(samples: Float32Array, sampleRate: number): Float32Array {
  const threshold = 0.004;
  const pad = Math.floor(sampleRate * 0.025);
  let start = 0;
  let end = samples.length - 1;
  while (start < samples.length && Math.abs(samples[start]) < threshold) start++;
  while (end > start && Math.abs(samples[end]) < threshold) end--;
  if (start >= end) return new Float32Array(samples);
  const safeStart = Math.max(0, start - pad);
  const safeEnd = Math.min(samples.length, end + pad);
  return samples.slice(safeStart, safeEnd);
}

function applyEdgeFade(samples: Float32Array, fadeLen: number): void {
  if (fadeLen <= 1 || samples.length < fadeLen * 2) return;
  for (let i = 0; i < fadeLen; i++) {
    const t = i / fadeLen;
    samples[i] *= t;
    samples[samples.length - 1 - i] *= t;
  }
}

async function getVoiceEmbeddings(supertonicVoice: string): Promise<Float32Array> {
  const cached = voiceBufferCache.get(supertonicVoice);
  if (cached) return cached;

  const localPath = path.join(VOICE_CACHE_DIR, `${supertonicVoice}.bin`);
  try {
    const fileBuf = await fs.readFile(localPath);
    const ab = fileBuf.buffer.slice(fileBuf.byteOffset, fileBuf.byteOffset + fileBuf.byteLength);
    const floats = new Float32Array(ab);
    voiceBufferCache.set(supertonicVoice, floats);
    return floats;
  } catch {
    // Download once from Hugging Face Hub and cache locally
  }

  const res = await fetch(`${HF_VOICES_BASE_URL}/${supertonicVoice}.bin`, {
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`Hugging Face ボイス埋め込み(${supertonicVoice})の取得に失敗しました (${res.status})`);
  }
  const arrayBuf = await res.arrayBuffer();
  await fs.mkdir(VOICE_CACHE_DIR, { recursive: true });
  const tmpVoicePath = `${localPath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(tmpVoicePath, Buffer.from(arrayBuf));
    await fs.rename(tmpVoicePath, localPath);
  } catch (err) {
    await fs.unlink(tmpVoicePath).catch(() => undefined);
    throw err;
  }

  const floats = new Float32Array(arrayBuf);
  voiceBufferCache.set(supertonicVoice, floats);
  return floats;
}

async function getOrCreatePipeline(): Promise<TtsPipelineFn> {
  if (!pipelinePromise) {
    lastLoadError = null;
    pipelinePromise = (async () => {
      try {
        console.log(`[HF TTS] Loading ${HF_TTS_MODEL_ID} into ONNX Runtime...`);
        const t0 = Date.now();
        const pipe = (await pipeline('text-to-speech', HF_TTS_MODEL_ID, {
          dtype: 'fp32',
        })) as unknown as TtsPipelineFn;
        pipelineReady = true;
        console.log(`[HF TTS] Ready in ${((Date.now() - t0) / 1000).toFixed(2)}s`);
        return pipe;
      } catch (err) {
        lastLoadError = err instanceof Error ? err.message : String(err);
        pipelinePromise = null;
        pipelineReady = false;
        throw err;
      }
    })();
  }
  return pipelinePromise;
}

function buildDiskCachePath(cacheKey: string): string {
  const hash = crypto.createHash('sha256').update(cacheKey).digest('hex').slice(0, 24);
  return path.join(WAV_DISK_CACHE_DIR, `${hash}.wav`);
}

function setWavMemoryCache(cacheKey: string, value: Omit<HfTtsResult, 'cached'>): void {
  if (wavResultCache.has(cacheKey)) {
    wavResultCache.delete(cacheKey);
  } else if (wavResultCache.size >= MAX_WAV_CACHE) {
    const oldest = wavResultCache.keys().next().value;
    if (oldest) wavResultCache.delete(oldest);
  }
  wavResultCache.set(cacheKey, value);
}

async function readWavFromDiskCache(
  cacheKey: string,
  voice: HfTtsVoice,
  model: string,
): Promise<Omit<HfTtsResult, 'cached'> | null> {
  const filePath = buildDiskCachePath(cacheKey);
  try {
    const buf = await fs.readFile(filePath);
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return null;
    const declaredDataBytes = buf.readUInt32LE(40);
    if (buf.length < 44 + declaredDataBytes) return null;
    const sampleRate = buf.readUInt32LE(24) || 44100;
    const dataBytes = Math.max(0, buf.length - 44);
    const durationSec = dataBytes / 2 / sampleRate;
    return {
      audioBase64: buf.toString('base64'),
      mimeType: 'audio/wav',
      sampleRate,
      durationSec,
      model,
      voice,
      chunkCount: 1,
    };
  } catch {
    return null;
  }
}

async function pruneWavDiskCache(newFilePath: string, newSize: number): Promise<void> {
  const names = await fs.readdir(WAV_DISK_CACHE_DIR);
  const candidates = await Promise.all(
    names
      .filter((name) => name.endsWith('.wav'))
      .map(async (name) => {
        const filePath = path.join(WAV_DISK_CACHE_DIR, name);
        try {
          const stat = await fs.stat(filePath);
          return { filePath, mtimeMs: stat.mtimeMs, size: stat.size };
        } catch {
          return null;
        }
      }),
  );
  const files = candidates
    .filter((entry): entry is { filePath: string; mtimeMs: number; size: number } => entry !== null)
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  let totalBytes = files.reduce((sum, file) => sum + file.size, 0) + newSize;
  let count = files.length + 1;
  for (const file of files) {
    if (count <= MAX_WAV_CACHE_FILES && totalBytes <= MAX_WAV_CACHE_BYTES) break;
    if (file.filePath === newFilePath) continue;
    try {
      await fs.unlink(file.filePath);
      totalBytes -= file.size;
      count -= 1;
    } catch {
      // Best effort: a failed prune must not break synthesis.
    }
  }
}

/** Exported for cache-boundary tests; synthesis code calls it internally. */
export async function writeWavToDiskCache(cacheKey: string, wavBuffer: Buffer): Promise<void> {
  let tmpPath: string | null = null;
  try {
    await fs.mkdir(WAV_DISK_CACHE_DIR, { recursive: true });
    const filePath = buildDiskCachePath(cacheKey);
    await pruneWavDiskCache(filePath, wavBuffer.length);
    tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await fs.writeFile(tmpPath, wavBuffer);
    await fs.rename(tmpPath, filePath);
  } catch {
    if (tmpPath) {
      await fs.unlink(tmpPath).catch(() => undefined);
    }
    // Non-fatal disk cache write failure
  }
}

let activeSynthCount = 0;
let bgWarmupRunning = false;
const warmupPendingVoices: HfTtsVoice[] = [];

async function processWarmupQueue(): Promise<void> {
  if (bgWarmupRunning) return;
  bgWarmupRunning = true;
  try {
    while (warmupPendingVoices.length > 0) {
      // Yield to any real synthesis request so active playback never waits behind background warmup
      if (activeSynthCount > 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      const nextVoice = warmupPendingVoices.shift()!;
      const profile = resolveEffectiveProfile(nextVoice);
      if (isSbv2Available()) {
        await warmupSbv2(profile.sbv2Speaker).catch((err) => {
          console.warn(
            `[HF TTS] SBV2 warmup skipped for ${nextVoice}:`,
            err instanceof Error ? err.message : err,
          );
        });
      }
      await getOrCreatePipeline()
        .then(() => getVoiceEmbeddings(profile.supertonicVoice))
        .catch(() => undefined);
    }
  } finally {
    bgWarmupRunning = false;
  }
}

export function warmupHfTts(defaultVoice: HfTtsVoice = 'F1', prewarmAllVoices = false): void {
  const primary = normalizeHfVoice(defaultVoice);
  // Put explicitly requested voice at the front of the warmup queue
  const idx = warmupPendingVoices.indexOf(primary);
  if (idx >= 0) warmupPendingVoices.splice(idx, 1);
  warmupPendingVoices.unshift(primary);

  if (prewarmAllVoices) {
    const allVoices: HfTtsVoice[] = ['F1', 'F2', 'M1', 'M2'];
    for (const v of allVoices) {
      if (v !== primary && !warmupPendingVoices.includes(v)) {
        warmupPendingVoices.push(v);
      }
    }
  }

  void getJapaneseTokenizer().catch((err) => {
    console.warn('[HF TTS] Japanese reading dictionary warmup skipped:', err instanceof Error ? err.message : err);
  });
  void processWarmupQueue();
}

export async function synthesizeHuggingFaceSpeech(params: {
  text: string;
  voice?: HfTtsVoice;
  speed?: number;
  phase?: StepPhase;
}): Promise<HfTtsResult> {
  const voice = normalizeHfVoice(params.voice);
  const profile = resolveEffectiveProfile(voice);
  const speed = Math.max(0.85, Math.min(1.25, params.speed ?? 1.03));
  const phase = params.phase ?? 'reading';
  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('音声化するテキストが空です。');
  }

  const useSbv2 = isSbv2Available();
  const activeModel = useSbv2 ? HF_HYBRID_MODEL_LABEL : HF_TTS_MODEL_ID;
  const cacheKey = `${WAV_CACHE_VERSION}::${useSbv2 ? 'sbv2' : 'st3'}::${voice}::${phase}::${speed.toFixed(2)}::${cleanText}`;

  const memCached = wavResultCache.get(cacheKey);
  if (memCached) {
    return { ...memCached, cached: true };
  }

  const diskCached = await readWavFromDiskCache(cacheKey, voice, activeModel);
  if (diskCached) {
    setWavMemoryCache(cacheKey, diskCached);
    return { ...diskCached, cached: true };
  }

  const baseChunks = splitBilingualSpeechChunks(cleanText);
  if (baseChunks.length === 0) {
    throw new Error('読み上げ可能なテキストがありません。');
  }

  activeSynthCount += 1;
  const runTask = async (): Promise<HfTtsResult> => {
    try {
      const hit = wavResultCache.get(cacheKey);
      if (hit) return { ...hit, cached: true };

      const diskHit = await readWavFromDiskCache(cacheKey, voice, activeModel);
      if (diskHit) {
        setWavMemoryCache(cacheKey, diskHit);
        return { ...diskHit, cached: true };
      }

      // Group contiguous Japanese chunks together for Style-Bert-VITS2 so BERT sees full sentence context!
      const synthesized: Array<{ samples: Float32Array; pauseAfterMs: number }> = [];
      let sampleRate = 44100;
      let usedSbv2Actually = false;

      const needsSupertonic = !useSbv2 || baseChunks.some((c) => c.lang === 'en');
      let tts: TtsPipelineFn | null = null;
      let speakerEmbeddings: Float32Array | null = null;

      const ensureSupertonic = async () => {
        if (!tts || !speakerEmbeddings) {
          [tts, speakerEmbeddings] = await Promise.all([
            getOrCreatePipeline(),
            getVoiceEmbeddings(profile.supertonicVoice),
          ]);
        }
      };

      if (needsSupertonic) {
        await ensureSupertonic();
      }

      // Merge consecutive 'ja' chunks when using SBV2 so DeBERTa has multi-sentence prosody context
      const execChunks: Array<{ lang: 'ja' | 'en'; text: string; pauseAfterMs: number }> = [];
      for (const c of baseChunks) {
        const prev = execChunks[execChunks.length - 1];
        if (useSbv2 && c.lang === 'ja' && prev && prev.lang === 'ja') {
          prev.text = `${prev.text}${c.text}`;
          prev.pauseAfterMs = c.pauseAfterMs;
        } else {
          execChunks.push({ ...c });
        }
      }

      // Phase-adaptive subtle style for SBV2 (always keeping pitchScale=1.0 & intonationScale=1.0 for pure neural studio quality & GPU speed!)
      const sbv2Style: 'Neutral' | 'Happy' =
        phase === 'review' ? 'Happy' : profile.sbv2Style;
      const sbv2StyleWeight =
        phase === 'review' ? 0.36 : profile.sbv2StyleWeight;
      const sbv2Speed =
        phase === 'strategy' ? Math.min(1.15, speed * 1.02) : speed;

      for (const chunk of execChunks) {
        if (chunk.lang === 'ja' && useSbv2) {
          try {
            const sbv2Text = prepareJapaneseForStyleBertVits2(chunk.text);
            if (sbv2Text) {
              const out = await synthesizeJapaneseWithSbv2({
                text: sbv2Text,
                speaker: profile.sbv2Speaker,
                style: sbv2Style,
                styleWeight: sbv2StyleWeight,
                speed: sbv2Speed,
                sdpRatio: profile.sbv2SdpRatio,
                noise: profile.sbv2Noise,
                noiseW: profile.sbv2NoiseW,
                pitchScale: 1.0,
                intonationScale: 1.0,
              });
              if (out && out.samples.length > 0) {
                usedSbv2Actually = true;
                sampleRate = out.sampleRate || 44100;
                synthesized.push({
                  samples: out.samples,
                  pauseAfterMs: chunk.pauseAfterMs,
                });
                continue;
              }
            }
          } catch (err) {
            console.warn(
              '[HF TTS] SBV2 synthesis failed for chunk, falling back to Supertonic-3:',
              err instanceof Error ? err.message : err,
            );
          }
        }

        // English native path OR Japanese fallback path via Supertonic-3 ONNX (10 steps for richer prosody)
        await ensureSupertonic();
        if (chunk.lang === 'en') {
          const out = await tts!(`<en>${chunk.text}</en>`, {
            speaker_embeddings: speakerEmbeddings!,
            num_inference_steps: 10,
            speed,
          });
          sampleRate = out.sampling_rate || 44100;
          synthesized.push({
            samples: out.audio,
            pauseAfterMs: chunk.pauseAfterMs,
          });
        } else {
          const kanaChunks = await prepareTaggedSpeechChunks(chunk.text);
          for (const kc of kanaChunks) {
            const out = await tts!(`<${kc.lang}>${kc.text}</${kc.lang}>`, {
              speaker_embeddings: speakerEmbeddings!,
              num_inference_steps: 10,
              speed,
            });
            sampleRate = out.sampling_rate || 44100;
            synthesized.push({
              samples: out.audio,
              pauseAfterMs: kc.pauseAfterMs,
            });
          }
        }
      }

      const { buffer, durationSec } = buildConcatenatedWavBuffer(synthesized, sampleRate);
      const entry: Omit<HfTtsResult, 'cached'> = {
        audioBase64: buffer.toString('base64'),
        mimeType: 'audio/wav',
        sampleRate,
        durationSec,
        model: usedSbv2Actually ? HF_HYBRID_MODEL_LABEL : HF_TTS_MODEL_ID,
        voice,
        chunkCount: synthesized.length,
      };

      setWavMemoryCache(cacheKey, entry);
      await writeWavToDiskCache(cacheKey, buffer);

      return { ...entry, cached: false };
    } finally {
      activeSynthCount = Math.max(0, activeSynthCount - 1);
    }
  };

  const taskPromise = inferenceQueue.then(runTask, runTask);
  inferenceQueue = taskPromise.catch(() => undefined);
  return taskPromise;
}
