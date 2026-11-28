import type { ExamQuestion, QuestionGrade } from '@shared/types.ts';

/**
 * Deterministic local grader used in Demo Mode (and as instant fallback when offline).
 * Evaluates multiple-choice questions strictly and scores descriptive answers against
 * rubric keywords/phrases so the student gets concrete partial-credit feedback.
 */
export function gradeExamLocally(
  questions: ExamQuestion[],
  userAnswers: Record<string, string>,
): {
  grades: QuestionGrade[];
  totalScore: number;
  maxScore: number;
  overallDiagnosis: string;
} {
  const grades: QuestionGrade[] = questions.map((q) => {
    const raw = (userAnswers[q.id] ?? '').trim();

    if (!raw) {
      return {
        questionId: q.id,
        earnedPoints: 0,
        maxPoints: q.points,
        status: 'unanswered',
        feedback: '未回答でした。実況解説で「どこに着目して根拠を取るか」を確認しましょう。',
        missedRubricPoints: q.scoringRubric?.map((r) => r.point),
      };
    }

    if (q.type === 'choice') {
      const isCorrect = raw === q.correctChoiceId;
      const pickedChoice = q.choices?.find((c) => c.id === raw);
      const correctChoice = q.choices?.find((c) => c.id === q.correctChoiceId);
      const breakdown = q.choiceBreakdowns?.find((b) => b.choiceId === raw);

      if (isCorrect) {
        return {
          questionId: q.id,
          earnedPoints: q.points,
          maxPoints: q.points,
          status: 'correct',
          feedback: `正解です！（選択: ${pickedChoice?.label ?? raw}）${breakdown?.reason ? ` ${breakdown.reason}` : ''}`,
        };
      }

      return {
        questionId: q.id,
        earnedPoints: 0,
        maxPoints: q.points,
        status: 'incorrect',
        feedback: `不正解（選択: ${pickedChoice?.label ?? raw} / 正解: ${correctChoice?.label ?? q.correctChoiceId ?? q.modelAnswer}）。${
          breakdown?.reason || q.explanationSummary
        }`,
      };
    }

    // Descriptive scoring against rubric items
    const rubric = q.scoringRubric ?? [];
    const normalizedAnswer = normalizeTextForMatching(raw);
    if (rubric.length === 0) {
      const normalizedModel = normalizeTextForMatching(q.modelAnswer);
      const modelTokens = extractKeywords(q.modelAnswer);
      let earned = 0;
      if (normalizedModel && normalizedAnswer === normalizedModel) {
        earned = q.points;
      } else if (modelTokens.length > 0) {
        const hits = modelTokens.filter((tok) => normalizedAnswer.includes(tok)).length;
        const matchRatio = hits / modelTokens.length;
        earned = Math.min(q.points, Math.round(q.points * matchRatio));
      }
      const status =
        earned >= Math.max(1, Math.ceil(q.points * 0.8))
          ? 'correct'
          : earned > 0
            ? 'partial'
            : 'incorrect';
      return {
        questionId: q.id,
        earnedPoints: earned,
        maxPoints: q.points,
        status,
        feedback:
          status === 'correct'
            ? '模範解答の重要キーワードを的確に押さえられています！'
            : '模範解答と要素を見比べ、言い換えや因果関係が抜け落ちていないか確認しましょう。',
      };
    }

    const matched: string[] = [];
    const missed: string[] = [];
    let earnedWeight = 0;
    const totalWeight = rubric.reduce((acc, r) => acc + r.weight, 0) || 1;

    for (const item of rubric) {
      const tokens = extractKeywords(item.point);
      const hits = tokens.filter((tok) => normalizedAnswer.includes(tok));
      const hitThreshold = tokens.length <= 2 ? 1 : Math.max(2, Math.ceil(tokens.length * 0.3));

      if (hits.length >= hitThreshold) {
        matched.push(item.point);
        earnedWeight += item.weight;
      } else {
        missed.push(item.point);
      }
    }

    const earnedPoints = Math.min(q.points, Math.round((earnedWeight / totalWeight) * q.points));
    const status =
      earnedPoints >= q.points
        ? 'correct'
        : earnedPoints > 0
          ? 'partial'
          : 'incorrect';

    const feedback =
      status === 'correct'
        ? '必須の採点要素をすべて的確に言語化できています！素晴らしい記述です。'
        : status === 'partial'
          ? `重要な観点を押さえられています（${matched.length}/${rubric.length}要素達成）。不足要素「${missed.join('」「')}」を補うと満点になります。`
          : `核心となる採点要素が抜けています。特に「${missed[0] ?? '本文の因果関係'}」を本文根拠から引き直す流れを実況で確認しましょう。`;

    return {
      questionId: q.id,
      earnedPoints,
      maxPoints: q.points,
      status,
      feedback,
      matchedRubricPoints: matched,
      missedRubricPoints: missed,
    };
  });

  const totalScore = grades.reduce((sum, g) => sum + g.earnedPoints, 0);
  const maxScore = grades.reduce((sum, g) => sum + g.maxPoints, 0);
  const pct = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

  let overallDiagnosis = '';
  if (pct >= 85) {
    overallDiagnosis = `得点率 ${pct}%！本文の論理構造と根拠の位置を非常に高い精度で捉えられています。実況リプレイで「より速く迷わず解き切る思考順」を仕上げましょう。`;
  } else if (pct >= 60) {
    overallDiagnosis = `得点率 ${pct}%。大筋は掴めていますが、設問の言い換えや細かい条件照合で失点があります。実況解説の「根拠矢印」と「消去法×」のタイミングに注目して復習しましょう。`;
  } else {
    overallDiagnosis = `得点率 ${pct}%。今は伸びしろが最大の状態です！過程モードをステップ1から再生し、「最初にどこへ線を引き、何を予測しながら読むか」というプロの目線をインストールしましょう。`;
  }

  return { grades, totalScore, maxScore, overallDiagnosis };
}

function normalizeTextForMatching(str: string): string {
  return str
    .toLowerCase()
    .replace(/[\s、。・「」『』（）()[\]【】,:;!?！？]/g, '');
}

function extractKeywords(point: string): string[] {
  const tokenSet = new Set<string>();

  // Extract Kanji runs, Katakana runs, and English content words
  const runs = point.match(/[一-龥々]{2,}|[ァ-ヶー]{2,}|[a-zA-Z]{3,}/g) ?? [];
  for (const rawRun of runs) {
    const run = rawRun.toLowerCase();
    // Break 4+ Kanji compounds (e.g. 正解到達, 即時回答) into 2-char stems as well
    if (/^[一-龥々]{4,}$/.test(run)) {
      for (let i = 0; i <= run.length - 2; i += 2) {
        tokenSet.add(run.slice(i, i + 2));
      }
      if (run.length % 2 === 1) {
        tokenSet.add(run.slice(run.length - 2));
      }
    } else {
      tokenSet.add(run);
    }
  }

  // Also keep shorter delimited segments (e.g. 回り道, 枠組み)
  const cleaned = point.replace(/[（）()「」『』【】、。・,:;／/]/g, ' ');
  for (const part of cleaned.split(/\s+/)) {
    const trimmed = part.trim().toLowerCase();
    if (trimmed.length >= 2 && trimmed.length <= 5) {
      tokenSet.add(trimmed);
    }
  }

  if (tokenSet.size > 0) {
    return Array.from(tokenSet);
  }

  const normalized = normalizeTextForMatching(point);
  return normalized.length >= 2 ? [normalized.slice(0, 6)] : [];
}
