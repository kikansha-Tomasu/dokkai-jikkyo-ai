import {
  downsampleFloat32,
  encodePcmFloat32ToWavBase64,
} from '@/lib/localLiveClient.ts';
import { buildServerContextFallbackReply } from '../server/localLlm.ts';
import { getLocalSttStatus } from '../server/localStt.ts';
import { describe, expect, it } from 'vitest';

describe('localLiveClient & localStt (API-free local live voice)', () => {
  it('downsamples browser audio rate to 16kHz mono Float32 cleanly', () => {
    const sr = 48000;
    const input = new Float32Array(sr); // 1 second @ 48kHz
    for (let i = 0; i < input.length; i++) {
      input[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.5;
    }
    const down = downsampleFloat32(input, sr, 16000);
    expect(down.length).toBe(16000);
    expect(Math.abs(down[0])).toBeLessThan(0.01);
    expect(Math.max(...down)).toBeGreaterThan(0.45);
  });

  it('encodes 16kHz mono Float32 PCM into a valid RIFF/WAVE PCM base64 payload', () => {
    const samples = new Float32Array(1600); // 100ms @ 16kHz
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin((2 * Math.PI * 300 * i) / 16000) * 0.4;
    }
    const b64 = encodePcmFloat32ToWavBase64(samples, 16000);
    const buf = Buffer.from(b64, 'base64');

    expect(buf.toString('ascii', 0, 4)).toBe('RIFF');
    expect(buf.toString('ascii', 8, 12)).toBe('WAVE');
    expect(buf.toString('ascii', 12, 16)).toBe('fmt ');
    expect(buf.readUInt16LE(20)).toBe(1); // PCM
    expect(buf.readUInt16LE(22)).toBe(1); // mono
    expect(buf.readUInt32LE(24)).toBe(16000); // 16kHz
    expect(buf.readUInt16LE(34)).toBe(16); // 16-bit
    expect(buf.toString('ascii', 36, 40)).toBe('data');
    expect(buf.readUInt32LE(40)).toBe(samples.length * 2);
    expect(buf.length).toBe(44 + samples.length * 2);
  });

  it('reports local STT status with stable field types without crashing', () => {
    const status = getLocalSttStatus();
    expect(typeof status.available).toBe('boolean');
    expect(typeof status.ready).toBe('boolean');
    expect(typeof status.loading).toBe('boolean');
    expect(status.model.length).toBeGreaterThan(0);
    expect(status.error === null || typeof status.error === 'string').toBe(true);
  });

  it('matches the exact choice number ③ (not ① from 問1) in server chat fallback', () => {
    const ctx = [
      '問1 筆者の見解を選べ。',
      '選択肢: ①検索技術の進歩 / ②回り道や摩擦 / ③同じ割合で併用すべき / ④すべて避けるべき',
      'STEP 7 問1の解答: ①は本文と逆で×。②は一致し◎。③「同じ割合で併用すべき」は未言及で×、④は言い過ぎで×。',
    ].join('\n');
    const res = buildServerContextFallbackReply({
      sessionContextText: ctx,
      question: '問1の③がダメな理由は？',
      currentStepNumber: 1,
    });
    expect(res.reply).toContain('問1の③');
    expect(res.reply).toContain('未言及');
    expect(res.citedStepNumber).toBe(7);
  });
});
