import {
  normalizeAnalyzedSession,
  normalizeBox2D,
  normalizeGrades,
  safeParseJson,
} from '../server/normalizer.ts';
import type { ExamQuestion } from '../shared/types.ts';
import { describe, expect, it } from 'vitest';

describe('server/normalizer', () => {
  it('parses JSON even when wrapped in markdown code fences', () => {
    const parsed = safeParseJson<{ title: string }>('```json\n{"title":"評論文テスト"}\n```');
    expect(parsed.title).toBe('評論文テスト');
  });

  it('clamps and orders inverted or out-of-range box_2d coordinates safely', () => {
    expect(normalizeBox2D([950, 1200, -10, 400])).toEqual([0, 400, 950, 1000]);
    expect(normalizeBox2D([100, 100, 100, 100])).toEqual([100, 100, 108, 108]);
    expect(normalizeBox2D([1, 2])).toBeUndefined();
  });

  it('normalizes an AI analysis payload with resilient defaults', () => {
    const session = normalizeAnalyzedSession(
      {
        subject: 'modern_jp',
        title: '現代文サンプル',
        writingDirection: 'vertical',
        blocks: [{ id: 'p1', text: 'しかし、これは重要である。' }],
        questions: [
          {
            id: 'q1',
            type: 'choice',
            prompt: '筆者の主張を選べ。',
            points: 50,
            choices: [{ id: 'q1_c1', label: '①', text: '重要である' }],
            correctChoiceId: 'q1_c1',
            modelAnswer: '①',
            explanationSummary: 'しかし以降が主張。',
          },
        ],
        steps: [
          {
            phase: 'reading',
            title: '逆接を囲む',
            techniqueTag: '逆接マーカー',
            techniqueRule: '逆接の後ろが主張',
            monologue: 'しかしを囲もう！',
            annotations: [
              {
                kind: 'box',
                color: 'emerald',
                category: 'logic',
                target: { blockId: 'p1', quote: 'しかし', pageIndex: 0, box_2d: [50, 800, 120, 840] },
              },
              {
                // Missing both box_2d and quote -> safely dropped
                kind: 'underline',
                color: 'crimson',
                category: 'logic',
                target: {},
              },
            ],
          },
        ],
        readingMap: {
          mainTheme: '主題',
          thesisSummary: '要旨',
          structureNodes: [],
          overallAdvice: '助言',
        },
      },
      { subjectHint: 'auto', usedModel: 'gemini-4-hydrogen' },
    );

    expect(session.subject).toBe('modern_jp');
    expect(session.steps).toHaveLength(1);
    expect(session.steps[0].stepNumber).toBe(1);
    expect(session.steps[0].annotations).toHaveLength(1);
    expect(session.steps[0].annotations[0].target.box_2d).toEqual([50, 800, 120, 840]);
  });

  it('clamps earnedPoints to question maxPoints during grade normalization', () => {
    const questions: ExamQuestion[] = [
      {
        id: 'q1',
        numberLabel: '問1',
        type: 'descriptive',
        prompt: '説明せよ',
        points: 30,
        modelAnswer: '答え',
        explanationSummary: '解説',
      },
    ];
    const grades = normalizeGrades(
      [{ questionId: 'q1', earnedPoints: 999, maxPoints: 30, status: 'correct', feedback: '良い' }],
      questions,
    );
    expect(grades[0].earnedPoints).toBe(30);
    expect(grades[0].status).toBe('correct');
  });

  it('does not coerce null or empty-string pageIndex to 0 for text-only annotations', () => {
    const session = normalizeAnalyzedSession(
      {
        subject: 'modern_jp',
        title: 'テキスト問題',
        writingDirection: 'vertical',
        blocks: [{ id: 'p1', text: 'しかし、これは重要である。' }],
        questions: [],
        steps: [
          {
            phase: 'reading',
            title: 'テスト',
            techniqueTag: '逆接',
            techniqueRule: 'ルール',
            monologue: '実況',
            annotations: [
              {
                kind: 'box',
                color: 'emerald',
                category: 'logic',
                target: { blockId: 'p1', quote: 'しかし', pageIndex: null },
              },
              {
                kind: 'underline',
                color: 'crimson',
                category: 'logic',
                target: { blockId: 'p1', quote: '重要', pageIndex: '' },
              },
            ],
          },
        ],
        readingMap: {
          mainTheme: '主題',
          thesisSummary: '要旨',
          structureNodes: [],
          overallAdvice: '助言',
        },
      },
      { subjectHint: 'auto', usedModel: 'test' },
    );
    expect(session.steps[0].annotations[0].target.pageIndex).toBeUndefined();
    expect(session.steps[0].annotations[1].target.pageIndex).toBeUndefined();
  });
});
