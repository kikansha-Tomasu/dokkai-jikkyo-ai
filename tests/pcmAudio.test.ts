import { createDemoSession } from '@/data/demoExams.ts';
import { buildLiveVoiceSystemInstruction } from '@/lib/geminiLiveClient.ts';
import {
  base64ToPcmFloat32,
  computeRmsLevel,
  downsampleTo16k,
  float32ToInt16Pcm,
  pcmInt16ToBase64,
} from '@/lib/pcmAudio.ts';
import { describe, expect, it } from 'vitest';

describe('pcmAudio & Gemini Live helpers', () => {
  it('converts Float32 samples to Int16 PCM with proper clamping', () => {
    const input = new Float32Array([-1.5, -1, 0, 0.5, 1, 1.5]);
    const pcm = float32ToInt16Pcm(input);
    expect(pcm[0]).toBe(-32768);
    expect(pcm[1]).toBe(-32768);
    expect(pcm[2]).toBe(0);
    expect(pcm[3]).toBeGreaterThan(16000);
    expect(pcm[4]).toBe(32767);
    expect(pcm[5]).toBe(32767);
  });

  it('downsamples 48kHz audio cleanly to 16kHz (3:1 ratio)', () => {
    const samples48k = new Float32Array(480);
    for (let i = 0; i < samples48k.length; i++) {
      samples48k[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
    }
    const pcm16k = downsampleTo16k(samples48k, 48000);
    expect(pcm16k.length).toBe(160);
  });

  it('round-trips Int16 PCM through Base64 and Float32 accurately', () => {
    const orig = new Int16Array([-32768, -12345, 0, 12345, 32767]);
    const b64 = pcmInt16ToBase64(orig);
    const decoded = base64ToPcmFloat32(b64);

    expect(decoded.length).toBe(orig.length);
    expect(decoded[0]).toBeCloseTo(-1, 3);
    expect(decoded[2]).toBeCloseTo(0, 4);
    expect(decoded[4]).toBeCloseTo(32767 / 32768, 3);
  });

  it('computes normalized RMS amplitude in [0, 1]', () => {
    expect(computeRmsLevel(new Float32Array(0))).toBe(0);
    expect(computeRmsLevel(new Float32Array([0, 0, 0, 0]))).toBe(0);
    const loud = computeRmsLevel(new Float32Array([0.5, -0.5, 0.5, -0.5]));
    expect(loud).toBeGreaterThan(0.5);
    expect(loud).toBeLessThanOrEqual(1);
  });

  it('builds grounded Live API voice system instructions with paper tools', () => {
    const session = createDemoSession('modern_jp');
    const prompt = buildLiveVoiceSystemInstruction(session, 4);
    expect(prompt).toContain('STEP 4');
    expect(prompt).toContain('jump_to_step');
    expect(prompt).toContain('switch_view_mode');
    expect(prompt).toContain(session.title);
  });
});
