import { ensureAllChoicesMarked } from '../shared/choiceMarking.ts';
import { SUBJECT_META } from '../shared/techniques.ts';
import type {
  Annotation,
  AnnotationCategory,
  AnnotationColor,
  AnnotationKind,
  AnnotationTarget,
  Box2D,
  CommentaryStep,
  DifficultyLevel,
  ExamQuestion,
  ExamSession,
  GeneratedExamDraft,
  PageImageData,
  PassageBlock,
  QuestionGrade,
  ReadingMap,
  StepPhase,
  Subject,
} from '../shared/types.ts';

const VALID_SUBJECTS = new Set<Subject>(['modern_jp', 'classical_jp', 'kanbun', 'english']);
const VALID_KINDS = new Set<AnnotationKind>([
  'underline',
  'double_underline',
  'wavy_underline',
  'box',
  'circle',
  'bracket',
  'slash',
  'arrow',
  'relation',
  'callout',
  'strike',
  'check',
]);
const VALID_COLORS = new Set<AnnotationColor>([
  'crimson',
  'cobalt',
  'emerald',
  'amber',
  'plum',
  'slate',
]);
const VALID_CATEGORIES = new Set<AnnotationCategory>([
  'logic',
  'contrast',
  'reference',
  'grammar',
  'evidence',
]);
const VALID_PHASES = new Set<StepPhase>(['strategy', 'reading', 'solving', 'review']);

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeBox2D(raw: unknown): Box2D | undefined {
  if (!Array.isArray(raw) || raw.length !== 4) return undefined;
  const nums = raw.map((n) => Number(n));
  if (nums.some((n) => !Number.isFinite(n))) return undefined;
  const ymin = clamp(Math.round(Math.min(nums[0], nums[2])), 0, 1000);
  const xmin = clamp(Math.round(Math.min(nums[1], nums[3])), 0, 1000);
  const ymax = clamp(Math.round(Math.max(nums[0], nums[2])), 0, 1000);
  const xmax = clamp(Math.round(Math.max(nums[1], nums[3])), 0, 1000);
  // Ensure minimum visible footprint so zero-height/width boxes still draw cleanly
  return [
    ymin,
    xmin,
    Math.min(1000, Math.max(ymax, ymin + 8)),
    Math.min(1000, Math.max(xmax, xmin + 8)),
  ];
}

function normalizeTarget(raw: unknown, maxPageIndex: number): AnnotationTarget {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const box = normalizeBox2D(obj.box_2d);
  const boxes = Array.isArray(obj.boxes_2d)
    ? obj.boxes_2d.map((b) => normalizeBox2D(b)).filter((b): b is Box2D => Boolean(b))
    : undefined;
  const rawPage =
    typeof obj.pageIndex === 'number'
      ? obj.pageIndex
      : typeof obj.pageIndex === 'string' && obj.pageIndex.trim() !== ''
        ? Number(obj.pageIndex)
        : Number.NaN;
  const pageIndex = Number.isFinite(rawPage)
    ? clamp(Math.floor(rawPage), 0, Math.max(0, maxPageIndex))
    : box
      ? 0
      : undefined;

  return {
    blockId: typeof obj.blockId === 'string' && obj.blockId.trim() ? obj.blockId.trim() : undefined,
    quote: typeof obj.quote === 'string' && obj.quote.length > 0 ? obj.quote : undefined,
    occurrence:
      typeof obj.occurrence === 'number' && Number.isFinite(obj.occurrence)
        ? Math.max(0, Math.floor(obj.occurrence))
        : 0,
    pageIndex,
    box_2d: box,
    ...(boxes && boxes.length > 0 ? { boxes_2d: boxes } : {}),
  };
}

export function normalizeAnnotations(rawList: unknown, stepIdx: number, maxPageIndex: number): Annotation[] {
  if (!Array.isArray(rawList)) return [];
  const results: Annotation[] = [];

  rawList.forEach((item, idx) => {
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    const kind = VALID_KINDS.has(obj.kind as AnnotationKind)
      ? (obj.kind as AnnotationKind)
      : 'underline';
    const color = VALID_COLORS.has(obj.color as AnnotationColor)
      ? (obj.color as AnnotationColor)
      : 'crimson';
    const category = VALID_CATEGORIES.has(obj.category as AnnotationCategory)
      ? (obj.category as AnnotationCategory)
      : 'logic';
    const target = normalizeTarget(obj.target, maxPageIndex);
    const toTarget = obj.toTarget ? normalizeTarget(obj.toTarget, maxPageIndex) : undefined;

    if (!target.box_2d && !(target.blockId && target.quote)) {
      return;
    }

    results.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `ann_${stepIdx + 1}_${idx + 1}`,
      kind,
      color,
      category,
      target,
      toTarget:
        toTarget && (toTarget.box_2d || (toTarget.blockId && toTarget.quote))
          ? toTarget
          : undefined,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : undefined,
      relationSymbol:
        typeof obj.relationSymbol === 'string' && obj.relationSymbol.trim()
          ? obj.relationSymbol.trim()
          : undefined,
    });
  });

  return results;
}

export function normalizeSteps(rawSteps: unknown, maxPageIndex: number): CommentaryStep[] {
  if (!Array.isArray(rawSteps)) return [];
  return rawSteps
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((obj, idx) => ({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `step_${idx + 1}`,
      stepNumber: idx + 1,
      phase: VALID_PHASES.has(obj.phase as StepPhase) ? (obj.phase as StepPhase) : 'reading',
      title:
        typeof obj.title === 'string' && obj.title.trim()
          ? obj.title.trim()
          : `ステップ ${idx + 1}`,
      techniqueTag:
        typeof obj.techniqueTag === 'string' && obj.techniqueTag.trim()
          ? obj.techniqueTag.trim()
          : '読解ポイント',
      techniqueRule:
        typeof obj.techniqueRule === 'string' && obj.techniqueRule.trim()
          ? obj.techniqueRule.trim()
          : '本文の論理マーカーと設問条件を常にセットで確認しよう。',
      monologue:
        typeof obj.monologue === 'string' && obj.monologue.trim()
          ? obj.monologue.trim()
          : '',
      relatedQuestionId:
        typeof obj.relatedQuestionId === 'string' && obj.relatedQuestionId.trim()
          ? obj.relatedQuestionId.trim()
          : undefined,
      annotations: normalizeAnnotations(obj.annotations, idx, maxPageIndex),
    }));
}

export function normalizeBlocks(rawBlocks: unknown): PassageBlock[] {
  if (!Array.isArray(rawBlocks)) return [];
  return rawBlocks
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .map((obj, idx) => ({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `p${idx + 1}`,
      label: typeof obj.label === 'string' ? obj.label : undefined,
      text: typeof obj.text === 'string' ? obj.text : '',
      readingAid: typeof obj.readingAid === 'string' ? obj.readingAid : undefined,
      underlines: Array.isArray(obj.underlines)
        ? obj.underlines
            .filter(
              (u): u is { label: string; quote: string } =>
                Boolean(u && typeof u === 'object' && typeof (u as Record<string, unknown>).quote === 'string'),
            )
            .map((u, uIdx) => ({
              label: typeof u.label === 'string' && u.label ? u.label : String.fromCharCode(65 + uIdx),
              quote: u.quote,
            }))
        : undefined,
      kanbunTokens: Array.isArray(obj.kanbunTokens)
        ? obj.kanbunTokens
            .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object' && typeof (t as Record<string, unknown>).kanji === 'string'))
            .map((t) => ({
              kanji: String(t.kanji),
              okurigana: typeof t.okurigana === 'string' ? t.okurigana : undefined,
              kaeriten: typeof t.kaeriten === 'string' ? t.kaeriten : undefined,
              furigana: typeof t.furigana === 'string' ? t.furigana : undefined,
              underlineLabel: typeof t.underlineLabel === 'string' ? t.underlineLabel : undefined,
            }))
        : undefined,
    }));
}

export function normalizeQuestions(rawQuestions: unknown): ExamQuestion[] {
  if (!Array.isArray(rawQuestions)) return [];
  return rawQuestions
    .filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
    .map((obj, idx) => {
      const qId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : `q${idx + 1}`;
      const type = obj.type === 'descriptive' ? 'descriptive' : 'choice';
      const choices = Array.isArray(obj.choices)
        ? obj.choices
            .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
            .map((c, cIdx) => ({
              id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `${qId}_c${cIdx + 1}`,
              label: typeof c.label === 'string' && c.label.trim() ? c.label.trim() : `①②③④⑤⑥`[cIdx] ?? `(${cIdx + 1})`,
              text: typeof c.text === 'string' ? c.text : '',
            }))
        : undefined;

      return {
        id: qId,
        numberLabel:
          typeof obj.numberLabel === 'string' && obj.numberLabel.trim()
            ? obj.numberLabel.trim()
            : `問${idx + 1}`,
        type,
        prompt: typeof obj.prompt === 'string' ? obj.prompt : '',
        points:
          typeof obj.points === 'number' && Number.isFinite(obj.points) && obj.points > 0
            ? Math.round(obj.points)
            : 25,
        maxChars:
          typeof obj.maxChars === 'number' && Number.isFinite(obj.maxChars)
            ? Math.round(obj.maxChars)
            : undefined,
        choices,
        correctChoiceId: typeof obj.correctChoiceId === 'string' ? obj.correctChoiceId : undefined,
        modelAnswer: typeof obj.modelAnswer === 'string' ? obj.modelAnswer : '',
        scoringRubric: Array.isArray(obj.scoringRubric)
          ? obj.scoringRubric
              .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
              .map((r) => ({
                point: typeof r.point === 'string' ? r.point : '',
                weight: typeof r.weight === 'number' && Number.isFinite(r.weight) ? Math.round(r.weight) : 10,
              }))
          : undefined,
        explanationSummary:
          typeof obj.explanationSummary === 'string' ? obj.explanationSummary : '',
        choiceBreakdowns: Array.isArray(obj.choiceBreakdowns)
          ? obj.choiceBreakdowns
              .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
              .map((b) => ({
                choiceId: typeof b.choiceId === 'string' ? b.choiceId : '',
                verdict: b.verdict === 'correct' ? 'correct' : 'wrong',
                reason: typeof b.reason === 'string' ? b.reason : '',
              }))
          : undefined,
        evidenceAnnotationIds: Array.isArray(obj.evidenceAnnotationIds)
          ? obj.evidenceAnnotationIds.filter((id): id is string => typeof id === 'string')
          : undefined,
      };
    });
}

export function normalizeReadingMap(raw: unknown): ReadingMap {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    mainTheme: typeof obj.mainTheme === 'string' ? obj.mainTheme : '文章の主題',
    thesisSummary: typeof obj.thesisSummary === 'string' ? obj.thesisSummary : '',
    structureNodes: Array.isArray(obj.structureNodes)
      ? obj.structureNodes
          .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
          .map((n, idx) => ({
            label: typeof n.label === 'string' ? n.label : `段落${idx + 1}`,
            role: typeof n.role === 'string' ? n.role : '展開',
            summary: typeof n.summary === 'string' ? n.summary : '',
          }))
      : [],
    keyPairs: Array.isArray(obj.keyPairs)
      ? obj.keyPairs
          .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
          .map((p) => ({
            left: typeof p.left === 'string' ? p.left : '',
            relation: typeof p.relation === 'string' ? p.relation : '⇔',
            right: typeof p.right === 'string' ? p.right : '',
          }))
      : undefined,
    charactersOrRoles: Array.isArray(obj.charactersOrRoles)
      ? obj.charactersOrRoles
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .map((c) => ({
            name: typeof c.name === 'string' ? c.name : '',
            role: typeof c.role === 'string' ? c.role : '',
            note: typeof c.note === 'string' ? c.note : '',
          }))
      : undefined,
    overallAdvice:
      typeof obj.overallAdvice === 'string'
        ? obj.overallAdvice
        : '論理マーカーと設問根拠を結びつける習慣を本番でも再現しましょう。',
  };
}

export function safeParseJson<T = Record<string, unknown>>(text: string): T {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    // Strip optional markdown fences if present
    const stripped = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    return JSON.parse(stripped) as T;
  }
}

export function normalizeAnalyzedSession(
  raw: Record<string, unknown>,
  options: {
    subjectHint: Subject | 'auto';
    pageImages?: PageImageData[];
    usedModel: string;
  },
): ExamSession {
  const subject: Subject = VALID_SUBJECTS.has(raw.subject as Subject)
    ? (raw.subject as Subject)
    : options.subjectHint !== 'auto'
      ? options.subjectHint
      : 'modern_jp';

  const defaultDir = SUBJECT_META[subject].defaultDirection;
  const writingDirection =
    raw.writingDirection === 'vertical' || raw.writingDirection === 'horizontal'
      ? raw.writingDirection
      : defaultDir;

  const maxPageIndex = Math.max(0, (options.pageImages?.length ?? 1) - 1);

  const normalizedBlocks = normalizeBlocks(raw.blocks);
  const normalizedQuestions = normalizeQuestions(raw.questions);
  const normalizedSteps = ensureAllChoicesMarked(
    normalizedQuestions,
    normalizeSteps(raw.steps, maxPageIndex),
  );

  return {
    id: `session_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    source: 'upload',
    subject,
    title:
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim()
        : `${SUBJECT_META[subject].name} 読解実況セッション`,
    subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : undefined,
    writingDirection,
    pageImages: options.pageImages,
    blocks: normalizedBlocks,
    questions: normalizedQuestions,
    steps: normalizedSteps,
    readingMap: normalizeReadingMap(raw.readingMap),
    usedModel: options.usedModel,
  };
}

export function normalizeGeneratedDraft(
  raw: Record<string, unknown>,
  options: {
    subject: Subject;
    difficulty: DifficultyLevel;
    usedModel: string;
  },
): GeneratedExamDraft {
  const defaultDir = SUBJECT_META[options.subject].defaultDirection;
  const writingDirection =
    raw.writingDirection === 'vertical' || raw.writingDirection === 'horizontal'
      ? raw.writingDirection
      : defaultDir;

  return {
    id: `exam_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    subject: options.subject,
    difficulty: options.difficulty,
    title:
      typeof raw.title === 'string' && raw.title.trim()
        ? raw.title.trim()
        : `${SUBJECT_META[options.subject].name} AI演習問題`,
    subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : undefined,
    writingDirection,
    targetMinutes:
      typeof raw.targetMinutes === 'number' && Number.isFinite(raw.targetMinutes)
        ? clamp(Math.round(raw.targetMinutes), 5, 60)
        : 15,
    blocks: normalizeBlocks(raw.blocks),
    questions: normalizeQuestions(raw.questions),
    usedModel: options.usedModel,
  };
}

export function normalizeGrades(
  rawGrades: unknown,
  questions: ExamQuestion[],
): QuestionGrade[] {
  const map = new Map<string, Record<string, unknown>>();
  if (Array.isArray(rawGrades)) {
    for (const item of rawGrades) {
      if (item && typeof item === 'object' && typeof (item as Record<string, unknown>).questionId === 'string') {
        map.set((item as Record<string, unknown>).questionId as string, item as Record<string, unknown>);
      }
    }
  }

  return questions.map((q) => {
    const raw = map.get(q.id);
    if (!raw) {
      return {
        questionId: q.id,
        earnedPoints: 0,
        maxPoints: q.points,
        status: 'unanswered',
        feedback: '未採点または未回答です。',
      };
    }
    const maxPoints = q.points;
    const earned = clamp(Math.round(Number(raw.earnedPoints) || 0), 0, maxPoints);
    const status =
      raw.status === 'correct' ||
      raw.status === 'partial' ||
      raw.status === 'incorrect' ||
      raw.status === 'unanswered'
        ? raw.status
        : earned === maxPoints
          ? 'correct'
          : earned > 0
            ? 'partial'
            : 'incorrect';

    return {
      questionId: q.id,
      earnedPoints: earned,
      maxPoints,
      status,
      feedback: typeof raw.feedback === 'string' ? raw.feedback : '',
      matchedRubricPoints: Array.isArray(raw.matchedRubricPoints)
        ? raw.matchedRubricPoints.filter((s): s is string => typeof s === 'string')
        : undefined,
      missedRubricPoints: Array.isArray(raw.missedRubricPoints)
        ? raw.missedRubricPoints.filter((s): s is string => typeof s === 'string')
        : undefined,
    };
  });
}
