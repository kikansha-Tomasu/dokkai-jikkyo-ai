import {
  buildConcatenatedWavBuffer,
  normalizeHfVoice,
  normalizeTextForSpeech,
  prepareTaggedSpeechChunks,
  splitBilingualSpeechChunks,
} from '../server/hfTts.ts';
import {
  convertHistoricalKanaToModern,
  convertJapaneseChunkToAccurateReading,
  prepareJapaneseForStyleBertVits2,
} from '../server/japaneseReading.ts';
import { DEMO_PACKS } from '../src/data/demoExams.ts';
import { describe, expect, it } from 'vitest';

const KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3005]/;

describe('hfTts (Hugging Face Supertonic-3 bilingual TTS helpers)', () => {
  it('normalizes Japanese exam symbols into natural spoken Japanese without duplicating labels', () => {
    const out = normalizeTextForSpeech(
      '問1の①は本文と逆で×、②は「摩擦」⇔「滑らかな回答」と一致し◎。STEP 2で＝を確認。対比（⇔）とイコール（＝）を整理。',
    );
    expect(out).toContain('1番は');
    expect(out).toContain('2番は');
    expect(out).toContain('バツ');
    expect(out).toContain('対比');
    expect(out).toContain('正解の二重丸');
    expect(out).toContain('ステップ2');
    expect(out).toContain('イコール');
    expect(out).not.toMatch(/[⇔＝◎×①②]/);
    expect(out).not.toContain('対比、対比');
    expect(out).not.toContain('イコール、イコール');
  });

  it('converts classical Japanese historical kana accurately without corrupting modern particles', () => {
    expect(convertHistoricalKanaToModern('静かに吹き澄ましたまふに')).toBe('静かに吹き澄ましたまうに');
    expect(convertHistoricalKanaToModern('若き日に仕へまつりし')).toBe('若き日につかえまつりし');
    expect(convertHistoricalKanaToModern('露違はず')).toBe('露たがわず');
    expect(convertHistoricalKanaToModern('聞きゐたる老僧、あはれ、ゆゑ、おはしけるか')).toBe(
      '聞きいたる老僧、あわれ、ゆえ、おわしけるか',
    );
    // Modern particles (`とは`, `思いは`, `問いは`) must NEVER be corrupted
    expect(convertHistoricalKanaToModern('真の知性とは何か。思いは深く、問いは鋭い。')).toBe(
      '真の知性とは何か。思いは深く、問いは鋭い。',
    );
  });

  it('converts Kanji, homographs, classical Japanese, and Kanbun phrases into accurate kana readings', async () => {
    const kanbunChunks = await prepareTaggedSpeechChunks(
      '第1段落に「王問於良医曰（王→良医）」がある。傍線部B「豈可徒以名高為賢乎」は反語の正確な訳で◎、②は誤訳で×。',
    );
    const joined = kanbunChunks.map((c) => c.text).join('');
    expect(joined).toContain('おう、りょういに、といて、いわく');
    expect(joined).toContain('あに、いたずらに、なのたかきをもって、けんと、なすべけんや');
    expect(joined).toContain('せいかくなやくで');
    expect(joined).toContain('ごやくで');
    expect(joined).not.toContain('せいかくなわけ');
    expect(joined).not.toContain('あやまやく');
    expect(KANJI_RE.test(joined)).toBe(false);

    const classicalReading = await convertJapaneseChunkToAccurateReading(
      '承りし御父君の御音色に露違はず。若き日に仕へまつりしこと。',
    );
    expect(classicalReading).toContain('うけたまわりし、おんちちぎみの、おんねいろに、つゆたがわず');
    expect(classicalReading).toContain('わかきひにつかえまつりしこと');
    expect(KANJI_RE.test(classicalReading)).toBe(false);
  }, 30_000);

  it('produces zero Kanji leaks and zero unconverted historical kana across all 27 demo monologues', async () => {
    let stepCount = 0;
    for (const pack of Object.values(DEMO_PACKS)) {
      for (const step of pack.steps) {
        stepCount++;
        const chunks = await prepareTaggedSpeechChunks(step.monologue);
        expect(chunks.length).toBeGreaterThan(0);
        for (const chunk of chunks) {
          if (chunk.lang === 'ja') {
            expect(KANJI_RE.test(chunk.text), `Kanji leak in ${step.id}: ${chunk.text}`).toBe(false);
            expect(chunk.text, `Unconverted historical kana in ${step.id}`).not.toMatch(
              /たま[ふひへは]|つかへ|たがは|[ゐゑ]/,
            );
            expect(chunk.text).not.toContain('たいひ、たいひ');
            expect(chunk.text).not.toContain('イコール、イコール');
            expect(chunk.text).not.toContain('せいかくなわけ');
            expect(chunk.text).not.toContain('あやまやく');
          }
        }
      }
    }
    expect(stepCount).toBe(27);
  });

  it('preserves standard Kanji for Style-Bert-VITS2 DeBERTa prosody while fixing OpenJTalk homographs, classical kana, and Kanbun', () => {
    const gendai = prepareJapaneseForStyleBertVits2(
      'まず設問を先読みする。波線を引く。次文の「むしろ」を押さえる。関係詞節を区切る。',
    );
    // Standard modern Kanji stays intact for rich BERT prosody
    expect(gendai).toContain('設問');
    expect(gendai).toContain('先読み');
    // Known OpenJTalk homographs are fixed cleanly
    expect(gendai).toContain('なみせん');
    expect(gendai).toContain('つぎのぶん');
    expect(gendai).toContain('かんけいしせつ');

    const kobun = prepareJapaneseForStyleBertVits2(
      '傍線部Aに来たよ！吹き澄ましたまふに。連体形「たまふ」の下の「に」は接続助詞。若き日に仕へまつりしこと。御父君の御音色に露違はず。',
    );
    expect(kobun).toContain('吹き澄まし、たまうに');
    expect(kobun).toContain('れんたいけい');
    expect(kobun).toContain('のしたの');
    expect(kobun).toContain('つかえまつりし');
    expect(kobun).toContain('おんちちぎみ');
    expect(kobun).toContain('つゆたがわず');
    expect(kobun).not.toMatch(/たま[ふひへは]|仕へ|違はず|[ゐゑ]/);

    const kanbun = prepareJapaneseForStyleBertVits2(
      '血脈に針を打ち、治未病者上也。反語句形、正確な訳で、既病。',
    );
    expect(kanbun).toContain('けつみゃく');
    expect(kanbun).toContain('いまだやまざるを、ちするものは、じょうなり');
    expect(kanbun).toContain('はんごくけい');
    expect(kanbun).toContain('正確なやくで');
    expect(kanbun).toContain('きびょう');
  });

  it('splits pure Japanese, pure English, and mixed JP+EN commentary into native language chunks', () => {
    const jaChunks = splitBilingualSpeechChunks(
      'まず設問を先読みする。問1は傍線部Aに対する「筆者の見解」を四角で囲む。問2は指示語「この」を丸で囲む。',
    );
    expect(jaChunks.length).toBeGreaterThanOrEqual(1);
    expect(jaChunks.every((c) => c.lang === 'ja')).toBe(true);
    expect(jaChunks.every((c) => c.text.length <= 100)).toBe(true);

    const enChunks = splitBilingualSpeechChunks(
      'Many people assume that filling every idle minute with digital stimulation maximizes personal productivity. Yet cognitive neuroscientists disagree.',
    );
    expect(enChunks.length).toBeGreaterThanOrEqual(1);
    expect(enChunks.every((c) => c.lang === 'en')).toBe(true);

    const mixedChunks = splitBilingualSpeechChunks(
      'Q1は② "a low-stimulation pause allowed their default mode network to combine ideas creatively" が実験の因果と一致し◎、④ "permanently disable" は極端表現で×。',
    );
    const enParts = mixedChunks.filter((c) => c.lang === 'en');
    const jaParts = mixedChunks.filter((c) => c.lang === 'ja');
    expect(enParts.length).toBeGreaterThanOrEqual(2);
    expect(enParts.some((c) => c.text.includes('default mode network'))).toBe(true);
    expect(enParts.some((c) => c.text.includes('permanently disable'))).toBe(true);
    expect(jaParts.some((c) => c.text.includes('実験の因果'))).toBe(true);

    // Ellipsis inside quoted English must stay a single clean English chunk
    const ellipsisChunks = splitBilingualSpeechChunks(
      '後ろの "leaving short gaps unplugged ... protect human originality" に二重線だ！',
    );
    expect(
      ellipsisChunks.some(
        (c) => c.lang === 'en' && c.text.includes('leaving short gaps unplugged, protect human originality'),
      ),
    ).toBe(true);
  });

  it('concatenates PCM Float32 chunks into a valid 44.1kHz 16-bit mono WAV with clean pauses and normalization', () => {
    const sr = 44100;
    const toneA = new Float32Array(sr * 0.2);
    const toneB = new Float32Array(sr * 0.15);
    for (let i = 0; i < toneA.length; i++) toneA[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.25;
    for (let i = 0; i < toneB.length; i++) toneB[i] = Math.sin((2 * Math.PI * 660 * i) / sr) * 0.2;

    const { buffer, durationSec } = buildConcatenatedWavBuffer(
      [
        { samples: toneA, pauseAfterMs: 120 },
        { samples: toneB, pauseAfterMs: 0 },
      ],
      sr,
    );

    expect(buffer.toString('ascii', 0, 4)).toBe('RIFF');
    expect(buffer.toString('ascii', 8, 12)).toBe('WAVE');
    expect(buffer.readUInt16LE(22)).toBe(1); // Mono
    expect(buffer.readUInt32LE(24)).toBe(sr);
    expect(buffer.readUInt16LE(34)).toBe(16); // 16-bit PCM
    expect(durationSec).toBeGreaterThan(0.42);
    expect(durationSec).toBeLessThan(0.52);

    expect(normalizeHfVoice('M2')).toBe('M2');
    expect(normalizeHfVoice('invalid')).toBe('F1');
  });
});
