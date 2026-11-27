export type VerticalRunKind = 'normal' | 'tcy' | 'upright' | 'latin';

export interface VerticalTextRun {
  text: string;
  kind: VerticalRunKind;
}

const ASCII_ALNUM_RUN_RE = /[A-Za-z0-9]+(?:['’.\-/][A-Za-z0-9]+)*/g;

/**
 * Splits Japanese vertical-rl text into JIS X 4051 typography runs without
 * adding, removing, or altering a single character (100% safe for DOM text
 * selection, `getClientRects()`, and quote anchor resolution):
 *
 * - 2-letter uppercase acronyms (`AI`, `IT`, `DX`, `PC`) or 2-digit numbers (`20`, `21`)
 *   -> `'tcy'` (縦中横 / `text-combine-upright: all`)
 * - Single standalone ASCII letter or digit (`A`, `B`, `X`, `1`)
 *   -> `'upright'` (`text-orientation: upright`)
 * - Longer Latin words / acronyms / 4-digit years (`SNS`, `ChatGPT`, `Internet`, `2026`)
 *   -> `'latin'` (clean 90° clockwise sideways run with `font-feature-settings: normal`)
 * - Everything else (Japanese Kanji/Kana/full-width punctuation)
 *   -> `'normal'`
 */
export function splitVerticalTypographyRuns(text: string): VerticalTextRun[] {
  if (!text) return [];

  const runs: VerticalTextRun[] = [];
  let lastIndex = 0;

  ASCII_ALNUM_RUN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ASCII_ALNUM_RUN_RE.exec(text)) !== null) {
    const start = match.index;
    const token = match[0];
    if (start > lastIndex) {
      runs.push({ text: text.slice(lastIndex, start), kind: 'normal' });
    }

    let kind: VerticalRunKind = 'latin';
    if (token.length === 1) {
      kind = 'upright';
    } else if (/^(?:[A-Z]{2}|\d{2})$/.test(token)) {
      kind = 'tcy';
    }

    runs.push({ text: token, kind });
    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    runs.push({ text: text.slice(lastIndex), kind: 'normal' });
  }

  return runs;
}
