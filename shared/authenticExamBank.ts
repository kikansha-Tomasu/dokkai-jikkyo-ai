import { buildClassicalJpExamSpec } from './examBank/classicalJp.ts';
import { buildEnglishExamSpec } from './examBank/english.ts';
import { buildKanbunExamSpec } from './examBank/kanbun.ts';
import { buildModernJpExamSpec } from './examBank/modernJp.ts';
import { getExamBlueprint, resolveQuestionTypesForFormat } from './examBlueprints.ts';
import { DIFFICULTY_META, SUBJECT_META } from './techniques.ts';
import type {
  DifficultyLevel,
  ExamQuestion,
  GeneratedExamDraft,
  QuestionFormatPreference,
  Subject,
} from './types.ts';

function allocatePoints(count: number): number[] {
  if (count <= 0) return [];
  const base = Math.floor(100 / count);
  const rem = 100 - base * count;
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? base + rem : base));
}

/**
 * Generates an authentic, university-entrance-exam-scale exam draft across all
 * 4 subjects (現代文・古文・漢文・英語) × 4 difficulties (共通テスト〜東大・京大).
 * Every subject × difficulty combination has a completely distinct full-length passage,
 * difficulty-calibrated questions, choice breakdowns, and scoring rubrics.
 */
export function buildAuthenticExamDraft(params: {
  subject: Subject;
  difficulty: DifficultyLevel;
  format: QuestionFormatPreference;
  topic?: string;
  usedModelLabel?: string;
}): GeneratedExamDraft {
  const bp = getExamBlueprint(params.subject, params.difficulty);
  const topicClean = params.topic?.trim() || '';
  const spec =
    params.subject === 'english'
      ? buildEnglishExamSpec(params.difficulty, topicClean)
      : params.subject === 'classical_jp'
        ? buildClassicalJpExamSpec(params.difficulty)
        : params.subject === 'kanbun'
          ? buildKanbunExamSpec(params.difficulty)
          : buildModernJpExamSpec(params.difficulty, topicClean);

  const qTypes = resolveQuestionTypesForFormat(bp, params.format);
  const pts = allocatePoints(qTypes.length);
  let cIdx = 0;
  let dIdx = 0;

  const questions: ExamQuestion[] = qTypes.map((t, idx) => {
    const qId = `q${idx + 1}`;
    const numberLabel = params.subject === 'english' ? `Q${idx + 1}` : `問${idx + 1}`;
    const points = pts[idx] ?? 25;

    if (t === 'choice') {
      const tpl = spec.choicePool[cIdx % spec.choicePool.length];
      cIdx += 1;
      const remappedChoices = (tpl.choices ?? []).map((c, ci) => ({
        ...c,
        id: `${qId}_c${ci + 1}`,
      }));
      const oldCorrectIdx = Math.max(
        0,
        (tpl.choices ?? []).findIndex((c) => c.id === tpl.correctChoiceId),
      );
      const correctChoiceId = remappedChoices[oldCorrectIdx]?.id ?? `${qId}_c1`;
      const remappedBreakdowns = (tpl.choiceBreakdowns ?? []).map((b, bi) => ({
        ...b,
        choiceId: remappedChoices[bi]?.id ?? `${qId}_c${bi + 1}`,
      }));
      return {
        ...tpl,
        id: qId,
        numberLabel,
        points,
        choices: remappedChoices,
        correctChoiceId,
        choiceBreakdowns: remappedBreakdowns,
      };
    }

    const tpl = spec.descriptivePool[dIdx % spec.descriptivePool.length];
    dIdx += 1;
    const rubric = tpl.scoringRubric ?? [{ point: '本文の根拠を踏まえた的確な記述', weight: points }];
    const scaledRubric = rubric.map((r, ri, arr) => ({
      point: r.point,
      weight:
        ri === arr.length - 1
          ? points - Math.floor(points / arr.length) * (arr.length - 1)
          : Math.floor(points / arr.length),
    }));
    return {
      ...tpl,
      id: qId,
      numberLabel,
      points,
      maxChars: tpl.maxChars ?? bp.descriptiveMaxChars,
      scoringRubric: scaledRubric,
    };
  });

  const subjectMeta = SUBJECT_META[params.subject];
  const diffMeta = DIFFICULTY_META[params.difficulty];

  return {
    id: `exam_${params.subject}_${params.difficulty}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    subject: params.subject,
    difficulty: params.difficulty,
    title: spec.title,
    subtitle: `${subjectMeta.name}（${diffMeta.shortLabel}・入試本番演習）`,
    writingDirection: subjectMeta.defaultDirection,
    targetMinutes: bp.targetMinutes,
    blocks: spec.blocks,
    questions,
    usedModel: params.usedModelLabel ?? 'ローカル作問エンジン（入試標準）',
  };
}
