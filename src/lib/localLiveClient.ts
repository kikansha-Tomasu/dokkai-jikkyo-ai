import {
  askTutorChatRequest,
  transcribeLocalAudioRequest,
  warmupLocalSttRequest,
  type ServerHealth,
} from '@/lib/api.ts';
import type { LiveConnectionState } from '@/lib/geminiLiveClient.ts';
import {
  isVoiceInputSupported,
  speakCommentary,
  startVoiceRecognition,
  stopSpeaking,
  unlockAudioPlayback,
  type VoiceRecognitionHandle,
} from '@/lib/speech.ts';
import type { AppSettings, ExamSession } from '@shared/types.ts';

export interface LocalLiveTurnFinalized {
  userText?: string;
  aiText?: string;
  citedStepNumber?: number;
  citedQuote?: string;
  followUpSuggestions?: string[];
}

export interface LocalLiveCallbacks {
  onStateChange: (state: LiveConnectionState) => void;
  onUserInterimTranscript: (text: string) => void;
  onAiInterimTranscript: (text: string) => void;
  onTurnFinalized: (turn: LocalLiveTurnFinalized) => void;
  onMicLevel: (level: number) => void;
  onAiLevel: (level: number) => void;
  onJumpToStep?: (stepNumber: number) => void;
  onSpeechCaptureChange?: (capturing: boolean) => void;
  onNotice?: (message: string | null) => void;
  onError: (message: string) => void;
}

export interface LocalLiveConnectParams {
  settings: AppSettings;
  health: ServerHealth;
  examSession: ExamSession;
  currentStepIndex: number;
}

const TARGET_SAMPLE_RATE = 16000;
const PRE_ROLL_CHUNKS = 4; // ~250ms pre-roll so the first syllable is never clipped
const SPEECH_START_HOLD_MS = 140;
const SPEECH_END_SILENCE_MS = 880;
const MIN_UTTERANCE_MS = 320;
const MAX_UTTERANCE_MS = 14_000;
const BARGE_IN_HOLD_MS = 240;

/**
 * Linearly downsamples mono Float32 PCM from `inputRate` to `targetRate` (default 16kHz).
 */
export function downsampleFloat32(
  samples: Float32Array,
  inputRate: number,
  targetRate = TARGET_SAMPLE_RATE,
): Float32Array {
  if (samples.length === 0 || inputRate <= 0 || inputRate === targetRate) {
    return samples;
  }
  const ratio = inputRate / targetRate;
  const outLen = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[Math.min(idx, samples.length - 1)];
    const b = samples[Math.min(idx + 1, samples.length - 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Encodes mono Float32 PCM samples [-1..1] into a standard 16-bit PCM WAV base64 string.
 */
export function encodePcmFloat32ToWavBase64(
  samples: Float32Array,
  sampleRate = TARGET_SAMPLE_RATE,
): string {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function concatFloat32Chunks(chunks: Float32Array[]): Float32Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * 100% API-Free Hands-Free Continuous Local Live Voice Client:
 * - Real browser microphone capture with Web Audio RMS waveform & adaptive VAD
 * - Local GPU/CPU Whisper STT (`/api/stt/local`) with graceful browser fallback
 * - Real-time hands-free voice barge-in (speaking while AI talks interrupts playback!)
 * - Local LLM (`/api/chat` -> Qwen2.5-7B-Instruct / smart rule fallback) + Local Neural TTS
 * - Automatically returns to continuous listening after every AI response (zero clicks needed!)
 */
export class LocalLiveTutorClient {
  private callbacks: LocalLiveCallbacks;
  private params: LocalLiveConnectParams | null = null;
  private state: LiveConnectionState = 'disconnected';
  private muted = false;
  private disposed = false;
  private connectGen = 0;
  private turnSeq = 0;
  private settleActiveSpeech: (() => void) | null = null;

  // Web Audio microphone pipeline
  private mediaStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private micActive = false;

  // Adaptive VAD & utterance capture state
  private noiseFloor = 0.008;
  private preRoll: Float32Array[] = [];
  private speechChunks: Float32Array[] = [];
  private isCapturingSpeech = false;
  private voiceOnsetMs = 0;
  private speechElapsedMs = 0;
  private silenceAfterSpeechMs = 0;
  private bargeInHoldMs = 0;
  private isTranscribing = false;

  // Optional browser SpeechRecognition fallback (only used if local STT is unavailable)
  private fallbackRec: VoiceRecognitionHandle | null = null;

  constructor(callbacks: LocalLiveCallbacks) {
    this.callbacks = callbacks;
  }

  public updateContext(next: Partial<LocalLiveConnectParams>): void {
    if (!this.params) return;
    this.params = { ...this.params, ...next };
  }

  public async connect(params: LocalLiveConnectParams): Promise<{
    micReady: boolean;
    modelLabel: string;
  }> {
    // Clean up any existing pipeline before starting a new connection generation
    if (this.mediaStream || this.captureCtx) {
      await this.disconnect();
    }
    const gen = ++this.connectGen;
    this.disposed = false;
    this.params = params;
    this.muted = false;
    this.isTranscribing = false;
    this.resetCaptureBuffers();
    this.setState('connecting');
    this.callbacks.onNotice?.(null);

    unlockAudioPlayback();
    if (params.health.localSttAvailable) {
      warmupLocalSttRequest();
    }

    const micReady = await this.startMicrophonePipeline(gen);
    if (this.disposed || gen !== this.connectGen) {
      return { micReady: false, modelLabel: 'ローカルライブ通話' };
    }

    this.setState('listening');
    if (!micReady) {
      this.callbacks.onNotice?.(
        'マイクが利用できないためテキスト併用モードで通話中です（AIの回答は音声で自動再生されます）。',
      );
    }

    const modelLabel = params.health.localSttAvailable
      ? 'ローカルライブ通話（Whisper × ローカルAI）'
      : 'ローカルライブ通話（API不要）';
    return { micReady, modelLabel };
  }

  private async startMicrophonePipeline(gen: number): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }

    // Keep references outside try: a failure after getUserMedia used to leak
    // the microphone tracks (and sometimes an AudioContext) permanently.
    let stream: MediaStream | undefined;
    let ctx: AudioContext | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });

      if (this.disposed || gen !== this.connectGen) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }

      ctx = new Ctor();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => undefined);
      }
      if (this.disposed || gen !== this.connectGen) {
        stream.getTracks().forEach((t) => t.stop());
        void ctx.close().catch(() => undefined);
        return false;
      }

      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      const captureSampleRate = ctx.sampleRate;

      processor.onaudioprocess = (ev) => {
        if (this.disposed || gen !== this.connectGen) return;
        const input = ev.inputBuffer.getChannelData(0);
        this.processMicFrame(input, captureSampleRate);
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      this.mediaStream = stream;
      this.captureCtx = ctx;
      this.sourceNode = source;
      this.processorNode = processor;
      this.silentGainNode = silentGain;
      this.micActive = true;
      return true;
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
      this.micActive = false;
      return false;
    }
  }

  private processMicFrame(frame: Float32Array, sampleRate: number): void {
    const frameMs = (frame.length / Math.max(8000, sampleRate)) * 1000;

    if (this.muted) {
      this.callbacks.onMicLevel(0);
      if (this.isCapturingSpeech) {
        this.resetCaptureBuffers();
        this.callbacks.onSpeechCaptureChange?.(false);
        this.callbacks.onUserInterimTranscript('');
      }
      return;
    }

    let sumSq = 0;
    for (let i = 0; i < frame.length; i++) {
      sumSq += frame[i] * frame[i];
    }
    const rms = Math.sqrt(sumSq / Math.max(1, frame.length));
    const displayLevel = Math.min(1, rms * 7.5);
    this.callbacks.onMicLevel(displayLevel);

    // Hands-free Voice Barge-in while AI is speaking!
    if (this.state === 'speaking') {
      const bargeThreshold = Math.max(0.068, this.noiseFloor * 4.4);
      if (rms >= bargeThreshold) {
        this.bargeInHoldMs += frameMs;
        if (this.bargeInHoldMs >= BARGE_IN_HOLD_MS) {
          this.bargeInHoldMs = 0;
          this.interruptPlayback();
          this.beginSpeechCapture(frame, sampleRate);
        }
      } else {
        this.bargeInHoldMs = Math.max(0, this.bargeInHoldMs - frameMs * 1.5);
      }
      return;
    }

    // Do not start capturing new mic audio while waiting for STT / LLM response
    if (this.state !== 'listening' || this.isTranscribing) {
      this.bargeInHoldMs = 0;
      return;
    }

    const downsampled = downsampleFloat32(frame, sampleRate, TARGET_SAMPLE_RATE);

    if (!this.isCapturingSpeech) {
      // Maintain pre-roll ring buffer
      this.preRoll.push(downsampled);
      if (this.preRoll.length > PRE_ROLL_CHUNKS) {
        this.preRoll.shift();
      }

      // Gently adapt background noise floor when quiet
      if (rms < Math.max(0.03, this.noiseFloor * 2.0)) {
        this.noiseFloor = this.noiseFloor * 0.94 + rms * 0.06;
      }

      const startThreshold = Math.max(0.024, this.noiseFloor * 2.6);
      if (rms >= startThreshold) {
        this.voiceOnsetMs += frameMs;
        if (this.voiceOnsetMs >= SPEECH_START_HOLD_MS) {
          this.beginSpeechCapture(frame, sampleRate);
        }
      } else {
        this.voiceOnsetMs = Math.max(0, this.voiceOnsetMs - frameMs);
      }
      return;
    }

    // Actively capturing user speech
    this.speechChunks.push(downsampled);
    this.speechElapsedMs += frameMs;

    const keepThreshold = Math.max(0.016, this.noiseFloor * 1.85);
    if (rms >= keepThreshold) {
      this.silenceAfterSpeechMs = 0;
    } else {
      this.silenceAfterSpeechMs += frameMs;
    }

    if (
      (this.silenceAfterSpeechMs >= SPEECH_END_SILENCE_MS &&
        this.speechElapsedMs >= MIN_UTTERANCE_MS) ||
      this.speechElapsedMs >= MAX_UTTERANCE_MS
    ) {
      void this.flushCurrentUtterance();
    }
  }

  private beginSpeechCapture(initialFrame: Float32Array, sampleRate: number): void {
    this.isCapturingSpeech = true;
    this.voiceOnsetMs = 0;
    this.speechElapsedMs = 0;
    this.silenceAfterSpeechMs = 0;
    this.speechChunks = [...this.preRoll, downsampleFloat32(initialFrame, sampleRate, TARGET_SAMPLE_RATE)];
    this.preRoll = [];
    this.callbacks.onSpeechCaptureChange?.(true);
    this.callbacks.onUserInterimTranscript('聞き取り中...');
  }

  public async flushCurrentUtterance(): Promise<void> {
    if (!this.isCapturingSpeech || this.isTranscribing || this.disposed) return;

    const chunks = this.speechChunks;
    this.resetCaptureBuffers();
    this.callbacks.onSpeechCaptureChange?.(false);

    if (chunks.length === 0) {
      this.callbacks.onUserInterimTranscript('');
      return;
    }

    const merged = concatFloat32Chunks(chunks);
    // Require at least 0.25s of captured audio
    if (merged.length < TARGET_SAMPLE_RATE * 0.25) {
      this.callbacks.onUserInterimTranscript('');
      return;
    }

    const gen = this.connectGen;
    this.isTranscribing = true;
    this.callbacks.onUserInterimTranscript('音声を認識中...');

    try {
      const wavBase64 = encodePcmFloat32ToWavBase64(merged, TARGET_SAMPLE_RATE);
      const language = this.params?.examSession.subject === 'english' ? 'en' : 'ja';
      const result = await transcribeLocalAudioRequest({
        audioBase64: wavBase64,
        language,
      });

      if (this.disposed || gen !== this.connectGen) return;

      const text = result.text.trim();
      if (!text) {
        this.callbacks.onUserInterimTranscript('');
        if (this.state === 'listening') {
          // Remain continuously listening without showing an error on quiet noise
        }
        return;
      }

      this.callbacks.onUserInterimTranscript(text);
      await this.handleUserQuestion(text, true);
    } catch (err) {
      if (this.disposed) return;
      this.callbacks.onUserInterimTranscript('');
      // If local STT server is unavailable, try browser SpeechRecognition once or notify softly
      if (isVoiceInputSupported() && !this.fallbackRec) {
        this.callbacks.onNotice?.(
          'ローカルWhisperに接続できなかったため、ブラウザ音声認識またはテキスト入力をご利用ください。',
        );
      } else {
        this.callbacks.onError(
          err instanceof Error ? err.message : '音声認識に失敗しました。もう一度お話しください。',
        );
      }
      if (this.state !== 'disconnected') {
        this.setState('listening');
      }
    } finally {
      this.isTranscribing = false;
    }
  }

  public async sendTextMessage(rawText: string): Promise<void> {
    const clean = rawText.trim();
    if (!clean || this.disposed) return;
    this.interruptPlayback();
    this.resetCaptureBuffers();
    this.callbacks.onSpeechCaptureChange?.(false);
    await this.handleUserQuestion(clean, false);
  }

  private async handleUserQuestion(questionText: string, _spokenByVoice: boolean): Promise<void> {
    if (!this.params || this.disposed) return;

    const myTurn = ++this.turnSeq;
    stopSpeaking();
    this.callbacks.onAiLevel(0);
    this.callbacks.onAiInterimTranscript('');
    this.callbacks.onUserInterimTranscript('');
    this.setState('thinking');

    try {
      const answer = await askTutorChatRequest({
        settings: this.params.settings,
        health: this.params.health,
        session: this.params.examSession,
        question: questionText,
        currentStepIndex: this.params.currentStepIndex,
      });

      if (this.disposed || myTurn !== this.turnSeq) return;

      this.callbacks.onTurnFinalized({
        userText: questionText,
        aiText: answer.reply,
        citedStepNumber: answer.citedStepNumber,
        citedQuote: answer.citedQuote,
        followUpSuggestions: answer.followUpSuggestions,
      });

      if (answer.citedStepNumber) {
        this.callbacks.onJumpToStep?.(answer.citedStepNumber);
      }

      this.setState('speaking');
      this.callbacks.onAiInterimTranscript(answer.reply);

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (this.settleActiveSpeech === finish) {
            this.settleActiveSpeech = null;
          }
          resolve();
        };
        this.settleActiveSpeech?.();
        this.settleActiveSpeech = finish;

        void speakCommentary(answer.reply, {
          rate: 1.04,
          settings: this.params!.settings,
          health: this.params!.health,
          style: 'warm, natural Japanese university exam tutor in live voice conversation',
          onAudioLevel: (lvl) => {
            if (!this.disposed && myTurn === this.turnSeq) {
              this.callbacks.onAiLevel(lvl);
            }
          },
          onEnd: finish,
          onError: () => finish(),
        }).catch(finish);
      });

      if (this.disposed || myTurn !== this.turnSeq) return;
      this.callbacks.onAiLevel(0);
      this.callbacks.onAiInterimTranscript('');
      // Automatically resume continuous hands-free listening!
      this.setState('listening');
    } catch (err) {
      if (this.disposed || myTurn !== this.turnSeq) return;
      this.callbacks.onAiLevel(0);
      this.callbacks.onAiInterimTranscript('');
      this.callbacks.onError(
        err instanceof Error ? err.message : '応答の生成に失敗しました。',
      );
      this.setState('listening');
    }
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (nextMuted) {
      this.callbacks.onMicLevel(0);
      this.resetCaptureBuffers();
      this.callbacks.onSpeechCaptureChange?.(false);
      this.callbacks.onUserInterimTranscript('');
    }
  }

  public interruptPlayback(): void {
    if (this.state === 'speaking' || this.state === 'thinking') {
      this.turnSeq += 1;
      stopSpeaking();
      this.settleActiveSpeech?.();
      this.callbacks.onAiLevel(0);
      this.callbacks.onAiInterimTranscript('');
      this.setState('listening');
    }
  }

  public triggerManualBrowserSpeechFallback(): void {
    if (this.fallbackRec) {
      this.fallbackRec.stop();
      this.fallbackRec = null;
      return;
    }
    this.interruptPlayback();
    const handle = startVoiceRecognition({
      onInterim: (t) => this.callbacks.onUserInterimTranscript(t),
      onFinal: (finalText) => {
        this.fallbackRec = null;
        this.callbacks.onUserInterimTranscript('');
        void this.handleUserQuestion(finalText, true);
      },
      onEnd: () => {
        this.fallbackRec = null;
      },
      onError: (msg) => {
        this.fallbackRec = null;
        this.callbacks.onError(msg);
      },
    });
    this.fallbackRec = handle;
  }

  public isMicrophoneReady(): boolean {
    return this.micActive;
  }

  public async disconnect(): Promise<void> {
    this.connectGen += 1;
    this.disposed = true;
    this.turnSeq += 1;
    this.settleActiveSpeech?.();
    this.resetCaptureBuffers();

    if (this.fallbackRec) {
      this.fallbackRec.stop();
      this.fallbackRec = null;
    }

    stopSpeaking();

    try {
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGainNode?.disconnect();
    } catch {
      // ignore
    }
    this.processorNode = null;
    this.sourceNode = null;
    this.silentGainNode = null;

    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        track.stop();
      }
      this.mediaStream = null;
    }

    if (this.captureCtx) {
      try {
        await this.captureCtx.close();
      } catch {
        // ignore
      }
      this.captureCtx = null;
    }

    this.micActive = false;
    this.callbacks.onMicLevel(0);
    this.callbacks.onAiLevel(0);
    this.callbacks.onSpeechCaptureChange?.(false);
    this.callbacks.onUserInterimTranscript('');
    this.callbacks.onAiInterimTranscript('');
    this.callbacks.onNotice?.(null);
    this.setState('disconnected');
  }

  private resetCaptureBuffers(): void {
    this.isCapturingSpeech = false;
    this.speechChunks = [];
    this.preRoll = [];
    this.voiceOnsetMs = 0;
    this.speechElapsedMs = 0;
    this.silenceAfterSpeechMs = 0;
    this.bargeInHoldMs = 0;
  }

  private setState(next: LiveConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange(next);
  }
}
