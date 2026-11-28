import { createDemoSession } from '@/data/demoExams.ts';
import { analyzeWeaknesses } from '@/lib/weaknessAnalytics.ts';
import type { ExamSession } from '@shared/types.ts';
import { describe, expect, it } from 'vitest';

describe('weaknessAnalytics', () => {
  it('ranks weak techniques from graded sessions and builds 1-click drill presets', () => {
    const modern = createDemoSession('modern_jp');
    const gradedModern: ExamSession = {
      ...modern,
      userAttempt: {
        submittedAt: new Date().toISOString(),
        elapsedSeconds: 420,
        answers: { q1: 'q1_c1', q2: 'q2_c3', q3: '摩擦がなくなるから' },
        eliminatedChoices: {},
        scratchMarks: [],
        grades: [
          {
            questionId: 'q1',
            earnedPoints: 0,
            maxPoints: 35,
            status: 'incorrect',
            feedback: '本文と逆の選択肢を選んでしまいました。',
          },
          {
            questionId: 'q2',
            earnedPoints: 25,
            maxPoints: 25,
            status: 'correct',
            feedback: '正解',
          },
          {
            questionId: 'q3',
            earnedPoints: 14,
            maxPoints: 40,
            status: 'partial',
            feedback: '既成の枠組みが揺さぶられる要素が不足。',
            missedRubricPoints: ['既成の枠組みが揺さぶられ問い直す機会が失われる'],
          },
        ],
        totalScore: 39,
        maxScore: 100,
        overallDiagnosis: '対比と消去法を強化しよう。',
      },
    };

    const report = analyzeWeaknesses([gradedModern]);
    expect(report.totalSessions).toBe(1);
    expect(report.totalGradedSessions).toBe(1);
    expect(report.overallAvgPct).toBe(39);

    const modernStat = report.subjectStats.find((s) => s.subject === 'modern_jp');
    expect(modernStat?.avgScorePct).toBe(39);
    expect(report.weaknesses.length).toBeGreaterThanOrEqual(2);
    expect(report.weaknesses[0].drillPreset.subject).toBe('modern_jp');
    expect(report.weaknesses[0].drillPreset.topic.length).toBeGreaterThan(5);
  });

  it('provides helpful starter recommendations even when history is empty', () => {
    const report = analyzeWeaknesses([]);
    expect(report.totalSessions).toBe(0);
    expect(report.overallAvgPct).toBeNull();
    expect(report.weaknesses.length).toBeGreaterThanOrEqual(1);
    expect(report.weaknesses[0].severity).toBe('tip');
    expect(report.weaknesses[0].drillPreset.difficulty).toBe('kyotsu');
  });

  it('keeps the newest feedback and carries difficulty into drillPreset when multiple sessions exist', () => {
    const base = createDemoSession('modern_jp');
    const makeGraded = (id: string, feedback: string, difficulty: 'kyotsu' | 'sokei_kyutei'): ExamSession => ({
      ...base,
      id,
      difficulty,
      userAttempt: {
        submittedAt: new Date().toISOString(),
        elapsedSeconds: 300,
        answers: { q1: 'q1_c1' },
        eliminatedChoices: {},
        scratchMarks: [],
        grades: [
          { questionId: 'q1', earnedPoints: 0, maxPoints: 35, status: 'incorrect', feedback },
        ],
        totalScore: 0,
        maxScore: 35,
        overallDiagnosis: '復習しよう',
      },
    });

    // Sessions are ordered newest-first as returned by loadHistory()
    const report = analyzeWeaknesses([
      makeGraded('newest', '最新の講評です', 'sokei_kyutei'),
      makeGraded('older', '古い講評です', 'kyotsu'),
    ]);
    expect(report.weaknesses[0].summary).toBe('最新の講評です');
    expect(report.weaknesses[0].drillPreset.difficulty).toBe('sokei_kyutei');
  });
});
