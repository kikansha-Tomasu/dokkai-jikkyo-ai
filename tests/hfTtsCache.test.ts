import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const originalCwd = process.cwd();
let tempRoot: string;
let cacheDir: string;
let writeWavToDiskCache: typeof import('../server/hfTts.ts').writeWavToDiskCache;

beforeAll(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'dokkai-cache-test-'));
  cacheDir = path.join(tempRoot, '.hf-cache', 'wav-cache');
  await fs.mkdir(cacheDir, { recursive: true });
  // hfTts.ts resolves its cache root from cwd at import time.
  process.chdir(tempRoot);
  ({ writeWavToDiskCache } = await import('../server/hfTts.ts'));
});

afterAll(async () => {
  process.chdir(originalCwd);
  await fs.rm(tempRoot, { recursive: true, force: true });
});

describe('Hugging Face TTS disk cache bound', () => {
  it('prunes the oldest WAV files before writing a new one', async () => {
    const wav = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.alloc(1020),
    ]);
    for (let i = 0; i < 600; i += 1) {
      const file = path.join(cacheDir, `old_${String(i).padStart(4, '0')}.wav`);
      await fs.writeFile(file, wav);
      const past = new Date(Date.now() - (600 - i) * 1000);
      await fs.utimes(file, past, past);
    }

    await writeWavToDiskCache('new-cache-key', wav);

    const files = (await fs.readdir(cacheDir)).filter((name) => name.endsWith('.wav'));
    expect(files.length).toBeLessThanOrEqual(500);
    const expectedName = `${crypto.createHash('sha256').update('new-cache-key').digest('hex').slice(0, 24)}.wav`;
    expect(files).toContain(expectedName);
  }, 30_000);
});
