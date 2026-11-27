import { describe, expect, it } from 'vitest';
import { splitVerticalTypographyRuns } from '../src/lib/verticalTypography.ts';

describe('Vertical Japanese typography (JIS X 4051 Latin/digit runs)', () => {
  it('preserves exact text verbatim while classifying upright, tate-chu-yoko, and sideways Latin runs', () => {
    const input = '近年、AIやITの発展でA社と20代のSNS・ChatGPT利用が2026年に広がった。';
    const runs = splitVerticalTypographyRuns(input);

    // Character-for-character verbatim preservation (zero drift for quote matching & text selection)
    expect(runs.map((r) => r.text).join('')).toBe(input);

    expect(runs.find((r) => r.text === 'AI')?.kind).toBe('tcy');
    expect(runs.find((r) => r.text === 'IT')?.kind).toBe('tcy');
    expect(runs.find((r) => r.text === '20')?.kind).toBe('tcy');
    expect(runs.find((r) => r.text === 'A')?.kind).toBe('upright');
    expect(runs.find((r) => r.text === 'SNS')?.kind).toBe('latin');
    expect(runs.find((r) => r.text === 'ChatGPT')?.kind).toBe('latin');
    expect(runs.find((r) => r.text === '2026')?.kind).toBe('latin');
  });

  it('handles pure Japanese, single digits, and hyphenated Latin tokens cleanly', () => {
    const pureJp = '私たちは日常のあらゆる疑問を検索する。';
    expect(splitVerticalTypographyRuns(pureJp)).toEqual([{ text: pureJp, kind: 'normal' }]);

    const hyphen = '第1章のGPT-4とAIモデルをB氏が分析した。';
    const runs = splitVerticalTypographyRuns(hyphen);
    expect(runs.map((r) => r.text).join('')).toBe(hyphen);
    expect(runs.find((r) => r.text === '1')?.kind).toBe('upright');
    expect(runs.find((r) => r.text === 'GPT-4')?.kind).toBe('latin');
    expect(runs.find((r) => r.text === 'AI')?.kind).toBe('tcy');
    expect(runs.find((r) => r.text === 'B')?.kind).toBe('upright');
  });
});
