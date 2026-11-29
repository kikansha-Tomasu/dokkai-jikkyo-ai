/**
 * Pure PCM audio conversion & Web Audio API streaming utilities for Gemini Live API:
 * - Input: 16kHz signed 16-bit little-endian mono PCM (`audio/pcm;rate=16000`)
 * - Output: 24kHz signed 16-bit little-endian mono PCM with instant barge-in interruption
 */

export const LIVE_INPUT_SAMPLE_RATE = 16000;
export const LIVE_OUTPUT_SAMPLE_RATE = 24000;

/**
 * Clamps Float32 samples [-1, 1] and converts to signed 16-bit PCM.
 */
export function float32ToInt16Pcm(float32: Float32Array): Int16Array {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

/**
 * Downsamples arbitrary browser mic sample rate (typically 44.1kHz or 48kHz)
 * to 16kHz signed 16-bit PCM using simple anti-aliasing box averaging.
 */
export function downsampleTo16k(input: Float32Array, inputSampleRate: number): Int16Array {
  if (inputSampleRate <= 0 || input.length === 0) {
    return new Int16Array(0);
  }
  if (Math.abs(inputSampleRate - LIVE_INPUT_SAMPLE_RATE) < 1) {
    return float32ToInt16Pcm(input);
  }

  const ratio = inputSampleRate / LIVE_INPUT_SAMPLE_RATE;
  const targetLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(targetLen);

  let offsetBuffer = 0;
  for (let i = 0; i < targetLen; i++) {
    const nextOffsetBuffer = Math.min(input.length, Math.round((i + 1) * ratio));
    let accum = 0;
    let count = 0;
    for (let j = offsetBuffer; j < nextOffsetBuffer; j++) {
      accum += input[j];
      count++;
    }
    const sample = count > 0 ? Math.max(-1, Math.min(1, accum / count)) : 0;
    out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    offsetBuffer = nextOffsetBuffer;
  }

  return out;
}

/**
 * Encodes an Int16Array (little-endian PCM) to Base64 string.
 */
export function pcmInt16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Decodes Base64 little-endian signed 16-bit PCM into normalized Float32Array [-1, 1].
 */
export function base64ToPcmFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

/**
 * Computes smoothed RMS audio amplitude normalized to 0..1 for waveform visualization.
 */
export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSq += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sumSq / samples.length);
  return Math.min(1, rms * 3.5);
}

/**
 * Gapless 24kHz PCM Web Audio playback scheduler with instantaneous interruption (barge-in).
 */
export class PcmPlaybackQueue {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private onLevelChange?: (level: number) => void;
  private onPlayingChange?: (playing: boolean) => void;

  constructor(options?: {
    onLevelChange?: (level: number) => void;
    onPlayingChange?: (playing: boolean) => void;
  }) {
    this.onLevelChange = options?.onLevelChange;
    this.onPlayingChange = options?.onPlayingChange;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: LIVE_OUTPUT_SAMPLE_RATE });
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  enqueueBase64Pcm(base64Pcm: string): void {
    const float32 = base64ToPcmFloat32(base64Pcm);
    if (float32.length === 0) return;

    const ctx = this.ensureContext();
    const buffer = ctx.createBuffer(1, float32.length, LIVE_OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(float32 as unknown as Float32Array<ArrayBuffer>, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    const wasEmpty = this.activeSources.size === 0;
    this.activeSources.add(source);
    if (wasEmpty) {
      this.onPlayingChange?.(true);
    }

    this.onLevelChange?.(computeRmsLevel(float32));

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.onLevelChange?.(0);
        this.onPlayingChange?.(false);
      }
    };

    source.start(startAt);
  }

  /**
   * Immediately halts all queued and currently playing audio frames (barge-in / interruption).
   */
  interrupt(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
    this.onLevelChange?.(0);
    this.onPlayingChange?.(false);
  }

  async close(): Promise<void> {
    this.interrupt();
    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
  }
}

const WORKLET_CODE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = [];
    this._chunkSize = 2048;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    for (let i = 0; i < channel.length; i++) {
      this._buffer.push(channel[i]);
    }
    if (this._buffer.length >= this._chunkSize) {
      const slice = new Float32Array(this._buffer.splice(0, this._chunkSize));
      this.port.postMessage(slice, [slice.buffer]);
    }
    return true;
  }
}
registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

/**
 * Browser microphone capturer streaming 16kHz mono Int16 PCM Base64 chunks
 * using AudioWorklet with automatic ScriptProcessor fallback.
 */
export class PcmMicCapture {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private legacyNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private muted = false;
  private stopped = false;

  async start(callbacks: {
    onChunkBase64: (base64Pcm16k: string) => void;
    onLevel?: (level: number) => void;
  }): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('このブラウザはマイク音声入力（getUserMedia）に対応していません。');
    }

    this.stopped = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      if (this.stopped) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.stream = stream;

      ctx = new AudioContext();
      this.ctx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (this.stopped) {
        await this.stop();
        return;
      }

      const sampleRate = ctx.sampleRate;
      this.sourceNode = ctx.createMediaStreamSource(stream);

      const handleFloatChunk = (samples: Float32Array) => {
        if (this.stopped) return;
        if (this.muted) {
          callbacks.onLevel?.(0);
          return;
        }
        callbacks.onLevel?.(computeRmsLevel(samples));
        const pcm16 = downsampleTo16k(samples, sampleRate);
        if (pcm16.length > 0) {
          callbacks.onChunkBase64(pcmInt16ToBase64(pcm16));
        }
      };

      if (ctx.audioWorklet) {
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        const workletUrl = URL.createObjectURL(blob);
        try {
          await ctx.audioWorklet.addModule(workletUrl);
          URL.revokeObjectURL(workletUrl);
          if (this.stopped || !this.ctx || !this.sourceNode) {
            await this.stop();
            return;
          }
          this.workletNode = new AudioWorkletNode(this.ctx, 'pcm-capture-processor');
          this.workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => {
            handleFloatChunk(e.data);
          };
          this.sourceNode.connect(this.workletNode);
          // Connect to a silent gain so AudioWorklet stays alive without mic loopback
          const silentGain = this.ctx.createGain();
          silentGain.gain.value = 0;
          this.workletNode.connect(silentGain);
          silentGain.connect(this.ctx.destination);
          return;
        } catch {
          URL.revokeObjectURL(workletUrl);
          if (this.stopped || !this.ctx || !this.sourceNode) {
            await this.stop();
            return;
          }
        }
      }

      // Fallback: ScriptProcessorNode
      this.legacyNode = this.ctx.createScriptProcessor(2048, 1, 1);
      this.legacyNode.onaudioprocess = (e) => {
        const channel = e.inputBuffer.getChannelData(0);
        handleFloatChunk(new Float32Array(channel));
      };
      const silentGain = this.ctx.createGain();
      silentGain.gain.value = 0;
      this.sourceNode.connect(this.legacyNode);
      this.legacyNode.connect(silentGain);
      silentGain.connect(this.ctx.destination);
    } catch (err) {
      if (stream && stream !== this.stream) {
        for (const track of stream.getTracks()) track.stop();
      }
      if (ctx && ctx !== this.ctx) {
        await ctx.close().catch(() => undefined);
      }
      await this.stop();
      throw err;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    try {
      this.workletNode?.disconnect();
      this.legacyNode?.disconnect();
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    this.workletNode = null;
    this.legacyNode = null;
    this.sourceNode = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }

    if (this.ctx) {
      try {
        await this.ctx.close();
      } catch {
        // ignore
      }
      this.ctx = null;
    }
  }
}
