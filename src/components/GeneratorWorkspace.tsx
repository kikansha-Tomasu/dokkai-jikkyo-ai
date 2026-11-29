import { ExamSolver } from '@/components/ExamSolver.tsx';
import {
  formatApiError,
  generateExamRequest,
  gradeAndCommentaryRequest,
  shouldUseServerAi,
  type ServerHealth,
} from '@/lib/api.ts';
import { isDemoOnlyStaticHost } from '@/lib/environment.ts';
import { DIFFICULTY_META, SUBJECT_META } from '@shared/techniques.ts';
import type {
  AppSettings,
  DifficultyLevel,
  ExamSession,
  GeneratedExamDraft,
  QuestionFormatPreference,
  Subject,
  UserScratchMark,
  WeaknessDrillPreset,
} from '@shared/types.ts';
import {
  AlertCircle,
  Loader2,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';

interface GeneratorWorkspaceProps {
  settings: AppSettings;
  health: ServerHealth;
  drillPreset?: WeaknessDrillPreset | null;
  onClearDrillPreset?: () => void;
  onSessionCompleted: (session: ExamSession) => void;
  onOpenSettings: () => void;
}

const FOUR_SUBJECTS: Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];
const DIFFICULTIES: DifficultyLevel[] = [
  'kyotsu',
  'march_kankandoritsu',
  'sokei_kyutei',
  'todai_kyodai',
];
const FORMATS: Array<{ id: QuestionFormatPreference; label: string }> = [
  { id: 'mixed', label: 'マーク＋記述（推奨）' },
  { id: 'choice', label: 'マーク式（選択のみ）' },
  { id: 'descriptive', label: '記述式中心' },
];

export const GeneratorWorkspace: React.FC<GeneratorWorkspaceProps> = ({
  settings,
  health,
  drillPreset,
  onClearDrillPreset,
  onSessionCompleted,
  onOpenSettings,
}) => {
  const [subject, setSubject] = useState<Subject>(drillPreset?.subject ?? 'modern_jp');
  const [difficulty, setDifficulty] = useState<DifficultyLevel | null>(
    drillPreset?.difficulty ?? null,
  );
  const [format, setFormat] = useState<QuestionFormatPreference>(
    drillPreset?.format ?? 'mixed',
  );
  const [topic, setTopic] = useState(drillPreset?.topic ?? '');
  const [activeDraft, setActiveDraft] = useState<GeneratedExamDraft | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGrading, setIsGrading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isValidationError, setIsValidationError] = useState(false);
  const unmountedRef = React.useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (!drillPreset) return;
    setSubject(drillPreset.subject);
    setDifficulty(drillPreset.difficulty ?? null);
    setFormat(drillPreset.format);
    setTopic(drillPreset.topic);
  }, [drillPreset]);

  const isServerAi = shouldUseServerAi(settings, health);
  const subjectMeta = SUBJECT_META[subject];

  const handleGenerate = async () => {
    if (!difficulty) {
      setIsValidationError(true);
      setErrorMsg('難易度を選択してください。');
      return;
    }
    setErrorMsg(null);
    setIsValidationError(false);
    setIsGenerating(true);
    try {
      const { draft, usedDemoFallback } = await generateExamRequest({
        settings,
        health,
        subject,
        difficulty,
        format,
        topic: topic.trim() || undefined,
      });
      if (unmountedRef.current) return;
      if (usedDemoFallback && !settings.preferDemoMode && !isDemoOnlyStaticHost) {
        const missingGeminiKey =
          settings.aiProvider === 'gemini' && !settings.apiKey.trim() && !health.hasServerApiKey;
        setErrorMsg(
          missingGeminiKey
            ? 'Gemini APIキーが未設定です。AI設定からAPIキーを入力するか、ローカルAIに切り替えてください。'
            : 'サーバーに接続できないため作問できませんでした。バックエンドの起動を確認するか、AI設定でデモモードを明示してください。',
        );
        return;
      }
      setActiveDraft(draft);
    } catch (err) {
      if (unmountedRef.current) return;
      setErrorMsg(formatApiError(err));
    } finally {
      if (!unmountedRef.current) {
        setIsGenerating(false);
      }
    }
  };

  const handleSubmitAnswers = async (payload: {
    answers: Record<string, string>;
    eliminatedChoices: Record<string, string[]>;
    scratchMarks: UserScratchMark[];
    elapsedSeconds: number;
  }) => {
    if (!activeDraft) return;
    setErrorMsg(null);
    setIsValidationError(false);
    setIsGrading(true);

    try {
      const result = await gradeAndCommentaryRequest({
        settings,
        health,
        draft: activeDraft,
        userAnswers: payload.answers,
      });
      if (unmountedRef.current) return;

      const totalScore = result.grades.reduce((s, g) => s + g.earnedPoints, 0);
      const maxScore = result.grades.reduce((s, g) => s + g.maxPoints, 0);

      const session: ExamSession = {
        id: `gen_session_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        source: isServerAi ? 'generated' : 'demo',
        subject: activeDraft.subject,
        difficulty: activeDraft.difficulty,
        title: activeDraft.title,
        subtitle: activeDraft.subtitle,
        writingDirection: activeDraft.writingDirection,
        targetMinutes: activeDraft.targetMinutes,
        blocks: activeDraft.blocks,
        questions: activeDraft.questions,
        steps: result.steps,
        readingMap: result.readingMap,
        usedModel: result.usedModel,
        userAttempt: {
          submittedAt: new Date().toISOString(),
          elapsedSeconds: payload.elapsedSeconds,
          answers: payload.answers,
          eliminatedChoices: payload.eliminatedChoices,
          scratchMarks: payload.scratchMarks,
          grades: result.grades,
          totalScore,
          maxScore,
          overallDiagnosis: result.overallDiagnosis,
        },
      };

      setActiveDraft(null);
      onSessionCompleted(session);
    } catch (err) {
      if (unmountedRef.current) return;
      setErrorMsg(formatApiError(err));
    } finally {
      if (!unmountedRef.current) {
        setIsGrading(false);
      }
    }
  };

  // Errors are announced once by the role="alert" banner; keep progress here only.
  const statusText = isGenerating
    ? isDemoOnlyStaticHost
      ? 'デモ問題を作成中です（実際のAI生成ではありません）。'
      : 'AIが問題を作成中です。'
    : isGrading
      ? isDemoOnlyStaticHost
        ? 'デモ回答を採点中です（実際のAI採点ではありません）。'
        : 'AIが採点と実況解説を生成中です。'
      : '';
  const errorBanner = errorMsg && (
    <div className="mx-auto mt-4 max-w-[1440px] px-4 sm:px-6">
      <div
        role="alert"
        className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#991B1B]"
      >
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
          <span>{errorMsg}</span>
          {!isValidationError && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="shrink-0 rounded-lg border border-current px-2 py-1 font-bold underline underline-offset-2"
            >
              AI設定を開く
            </button>
          )}
        </div>
      </div>
    </div>
  );

  if (activeDraft) {
    return (
      <>
        <p role="status" aria-live="polite" className="sr-only">
          {statusText}
        </p>
        {errorBanner}
        <ExamSolver
          draft={activeDraft}
          isSubmitting={isGrading}
          onBack={() => setActiveDraft(null)}
          onSubmit={handleSubmitAnswers}
        />
      </>
    );
  }

  return (
    <div className="mx-auto max-w-[1120px] px-4 pb-16 pt-6 sm:px-6">
      <h1 className="sr-only">AIオリジナル作問・演習</h1>
      <p role="status" aria-live="polite" className="sr-only">
        {statusText}
      </p>
      {/* Weakness Drill Preset Banner */}
      {drillPreset && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]">
          <div className="flex items-center gap-2 font-bold">
            <Target className="h-4 w-4 shrink-0" />
            <span>{drillPreset.reason}</span>
          </div>
          {onClearDrillPreset && (
            <button
              type="button"
              onClick={onClearDrillPreset}
              className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 text-[11px] font-semibold text-[#991B1B] hover:bg-[#FEE2E2]"
            >
              <X className="h-3 w-3" /> 解除
            </button>
          )}
        </div>
      )}

      {/* Configurator Card */}
      <section
        className="rounded-3xl border border-[#DFD8CA] bg-white p-6 shadow-sm sm:p-7"
        aria-busy={isGenerating}
      >
        {/* 1. Subject Cards */}
        <div>
          <h2 className="mb-2.5 text-xs font-bold text-[#525866]">
            科目
          </h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {FOUR_SUBJECTS.map((id) => {
              const meta = SUBJECT_META[id];
              const selected = subject === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setSubject(id);
                    setTopic('');
                  }}
                  aria-pressed={selected}
                  className={`rounded-xl border px-4 py-3 text-left transition ${
                    selected
                      ? 'border-[#1C1E21] bg-[#FAF8F3] ring-2 ring-[#1C1E21]/10'
                      : 'border-[#E5DFD3] bg-white hover:bg-[#FAF8F4]'
                  }`}
                >
                  <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${meta.badgeClass}`}>
                    {meta.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Difficulty Level */}
        <div className="mt-5">
          <h2 className="mb-2.5 text-xs font-bold text-[#525866]">
            難易度
          </h2>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {DIFFICULTIES.map((lvl) => {
              const meta = DIFFICULTY_META[lvl];
              const selected = difficulty === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    setDifficulty(lvl);
                    setErrorMsg(null);
                  }}
                  aria-pressed={selected}
                  className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-bold transition ${
                    selected
                      ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                      : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1C1E21] hover:bg-[#F1ECE2]'
                  }`}
                >
                  {meta.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Format & Theme */}
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div>
            <h2 className="mb-2 text-xs font-bold text-[#525866]">
              出題形式
            </h2>
            <div className="flex flex-wrap gap-2">
              {FORMATS.map((f) => (
                <label
                  key={f.id}
                  className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-bold transition ${
                    format === f.id
                      ? 'border-[#1C1E21] bg-[#FAF8F3] text-[#1C1E21]'
                      : 'border-[#E5DFD3] bg-white text-[#525866] hover:bg-[#FAF8F4]'
                  }`}
                >
                  <input
                    type="radio"
                    name="exam-format"
                    checked={format === f.id}
                    onChange={() => setFormat(f.id)}
                    className="accent-[#1C1E21]"
                  />
                  <span>{f.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <h2 className="mb-2 text-xs font-bold text-[#525866]">
              テーマ（任意）
            </h2>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {subjectMeta.presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTopic(preset)}
                  aria-pressed={topic === preset}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                    topic === preset
                      ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                      : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#475569] hover:bg-[#F1ECE2]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              aria-label="テーマ自由入力（任意）"
              placeholder="テーマ自由入力（空欄でおまかせ）"
              className="w-full rounded-xl border border-[#D8D0C1] bg-[#FAF8F4] px-3.5 py-2 text-xs text-[#1C1E21] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {/* Generate CTA */}
        <div className="mt-6 flex justify-end border-t border-[#EFEAE0] pt-4">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1C1E21] px-6 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#334155] disabled:opacity-50"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {isDemoOnlyStaticHost ? 'デモ問題を作成中...' : '問題を作成中...'}
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                問題を作成
              </>
            )}
          </button>
        </div>

        {errorBanner}
      </section>
    </div>
  );
};
