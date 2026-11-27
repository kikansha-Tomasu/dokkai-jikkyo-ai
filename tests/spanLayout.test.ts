import { buildTextSegments, findQuoteRange } from '@/lib/spanLayout.ts';
import { describe, expect, it } from 'vitest';

describe('spanLayout', () => {
  it('resolves repeated quote occurrences deterministically', () => {
    const text = 'これこそがこれの核心であり、これを見逃してはならない。';
    expect(findQuoteRange(text, 'これ', 0)).toEqual({ start: 0, end: 2 });
    expect(findQuoteRange(text, 'これ', 1)).toEqual({ start: 5, end: 7 });
    expect(findQuoteRange(text, 'これ', 2)).toEqual({ start: 14, end: 16 });
    // Out-of-bounds occurrence falls back to first match
    expect(findQuoteRange(text, 'これ', 9)).toEqual({ start: 0, end: 2 });
  });

  it('splits overlapping annotations cleanly without losing any character', () => {
    const text = 'しかし、回り道を強いられる「摩擦」の中でこそ枠組みが揺さぶられる。';
    const { segments, resolved } = buildTextSegments(text, [
      { id: 'pre_a', quote: '回り道を強いられる「摩擦」の中でこそ', isPreUnderline: true, underlineLabel: 'A' },
      { id: 'ann_box', quote: 'しかし' },
      { id: 'ann_inner', quote: '「摩擦」' },
    ]);

    expect(resolved).toHaveLength(3);
    expect(segments.map((s) => s.text).join('')).toBe(text);

    const frictionSeg = segments.find((s) => s.text === '「摩擦」');
    expect(frictionSeg).toBeDefined();
    expect(frictionSeg?.anchorIds).toContain('pre_a');
    expect(frictionSeg?.anchorIds).toContain('ann_inner');
    expect(frictionSeg?.preUnderlineLabels).toEqual(['A']);
  });

  it('handles empty text and unmatched quotes gracefully', () => {
    expect(buildTextSegments('', [{ id: 'a', quote: 'foo' }]).segments).toEqual([]);
    const res = buildTextSegments('本文テキスト', [{ id: 'a', quote: '存在しない語句' }]);
    expect(res.resolved).toHaveLength(0);
    expect(res.segments).toHaveLength(1);
    expect(res.segments[0].text).toBe('本文テキスト');
  });
});
