import { ensureAllChoicesMarked } from '@shared/choiceMarking.ts';
import { DEMO_PACKS } from '@/data/demoExams.ts';
import type { CommentaryStep, ExamQuestion, Subject } from '@shared/types.ts';
import { buildLocalFallbackGrading, buildLocalHeuristicSession } from '../server/localFallback.ts';
import { describe, expect, it } from 'vitest';

const SUBJECTS: Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];

describe('choiceMarking (every choice option gets explicit ○ or ×)', () => {
  for (const subject of SUBJECTS) {
    it(`marks ALL choices (①〜④) of every choice question with ○ (check) or × (strike) in DEMO_PACKS.${subject}`, () => {
      const pack = DEMO_PACKS[subject];
      const allAnns = pack.steps.flatMap((s) => s.annotations);

      for (const q of pack.questions) {
        if (q.type !== 'choice' || !q.choices) continue;
        for (const c of q.choices) {
          const mark = allAnns.find(
            (a) =>
              a.target.blockId === c.id &&
              (a.kind === 'check' || a.kind === 'strike'),
          );
          expect(
            mark,
            `${subject} ${q.id} choice ${c.id} (${c.label}) must have an explicit ○ or × annotation`,
          ).toBeDefined();
          if (c.id === q.correctChoiceId) {
            expect(mark!.kind).toBe('check');
          } else {
            expect(mark!.kind).toBe('strike');
          }
        }
      }
    });
  }

  it('fills in missing ○/× choice marks while preserving custom trap quotes and ordering ①→④', () => {
    const questions: ExamQuestion[] = [
      {
        id: 'q1',
        numberLabel: '問1',
        type: 'choice',
        prompt: '最も適切なものを選べ。',
        points: 50,
        choices: [
          { id: 'q1_c1', label: '①', text: '本文と逆の主張をしている選択肢である。' },
          { id: 'q1_c2', label: '②', text: '筆者の論理と完全に一致する正解の選択肢である。' },
          { id: 'q1_c3', label: '③', text: '本文には全く言及されていない内容を含む。' },
          { id: 'q1_c4', label: '④', text: 'すべて否定すべきだという極端な表現になっている。' },
        ],
        correctChoiceId: 'q1_c2',
        modelAnswer: '②',
        explanationSummary: '②が正解。',
      },
    ];
    const partialSteps: CommentaryStep[] = [
      {
        id: 's1',
        stepNumber: 1,
        phase: 'solving',
        title: '問1の解答',
        techniqueTag: '消去法',
        techniqueRule: '全選択肢を確認する。',
        monologue: '問1を確認する。',
        relatedQuestionId: 'q1',
        annotations: [
          {
            id: 'custom_c4',
            kind: 'strike',
            color: 'slate',
            category: 'evidence',
            target: { blockId: 'q1_c4', quote: 'すべて否定すべきだ' },
            label: '×極端表現',
          },
        ],
      },
    ];

    const completed = ensureAllChoicesMarked(questions, partialSteps);
    const anns = completed[0].annotations;
    expect(anns.map((a) => a.target.blockId)).toEqual(['q1_c1', 'q1_c2', 'q1_c3', 'q1_c4']);
    expect(anns.map((a) => a.kind)).toEqual(['strike', 'check', 'strike', 'strike']);
    // Custom authored quote & label for c4 is preserved!
    expect(anns[3].target.quote).toBe('すべて否定すべきだ');
    expect(anns[3].label).toBe('×極端表現');
  });

  it('marks 100% of multiple-choice options in localFallback heuristic sessions and grading', () => {
    const raw = `
テスト評論文

第一段落の本文である。しかし、対話こそが重要である。

問1 筆者の主張として最も適切なものを選べ。
① 対話は不要である。
② 対話こそが重要である。
③ 沈黙だけを守るべきだ。
④ 議論はすべて避けるべきだ。
`;
    const session = buildLocalHeuristicSession({
      subjectHint: 'modern_jp',
      rawText: raw,
    });
    const choiceQ = session.questions.find((q) => q.type === 'choice')!;
    expect(choiceQ.choices?.length).toBe(4);
    const allAnns = session.steps.flatMap((s) => s.annotations);
    for (const c of choiceQ.choices!) {
      const m = allAnns.find((a) => a.target.blockId === c.id);
      expect(m?.kind).toBe(c.id === choiceQ.correctChoiceId ? 'check' : 'strike');
    }

    const graded = buildLocalFallbackGrading({
      subject: 'modern_jp',
      title: session.title,
      blocks: session.blocks,
      questions: session.questions,
      userAnswers: { [choiceQ.id]: choiceQ.correctChoiceId! },
    });
    const gradedAnns = graded.steps.flatMap((s) => s.annotations);
    for (const c of choiceQ.choices!) {
      const m = gradedAnns.find((a) => a.target.blockId === c.id);
      expect(m?.kind).toBe(c.id === choiceQ.correctChoiceId ? 'check' : 'strike');
    }
  });
});
