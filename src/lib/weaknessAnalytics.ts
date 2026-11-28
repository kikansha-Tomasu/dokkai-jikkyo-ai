import { SUBJECT_META } from '@shared/techniques.ts';
import type {
  DifficultyLevel,
  ExamSession,
  QuestionFormatPreference,
  Subject,
  WeaknessDrillPreset,
} from '@shared/types.ts';

export interface SubjectStats {
  subject: Subject;
  sessionCount: number;
  gradedCount: number;
  avgScorePct: number | null;
  bestScorePct: number | null;
}

export interface WeaknessInsight {
  id: string;
  subject: Subject;
  techniqueTag: string;
  missCount: number;
  totalChecks: number;
  severity: 'high' | 'medium' | 'tip';
  summary: string;
  drillPreset: WeaknessDrillPreset;
}

export interface WeaknessReport {
  totalSessions: number;
  totalGradedSessions: number;
  overallAvgPct: number | null;
  subjectStats: SubjectStats[];
  weaknesses: WeaknessInsight[];
}

const FOUR_SUBJECTS: Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];

/**
 * Analyzes saved exam sessions & graded attempts to compute per-subject mastery
 * and ranked weakness techniques with 1-click AI drill presets.
 */
export function analyzeWeaknesses(sessions: ExamSession[]): WeaknessReport {
  const subjectStats: SubjectStats[] = FOUR_SUBJECTS.map((subj) => {
    const items = sessions.filter((s) => s.subject === subj);
    const graded = items.filter((s) => s.userAttempt && s.userAttempt.maxScore > 0);
    const pcts = graded.map((s) =>
      Math.round((s.userAttempt!.totalScore / s.userAttempt!.maxScore) * 100),
    );
    return {
      subject: subj,
      sessionCount: items.length,
      gradedCount: graded.length,
      avgScorePct:
        pcts.length > 0 ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null,
      bestScorePct: pcts.length > 0 ? Math.max(...pcts) : null,
    };
  });

  const gradedAll = sessions.filter((s) => s.userAttempt && s.userAttempt.maxScore > 0);
  const overallAvgPct =
    gradedAll.length > 0
      ? Math.round(
          gradedAll.reduce(
            (sum, s) => sum + (s.userAttempt!.totalScore / s.userAttempt!.maxScore) * 100,
            0,
          ) / gradedAll.length,
        )
      : null;

  // Tally missed/partial questions by (subject, techniqueTag)
  const bucketMap = new Map<
    string,
    {
      subject: Subject;
      techniqueTag: string;
      missCount: number;
      totalChecks: number;
      descriptiveMisses: number;
      choiceMisses: number;
      latestFeedback: string;
      latestDifficulty?: DifficultyLevel;
      missedRubrics: string[];
    }
  >();

  for (const session of gradedAll) {
    const attempt = session.userAttempt!;
    for (const grade of attempt.grades) {
      const q = session.questions.find((item) => item.id === grade.questionId);
      const relatedStep = session.steps.find((st) => st.relatedQuestionId === grade.questionId);
      const tag =
        relatedStep?.techniqueTag ||
        (q?.type === 'descriptive'
          ? '記述要素の組み立て'
          : SUBJECT_META[session.subject].techniques[0]?.name ?? '根拠照合');

      const key = `${session.subject}::${tag}`;
      const bucket = bucketMap.get(key) ?? {
        subject: session.subject,
        techniqueTag: tag,
        missCount: 0,
        totalChecks: 0,
        descriptiveMisses: 0,
        choiceMisses: 0,
        latestFeedback: '',
        latestDifficulty: undefined,
        missedRubrics: [],
      };

      bucket.totalChecks += 1;
      if (grade.status !== 'correct') {
        bucket.missCount += 1;
        if (q?.type === 'descriptive') bucket.descriptiveMisses += 1;
        else bucket.choiceMisses += 1;
        // gradedAll is ordered newest-first, so keep the first (most recent) feedback & difficulty
        if (grade.feedback && !bucket.latestFeedback) bucket.latestFeedback = grade.feedback;
        if (session.difficulty && !bucket.latestDifficulty) {
          bucket.latestDifficulty = session.difficulty;
        }
        if (grade.missedRubricPoints) {
          bucket.missedRubrics.push(...grade.missedRubricPoints);
        }
      }
      bucketMap.set(key, bucket);
    }
  }

  const weaknesses: WeaknessInsight[] = Array.from(bucketMap.values())
    .filter((b) => b.missCount > 0)
    .sort((a, b) => b.missCount - a.missCount || b.missCount / b.totalChecks - a.missCount / a.totalChecks)
    .slice(0, 4)
    .map((b, idx) => {
      const format: QuestionFormatPreference =
        b.descriptiveMisses > b.choiceMisses
          ? 'descriptive'
          : b.choiceMisses > b.descriptiveMisses
            ? 'choice'
            : 'mixed';
      const missRate = b.missCount / Math.max(1, b.totalChecks);
      const rubricHint = b.missedRubrics[0] ? `（特に「${b.missedRubrics[0]}」の抜けに注意）` : '';

      return {
        id: `weak_${idx}_${b.subject}`,
        subject: b.subject,
        techniqueTag: b.techniqueTag,
        missCount: b.missCount,
        totalChecks: b.totalChecks,
        severity: missRate >= 0.6 || b.missCount >= 2 ? 'high' : 'medium',
        summary:
          b.latestFeedback ||
          `${SUBJECT_META[b.subject].name}の「${b.techniqueTag}」で失点傾向があります${rubricHint}。`,
        drillPreset: {
          subject: b.subject,
          difficulty: b.latestDifficulty ?? 'kyotsu',
          format,
          topic: `${b.techniqueTag}を徹底強化する入試問題${rubricHint}`,
          reason: `${SUBJECT_META[b.subject].name}「${b.techniqueTag}」の弱点克服特訓`,
        },
      };
    });

  // If no mistakes recorded yet, recommend balanced starter drills for untouched subjects
  if (weaknesses.length === 0) {
    const untouched = subjectStats.filter((s) => s.gradedCount === 0);
    const candidates = untouched.length > 0 ? untouched.slice(0, 2) : subjectStats.slice(0, 2);
    candidates.forEach((st, idx) => {
      const meta = SUBJECT_META[st.subject];
      const coreTech = meta.techniques[0]?.name ?? '基本読解';
      weaknesses.push({
        id: `starter_${idx}_${st.subject}`,
        subject: st.subject,
        techniqueTag: coreTech,
        missCount: 0,
        totalChecks: st.gradedCount,
        severity: 'tip',
        summary:
          st.gradedCount === 0
            ? `${meta.name}の演習記録がまだありません。まず1題解いて弱点テクニックを診断しましょう！`
            : `${meta.name}は好調（平均${st.avgScorePct}%）です！さらに難度の高い実践問題で「${coreTech}」を盤石にしましょう。`,
        drillPreset: {
          subject: st.subject,
          difficulty: 'kyotsu',
          format: 'mixed',
          topic: meta.presets[0] ?? `${coreTech}を鍛える標準問題`,
          reason: `${meta.name}「${coreTech}」の診断＆実戦演習`,
        },
      });
    });
  }

  return {
    totalSessions: sessions.length,
    totalGradedSessions: gradedAll.length,
    overallAvgPct,
    subjectStats,
    weaknesses,
  };
}
