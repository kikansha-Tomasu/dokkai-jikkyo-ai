import { DEMO_PACKS } from '@/data/demoExams.ts';
import { gradeExamLocally } from '@/lib/grading.ts';
import { describe, expect, it } from 'vitest';

describe('grading', () => {
  it('scores multiple-choice and rubric-based descriptive answers accurately', () => {
    const questions = DEMO_PACKS.modern_jp.questions;

    const fullResult = gradeExamLocally(questions, {
      q1: 'q1_c2',
      q2: 'q2_c3',
      q3: '検索で滑らかな正解だけを得ることで、回り道や摩擦が失われ、既成の枠組みを問い直す機会がなくなること。',
    });

    expect(fullResult.totalScore).toBe(100);
    expect(fullResult.maxScore).toBe(100);
    expect(fullResult.grades.every((g) => g.status === 'correct')).toBe(true);
  });

  it('handles wrong choices, partial descriptive answers, and unanswered questions', () => {
    const questions = DEMO_PACKS.modern_jp.questions;

    const result = gradeExamLocally(questions, {
      q1: 'q1_c4',
      q2: '',
      q3: '回り道や摩擦がなくなるから。',
    });

    expect(result.grades[0].status).toBe('incorrect');
    expect(result.grades[0].earnedPoints).toBe(0);
    expect(result.grades[1].status).toBe('unanswered');
    expect(result.grades[2].status).toBe('partial');
    expect(result.grades[2].earnedPoints).toBeGreaterThan(0);
    expect(result.grades[2].earnedPoints).toBeLessThan(questions[2].points);
  });

  it('scores descriptive answers without a rubric by modelAnswer keywords rather than raw length', () => {
    const q = {
      id: 'q_norubric',
      numberLabel: '問1',
      type: 'descriptive' as const,
      prompt: '筆者の主張を説明せよ。',
      points: 20,
      modelAnswer: '既成の枠組みを問い直し、他者との対話を通じて新たな視点を得ること。',
      explanationSummary: 'キーワードを押さえる。',
    };

    const exact = gradeExamLocally([q], { q_norubric: q.modelAnswer });
    expect(exact.grades[0].status).toBe('correct');
    expect(exact.grades[0].earnedPoints).toBe(20);

    const gibberish = gradeExamLocally([q], {
      q_norubric: 'ああああああああああああああああああああああああああああああああああああ',
    });
    expect(gibberish.grades[0].status).toBe('incorrect');
    expect(gibberish.grades[0].earnedPoints).toBe(0);
  });
});
