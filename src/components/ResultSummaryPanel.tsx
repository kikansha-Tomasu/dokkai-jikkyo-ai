import { CATEGORY_LABELS } from '@shared/techniques.ts';
import type {
  AnnotationCategory,
  CommentaryStep,
  ExamQuestion,
  ReadingMap,
  UserAttempt,
  UserStudyNote,
} from '@shared/types.ts';
import {
  Award,
  CheckCircle2,
  Compass,
  Filter,
  Play,
  Plus,
  StickyNote,
  Target,
  Trash2,
  XCircle,
} from 'lucide-react';
import React, { useState } from 'react';

interface ResultSummaryPanelProps {
  readingMap: ReadingMap;
  questions: ExamQuestion[];
  steps: CommentaryStep[];
  userAttempt?: UserAttempt;
  studyNotes?: UserStudyNote[];
  visibleCategories: Set<AnnotationCategory>;
  highlightedAnnotationIds: Set<string>;
  onToggleCategory: (category: AnnotationCategory) => void;
  onHighlightEvidence: (annotationIds: string[]) => void;
  onJumpToQuestionStep: (questionId: string) => void;
  onAddStudyNote?: (text: string) => void;
  onDeleteStudyNote?: (noteId: string) => void;
}

const ALL_CATEGORIES: AnnotationCategory[] = [
  'logic',
  'contrast',
  'reference',
  'grammar',
  'evidence',
];

export const ResultSummaryPanel: React.FC<ResultSummaryPanelProps> = ({
  readingMap,
  questions,
  steps,
  userAttempt,
  studyNotes = [],
  visibleCategories,
  highlightedAnnotationIds,
  onToggleCategory,
  onHighlightEvidence,
  onJumpToQuestionStep,
  onAddStudyNote,
  onDeleteStudyNote,
}) => {
  const [noteInput, setNoteInput] = useState('');

  const handleSaveNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteInput.trim() || !onAddStudyNote) return;
    onAddStudyNote(noteInput.trim());
    setNoteInput('');
  };

  // Compute user black-pencil mark overlap with AI annotated quotes
  const userMarkMatchStats = React.useMemo(() => {
    const marks = userAttempt?.scratchMarks ?? [];
    if (marks.length === 0) return null;
    const aiQuotes: Array<{ blockId?: string; quote: string }> = [];
    for (const st of steps) {
      for (const ann of st.annotations) {
        if (ann.target.quote) {
          aiQuotes.push({ blockId: ann.target.blockId, quote: ann.target.quote });
        }
        if (ann.toTarget?.quote) {
          aiQuotes.push({ blockId: ann.toTarget.blockId, quote: ann.toTarget.quote });
        }
      }
    }
    let matched = 0;
    for (const m of marks) {
      const hit = aiQuotes.some(
        (aq) =>
          (!aq.blockId || aq.blockId === m.blockId) &&
          (aq.quote.includes(m.quote) || m.quote.includes(aq.quote)),
      );
      if (hit) matched++;
    }
    return { matched, total: marks.length };
  }, [userAttempt?.scratchMarks, steps]);

  return (
    <aside aria-label="結果サマリーと解答一覧" className="flex flex-col gap-4">
      {/* Score Card (when coming from Interactive Solve Mode) */}
      {userAttempt && (
        <div className="rounded-2xl border border-[#BFDBFE] bg-gradient-to-br from-[#EFF6FF] to-white p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-[#1D4ED8]" />
              <h3 className="text-sm font-bold text-[#1E3A8A]">あなたの演習採点結果</h3>
            </div>
            <div className="text-right">
              <span className="text-2xl font-extrabold text-[#1D4ED8]">
                {userAttempt.totalScore}
              </span>
              <span className="text-xs font-semibold text-[#5B677A]">
                {' '}
                / {userAttempt.maxScore}点
              </span>
            </div>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-[#1F2937]">
            {userAttempt.overallDiagnosis}
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5B677A]">
            <span>
              解答時間: {Math.floor(userAttempt.elapsedSeconds / 60)}分
              {userAttempt.elapsedSeconds % 60}秒
            </span>
            {userMarkMatchStats && (
              <span className="rounded-md bg-[#1C1E21] px-2 py-0.5 font-bold text-white">
                黒鉛筆マーク的中: {userMarkMatchStats.matched} / {userMarkMatchStats.total} 箇所
              </span>
            )}
          </div>
        </div>
      )}

      {/* Layer Filter Controls */}
      <div className="rounded-2xl border border-[#DFD8CA] bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-bold text-[#334155]">
            <Filter className="h-3.5 w-3.5 text-[#1C1E21]" />
            表示フィルタ
          </h3>
          <span role="status" className="sr-only">
            {highlightedAnnotationIds.size > 0
              ? `${highlightedAnnotationIds.size}件の根拠マークを強調中`
              : ''}
          </span>
          {highlightedAnnotationIds.size > 0 && (
            <button
              type="button"
              onClick={() => onHighlightEvidence([])}
              className="text-[11px] font-semibold text-[#1D4ED8] hover:underline"
            >
              強調解除
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {ALL_CATEGORIES.map((cat) => {
            const active = visibleCategories.has(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onToggleCategory(cat)}
                aria-pressed={active}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  active
                    ? 'border-[#1C1E21] bg-[#1C1E21] text-white'
                    : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#5B677A] hover:bg-[#F1ECE2]'
                }`}
              >
                {CATEGORY_LABELS[cat]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Overall Reading Map */}
      <div className="rounded-2xl border border-[#DFD8CA] bg-white p-5 shadow-sm">
        <h3 className="flex items-center gap-1.5 text-sm font-bold text-[#1C1E21]">
          <Compass className="h-4 w-4 text-[#1C1E21]" />
          要旨・構造
        </h3>

        <div className="mt-3 rounded-xl bg-[#FAF8F3] p-3.5">
          <p className="text-sm font-bold text-[#1C1E21]">{readingMap.mainTheme}</p>
          <p className="mt-1.5 text-xs leading-relaxed text-[#334155]">{readingMap.thesisSummary}</p>
        </div>

        {/* Paragraph Flow */}
        {readingMap.structureNodes.length > 0 && (
          <div className="mt-3.5 space-y-2">
            {readingMap.structureNodes.map((node, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-[#EFEAE0] px-3 py-2 text-xs"
              >
                <span className="shrink-0 rounded bg-[#1C1E21] px-2 py-0.5 text-[10px] font-bold text-white">
                  {node.label}
                </span>
                <div>
                  <span className="font-bold text-[#1C1E21]">{node.role}</span>
                  <p className="mt-0.5 leading-relaxed text-[#334155]">{node.summary}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Key Contrast / Paraphrase Pairs */}
        {readingMap.keyPairs && readingMap.keyPairs.length > 0 && (
          <div className="mt-3.5 space-y-2">
            {readingMap.keyPairs.map((pair, idx) => (
              <div
                key={idx}
                className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] p-2.5 text-[11px]"
              >
                <span className="font-medium text-[#1C1E21]">{pair.left}</span>
                <span className="rounded-full bg-[#1C1E21] px-2 py-0.5 text-[10px] font-bold text-white">
                  {pair.relation}
                </span>
                <span className="font-medium text-[#1C1E21]">{pair.right}</span>
              </div>
            ))}
          </div>
        )}

        {/* Characters / Roles (古文・漢文・小説) */}
        {readingMap.charactersOrRoles && readingMap.charactersOrRoles.length > 0 && (
          <div className="mt-3.5 space-y-2">
            {readingMap.charactersOrRoles.map((c, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-xs"
              >
                <span className="font-bold text-[#1C1E21]">{c.name}</span>
                <span className="ml-2 text-[11px] text-[#525866]">({c.role})</span>
                <p className="mt-0.5 text-[#334155]">{c.note}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* All Questions Answers & Evidence Breakdown */}
      <div className="rounded-2xl border border-[#DFD8CA] bg-white p-5 shadow-sm">
        <h3 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-[#1C1E21]">
          <Target className="h-4 w-4 text-[#1C1E21]" />
          設問解説
        </h3>

        <div className="space-y-4">
          {questions.map((q) => {
            const grade = userAttempt?.grades.find((g) => g.questionId === q.id);
            const hasRelatedStep = steps.some((s) => s.relatedQuestionId === q.id);
            const linkedIds = q.evidenceAnnotationIds ?? [];

            return (
              <div
                key={q.id}
                className="rounded-xl border border-[#EAE3D5] bg-[#FDFBF7] p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 rounded bg-[#1C1E21] px-2 py-0.5 font-bold text-white">
                      {q.numberLabel}
                    </span>
                    <span className="font-bold text-[#B91C1C]">
                      正解: {q.modelAnswer}
                    </span>
                  </div>

                  {grade && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                        grade.status === 'correct'
                          ? 'bg-[#DCFCE7] text-[#166534]'
                          : grade.status === 'partial'
                            ? 'bg-[#FEF3C7] text-[#92400E]'
                            : 'bg-[#FEE2E2] text-[#991B1B]'
                      }`}
                    >
                      {grade.status === 'correct' ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {grade.earnedPoints}/{grade.maxPoints}点
                    </span>
                  )}
                </div>

                <p className="mt-2 leading-relaxed text-[#334155]">{q.explanationSummary}</p>

                {/* User Personalized Feedback */}
                {grade && (
                  <div className="mt-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/70 px-2.5 py-2 text-[11px] text-[#1E3A8A]">
                    <span className="font-bold">講評：</span>
                    {grade.feedback}
                  </div>
                )}

                {/* Choice-by-choice Breakdown */}
                {q.choiceBreakdowns && q.choiceBreakdowns.length > 0 && (
                  <ul className="mt-2.5 space-y-1.5 border-t border-[#EFEAE0] pt-2">
                    {q.choiceBreakdowns.map((b) => {
                      const ch = q.choices?.find((c) => c.id === b.choiceId);
                      return (
                        <li key={b.choiceId} className="flex items-start gap-1.5 text-[11px]">
                          <span
                            className={`mt-0.5 shrink-0 font-bold ${
                              b.verdict === 'correct' ? 'text-[#047857]' : 'text-[#5B677A]'
                            }`}
                          >
                            {b.verdict === 'correct' ? '◎' : '×'} {ch?.label ?? b.choiceId}
                          </span>
                          <span className="text-[#475569]">{b.reason}</span>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {/* Descriptive Rubric Checklist */}
                {q.scoringRubric && q.scoringRubric.length > 0 && (
                  <div className="mt-2.5 border-t border-[#EFEAE0] pt-2">
                    <p className="mb-1 text-[11px] font-bold text-[#525866]">採点基準ポイント</p>
                    <ul className="space-y-1">
                      {q.scoringRubric.map((r, rIdx) => {
                        const isMatched = grade?.matchedRubricPoints?.includes(r.point);
                        return (
                          <li key={rIdx} className="flex items-center justify-between gap-2 text-[11px]">
                            <span className={isMatched ? 'font-semibold text-[#047857]' : 'text-[#334155]'}>
                              {isMatched ? '✓ ' : '・'}
                              {r.point}
                            </span>
                            <span className="shrink-0 text-[#5B677A]">{r.weight}点</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {/* Action buttons to inspect evidence or jump to Process Mode */}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {linkedIds.length > 0 && (() => {
                    const isHighlighted = linkedIds.every((id) => highlightedAnnotationIds.has(id));
                    return (
                      <button
                        type="button"
                        onClick={() => onHighlightEvidence(isHighlighted ? [] : linkedIds)}
                        aria-pressed={isHighlighted}
                        aria-label={`${q.numberLabel} の本文の根拠マークを強調`}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          isHighlighted
                            ? 'border-[#991B1B] bg-[#991B1B] text-white'
                            : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] hover:bg-[#FEE2E2]'
                        }`}
                      >
                        {isHighlighted ? '根拠マーク強調中' : '本文の根拠マークを強調'}
                      </button>
                    );
                  })()}
                  {hasRelatedStep && (
                    <button
                      type="button"
                      onClick={() => onJumpToQuestionStep(q.id)}
                      aria-label={`${q.numberLabel} この設問の実況過程を見る`}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1C1E21] hover:bg-[#F6F3EC]"
                    >
                      <Play className="h-3 w-3" />
                      この設問の実況過程を見る
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Personal Study Notes (Included in Print / PDF Handout) */}
      {onAddStudyNote && (
        <div className="rounded-2xl border border-[#DFD8CA] bg-white p-5 shadow-sm">
          <h3 className="mb-2.5 flex items-center gap-1.5 text-sm font-bold text-[#1C1E21]">
            <StickyNote className="h-4 w-4 text-[#1C1E21]" />
            メモ
          </h3>

          <form onSubmit={handleSaveNote} className="no-print flex gap-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              aria-label="復習メモ"
              placeholder="復習メモを入力..."
              className="min-w-0 flex-1 rounded-xl border border-[#D8D0C1] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1C1E21] placeholder:text-[#475569] focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
            />
            <button
              type="submit"
              disabled={!noteInput.trim()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#1C1E21] px-3 py-2 text-xs font-bold text-white hover:bg-[#334155] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              追加
            </button>
          </form>

          {studyNotes.length > 0 && (
            <ul className="mt-3 space-y-2">
              {studyNotes.map((n) => (
                <li
                  key={n.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F3] px-3 py-2 text-xs text-[#1C1E21]"
                >
                  <span className="leading-relaxed">{n.text}</span>
                  {onDeleteStudyNote && (
                    <button
                      type="button"
                      onClick={() => onDeleteStudyNote(n.id)}
                      className="no-print shrink-0 rounded p-0.5 text-[#5B677A] hover:bg-[#FEE2E2] hover:text-[#B91C1C]"
                      aria-label={`復習メモ「${n.text}」を削除`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </aside>
  );
};
