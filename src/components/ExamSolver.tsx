import { buildTextSegments, type SpanAnchorRequest } from '@/lib/spanLayout.ts';
import { splitVerticalTypographyRuns } from '@/lib/verticalTypography.ts';
import { DIFFICULTY_META, SUBJECT_META } from '@shared/techniques.ts';
import type {
  GeneratedExamDraft,
  UserScratchMark,
  UserScratchMarkStyle,
  WritingDirection,
} from '@shared/types.ts';
import {
  AlignJustify,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Columns3,
  Loader2,
  Pencil,
  Send,
  Trash2,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

const BLACK_PENCIL_PALETTE: Array<{
  style: UserScratchMarkStyle;
  symbol: string;
  label: string;
}> = [
  { style: 'box', symbol: '□', label: '囲み' },
  { style: 'double_underline', symbol: '═', label: '二重線' },
  { style: 'wavy_underline', symbol: '〜', label: '波線' },
  { style: 'underline', symbol: '─', label: '実線' },
  { style: 'circle', symbol: '○', label: '丸' },
];

interface ExamSolverProps {
  draft: GeneratedExamDraft;
  isSubmitting: boolean;
  onBack: () => void;
  onSubmit: (payload: {
    answers: Record<string, string>;
    eliminatedChoices: Record<string, string[]>;
    scratchMarks: UserScratchMark[];
    elapsedSeconds: number;
  }) => void;
}

export const ExamSolver: React.FC<ExamSolverProps> = ({
  draft,
  isSubmitting,
  onBack,
  onSubmit,
}) => {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [eliminated, setEliminated] = useState<Record<string, string[]>>({});
  const [scratchMarks, setScratchMarks] = useState<UserScratchMark[]>([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [writingDirection, setWritingDirection] = useState<WritingDirection>(
    draft.writingDirection,
  );
  const [markFeedback, setMarkFeedback] = useState<string | null>(null);
  const verticalScrollRef = useRef<HTMLDivElement | null>(null);

  const subjectMeta = SUBJECT_META[draft.subject];
  const diffMeta = DIFFICULTY_META[draft.difficulty];

  // Always start vertical passages flush at paragraph 一 (rightmost edge in vertical-rl)
  useEffect(() => {
    setWritingDirection(draft.writingDirection);
  }, [draft.id, draft.writingDirection]);

  useEffect(() => {
    if (writingDirection !== 'vertical') return;
    const el = verticalScrollRef.current;
    if (!el) return;
    const raf = window.requestAnimationFrame(() => {
      el.scrollLeft = 0;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [draft.id, writingDirection]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const answeredCount = useMemo(
    () => draft.questions.filter((q) => Boolean(answers[q.id]?.trim())).length,
    [draft.questions, answers],
  );

  const toggleEliminate = (questionId: string, choiceId: string) => {
    const isAdding = !(eliminated[questionId] ?? []).includes(choiceId);
    setEliminated((prev) => {
      const cur = prev[questionId] ?? [];
      const next = cur.includes(choiceId)
        ? cur.filter((id) => id !== choiceId)
        : [...cur, choiceId];
      return { ...prev, [questionId]: next };
    });
    if (isAdding) {
      setAnswers((prevAns) =>
        prevAns[questionId] === choiceId ? { ...prevAns, [questionId]: '' } : prevAns,
      );
    }
  };

  const handleSelectChoice = (questionId: string, choiceId: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: choiceId }));
    setEliminated((prev) => {
      const cur = prev[questionId];
      if (!cur || !cur.includes(choiceId)) return prev;
      return { ...prev, [questionId]: cur.filter((id) => id !== choiceId) };
    });
  };

  const handleBackClick = () => {
    if (answeredCount > 0 || scratchMarks.length > 0) {
      if (
        typeof window !== 'undefined' &&
        !window.confirm('入力中の解答や本文マークが破棄されます。作問設定に戻りますか？')
      ) {
        return;
      }
    }
    onBack();
  };

  const handleMarkSelection = (style: UserScratchMarkStyle) => {
    const sel = window.getSelection();
    const quote = sel?.toString().trim();
    if (!quote || quote.length < 1) {
      setMarkFeedback('本文中の語句をドラッグ選択してから黒鉛筆記号ボタンを押すとマークを引けます。');
      return;
    }

    // Find which block contains the selected text
    const anchorNode = sel?.anchorNode;
    const parentBlock =
      anchorNode instanceof HTMLElement
        ? anchorNode.closest<HTMLElement>('[data-block-id]')
        : anchorNode?.parentElement?.closest<HTMLElement>('[data-block-id]');
    const blockId =
      parentBlock?.dataset.blockId ||
      draft.blocks.find((b) => b.text.includes(quote))?.id;

    if (!blockId) {
      setMarkFeedback('本文の中から語句を選択してください。');
      return;
    }

    const chosenMeta =
      BLACK_PENCIL_PALETTE.find((p) => p.style === style) ?? BLACK_PENCIL_PALETTE[0];

    setScratchMarks((prev) => [
      ...prev,
      {
        id: `um_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        blockId,
        quote,
        style,
      },
    ]);
    sel?.removeAllRanges();
    setMarkFeedback(
      `「${quote.slice(0, 14)}${quote.length > 14 ? '…' : ''}」に【${chosenMeta.symbol} ${chosenMeta.label}】を引きました（解説時にAIと比較可）`,
    );
  };

  const isVertical = writingDirection === 'vertical';
  const passageFontClass =
    draft.subject === 'english' ? 'font-en-serif text-[17px]' : 'font-jp-serif text-[18px]';

  const minutes = Math.floor(elapsedSeconds / 60);
  const seconds = elapsedSeconds % 60;

  return (
    <div className="mx-auto max-w-[1440px] px-4 pb-16 pt-4 sm:px-6">
      {/* Top Exam Bar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DFD8CA] bg-white px-4 py-3 shadow-xs">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={handleBackClick}
            disabled={isSubmitting}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#EFEAE0]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            作問設定に戻る
          </button>
          <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold ${subjectMeta.badgeClass}`}>
            {subjectMeta.name}
          </span>
          <span className="hidden rounded-full bg-[#F1ECE2] px-2.5 py-0.5 text-[11px] font-semibold text-[#525866] sm:inline-block">
            {diffMeta.shortLabel}
          </span>
          <h1 className="truncate text-sm font-bold text-[#1C1E21] sm:text-base">{draft.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs font-mono font-bold text-[#1C1E21]">
            <Clock className="h-3.5 w-3.5 text-[#B45309]" />
            {String(minutes).padStart(2, '0')}:{String(seconds).padStart(2, '0')}
            <span className="font-sans text-[11px] font-normal text-[#5B677A]">
              / 目安 {draft.targetMinutes}分
            </span>
          </div>

          {draft.subject !== 'english' && (
            <button
              type="button"
              onClick={() =>
                setWritingDirection((d) => (d === 'vertical' ? 'horizontal' : 'vertical'))
              }
              className="inline-flex items-center gap-1 rounded-xl border border-[#DFD8CA] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#FAF8F4]"
            >
              {isVertical ? (
                <>
                  <Columns3 className="h-3.5 w-3.5" /> 縦書き
                </>
              ) : (
                <>
                  <AlignJustify className="h-3.5 w-3.5" /> 横書き
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Split Solve Layout: Passage + User Scratchpad on Left, Answer Sheet on Right */}
      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1.35fr)_460px]">
        {/* Left: Exam Passage */}
        <div className="min-w-0 space-y-3">
          {/* Exam Black-Pencil Scratchpad Symbol Palette */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#DFD8CA] bg-white px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-md bg-[#1C1E21] px-2 py-0.5 text-[10px] font-bold text-white">
                <Pencil className="h-3 w-3" />
                マーク
              </span>
              {BLACK_PENCIL_PALETTE.map((item) => (
                <button
                  key={item.style}
                  type="button"
                  onClick={() => handleMarkSelection(item.style)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#D8D0C1] bg-[#FAF8F4] px-2 py-0.5 text-[11px] font-bold text-[#1C1E21] transition hover:border-[#1C1E21] hover:bg-[#EFEAE0]"
                >
                  <span className="font-mono text-xs font-extrabold">{item.symbol}</span>
                  <span>{item.label}</span>
                </button>
              ))}
              {scratchMarks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setScratchMarks([])}
                  className="ml-1 inline-flex items-center gap-1 text-[11px] text-[#5B677A] hover:text-[#B91C1C]"
                >
                  <Trash2 className="h-3 w-3" />
                  クリア({scratchMarks.length})
                </button>
              )}
            </div>
            {markFeedback && (
              <span role="status" aria-live="polite" className="text-[11px] text-[#5B677A]">
                {markFeedback}
              </span>
            )}
          </div>

          <div className="exam-paper min-w-0 overflow-hidden rounded-2xl border border-[#DFD8CA] px-6 py-7 sm:px-9 sm:py-9">
            <div className="mb-5 border-b border-[#E2DACB] pb-3.5">
              <h2 className="font-jp-serif text-lg font-bold text-[#1C1E21]">{draft.title}</h2>
            </div>

            {isVertical ? (
              <div
                ref={verticalScrollRef}
                tabIndex={0}
                role="region"
                aria-label="問題文プレビュー（縦書きスクロール）"
                className="vertical-exam-flow min-h-[440px] max-h-[620px] w-full max-w-full rounded-xl border border-[#EDE7DC] bg-[#FDFBF7]/80 px-5 py-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D4ED8]"
              >
                {draft.blocks.map((block) => (
                  <div key={block.id} data-block-id={block.id} className="ml-8 first:ml-0">
                    {block.label && (
                      <span
                        style={{ writingMode: 'horizontal-tb' }}
                        className="mb-2 inline-block rounded bg-[#F1ECE2] px-1.5 py-0.5 text-xs font-semibold leading-none text-[#525866]"
                      >
                        {block.label}
                      </span>
                    )}
                    <p className={`${passageFontClass} indent-4 text-[#1C1E21]`}>
                      {draft.subject === 'kanbun' && block.kanbunTokens && block.kanbunTokens.length > 0
                        ? (() => {
                            const blockMarks = scratchMarks.filter((m) => m.blockId === block.id);
                            let cursor = 0;
                            return block.kanbunTokens.map((tok, i, arr) => {
                              const pos = block.text.indexOf(tok.kanji, cursor);
                              const start = pos >= 0 ? pos : cursor;
                              const end = start + tok.kanji.length;
                              if (pos >= 0) cursor = end;
                              const matchedMark = blockMarks.find((m) => {
                                if (!m.quote) return false;
                                let searchFrom = 0;
                                while (searchFrom < block.text.length) {
                                  const mIdx = block.text.indexOf(m.quote, searchFrom);
                                  if (mIdx < 0) return false;
                                  if (mIdx < end && mIdx + m.quote.length > start) return true;
                                  searchFrom = mIdx + 1;
                                }
                                return false;
                              });
                              const showLabelBadge =
                                tok.underlineLabel && tok.underlineLabel !== arr[i - 1]?.underlineLabel;
                              return (
                                <span
                                  key={i}
                                  className={`kanbun-char-cell ${tok.underlineLabel ? 'pre-underline-vertical' : ''} ${
                                    matchedMark ? 'rounded-xs bg-[#FEF3C7]/85' : ''
                                  }`}
                                >
                                  {showLabelBadge && (
                                    <span
                                      style={{ writingMode: 'horizontal-tb' }}
                                      className="pointer-events-none select-none absolute -right-4 -top-1 rounded bg-[#334155] px-1 font-sans text-[9px] font-bold leading-tight text-white"
                                    >
                                      {tok.underlineLabel}
                                    </span>
                                  )}
                                  <span>{tok.kanji}</span>
                                  {tok.furigana && <span className="kanbun-furigana select-none">{tok.furigana}</span>}
                                  {tok.okurigana && <span className="kanbun-okurigana select-none">{tok.okurigana}</span>}
                                  {tok.kaeriten && <span className="kanbun-kaeriten select-none">{tok.kaeriten}</span>}
                                </span>
                              );
                            });
                          })()
                        : renderSolveBlockText(block, scratchMarks, 'vertical')}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="horizontal-exam-flow space-y-5">
                {draft.blocks.map((block) => (
                  <div key={block.id} data-block-id={block.id}>
                    <p className={`${passageFontClass} text-[#1C1E21]`}>
                      {block.label && (
                        <span className="mr-2.5 inline-block rounded bg-[#EFEAE0] px-2 py-0.5 font-sans text-xs font-bold text-[#475569]">
                          {block.label}
                        </span>
                      )}
                      {renderSolveBlockText(block, scratchMarks, 'horizontal')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Interactive Answer Sheet */}
        <aside aria-label="解答用紙" className="space-y-4 xl:sticky xl:top-20">
          <div className="rounded-2xl border border-[#DFD8CA] bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between border-b border-[#EFEAE0] pb-3">
              <h2 className="text-sm font-bold text-[#1C1E21]">解答欄</h2>
              <span className="rounded-full bg-[#EFF6FF] px-2.5 py-1 text-xs font-bold text-[#1E40AF]">
                {answeredCount} / {draft.questions.length}
              </span>
            </div>

            <div className="space-y-5">
              {draft.questions.map((q) => {
                const value = answers[q.id] ?? '';
                const elimSet = new Set(eliminated[q.id] ?? []);
                const charCount = value.length;
                const overLimit = Boolean(q.maxChars && charCount > q.maxChars);

                return (
                  <div
                    key={q.id}
                    className="rounded-xl border border-[#EAE3D5] bg-[#FDFBF7] p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold leading-relaxed text-[#1C1E21] sm:text-sm">
                        <span className="mr-2 inline-block rounded bg-[#1C1E21] px-2 py-0.5 text-[11px] font-bold text-white">
                          {q.numberLabel}
                        </span>
                        {q.prompt}
                      </p>
                      <span className="shrink-0 rounded-full bg-[#F1ECE2] px-2 py-0.5 text-[11px] font-semibold text-[#525866]">
                        {q.points}点
                      </span>
                    </div>

                    {q.type === 'choice' && q.choices ? (
                      <div className="mt-3 space-y-2" role="radiogroup" aria-label={q.numberLabel}>
                        {q.choices.map((c) => {
                          const isSelected = value === c.id;
                          const isEliminated = elimSet.has(c.id);
                          return (
                            <div
                              key={c.id}
                              className={`flex items-start gap-2 rounded-xl border p-2.5 text-xs transition ${
                                isSelected
                                  ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                                  : isEliminated
                                    ? 'border-[#E5E7EB] bg-[#F8FAFC]'
                                    : 'border-[#E5DFD3] bg-white hover:border-[#94A3B8]'
                              }`}
                            >
                              <label className="flex flex-1 cursor-pointer items-start gap-2">
                                <input
                                  type="radio"
                                  name={`answer_${q.id}`}
                                  checked={isSelected}
                                  onChange={() => handleSelectChoice(q.id, c.id)}
                                  className="mt-0.5 accent-[#1D4ED8]"
                                />
                                <span
                                  className={`leading-relaxed ${
                                    isEliminated ? 'line-through text-[#475569]' : 'text-[#1C1E21]'
                                  }`}
                                >
                                  <strong className="mr-1.5">{c.label}</strong>
                                  {c.text}
                                </span>
                              </label>
                              <button
                                type="button"
                                onClick={() => toggleEliminate(q.id, c.id)}
                                aria-label={`${q.numberLabel} 選択肢${c.label} ×消去`}
                                aria-pressed={isEliminated}
                                className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-bold transition ${
                                  isEliminated
                                    ? 'border-[#64748B] bg-[#475569] text-white'
                                    : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#5B677A] hover:bg-[#FEE2E2] hover:text-[#991B1B]'
                                }`}
                              >
                                ×消去
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="mt-3">
                        <textarea
                          id={`answer-${q.id}`}
                          rows={4}
                          value={value}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                          aria-label={`${q.numberLabel} ${q.prompt}の記述解答`}
                          aria-describedby={`answer-count-${q.id}`}
                          aria-invalid={overLimit}
                          placeholder={
                            q.maxChars
                              ? `${q.maxChars}字以内で記述してください...`
                              : 'ここに記述解答を入力してください...'
                          }
                          className={`w-full rounded-xl border p-3 text-xs leading-relaxed text-[#1C1E21] placeholder:text-[#475569] focus:outline-none ${
                            overLimit
                              ? 'border-[#DC2626] bg-[#FEF2F2]'
                              : 'border-[#D8D0C1] bg-white focus:border-[#1D4ED8]'
                          }`}
                        />
                        <div className="mt-1 flex items-center justify-between text-[11px]">
                          <span className="text-[#5B677A]">記述解答</span>
                          <span
                            id={`answer-count-${q.id}`}
                            className={overLimit ? 'font-bold text-[#DC2626]' : 'text-[#525866]'}
                          >
                            {charCount}字{q.maxChars ? ` / 上限 ${q.maxChars}字` : ''}
                          </span>
                          {overLimit && (
                            <span role="alert" className="font-bold text-[#DC2626]">
                              上限を超えています
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              disabled={isSubmitting}
              onClick={() =>
                onSubmit({
                  answers,
                  eliminatedChoices: eliminated,
                  scratchMarks,
                  elapsedSeconds,
                })
              }
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#C92A2A] px-5 py-3.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#B91C1C] disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  採点中...
                </>
              ) : (
                <>
                  {answeredCount === draft.questions.length ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  採点・解説へ
                </>
              )}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
};

function getSolvePencilClass(
  style: UserScratchMark['style'] | undefined,
  dir: WritingDirection,
): string {
  switch (style) {
    case 'box':
      return 'rounded-xs border-2 border-[#14171C] bg-[#14171C]/[0.06] px-0.5';
    case 'double_underline':
      return dir === 'vertical'
        ? 'border-r-4 border-double border-[#14171C]'
        : 'border-b-4 border-double border-[#14171C]';
    case 'wavy_underline':
      return 'underline decoration-wavy decoration-[#14171C] decoration-2';
    case 'underline':
      return dir === 'vertical'
        ? 'border-r-[2.5px] border-solid border-[#14171C]'
        : 'border-b-[2.5px] border-solid border-[#14171C]';
    case 'circle':
      return 'rounded-full border-2 border-[#14171C] bg-[#14171C]/[0.06] px-1';
    default:
      return 'rounded-xs border-b-2 border-[#14171C] bg-[#FEF08A]/50';
  }
}

function renderSolveBlockText(
  block: GeneratedExamDraft['blocks'][number],
  scratchMarks: UserScratchMark[],
  dir: WritingDirection,
): React.ReactNode {
  const reqs: SpanAnchorRequest[] = [];
  if (block.underlines) {
    block.underlines.forEach((u, idx) => {
      reqs.push({
        id: `pre_${idx}`,
        quote: u.quote,
        isPreUnderline: true,
        underlineLabel: u.label,
      });
    });
  }
  const blockMarks = scratchMarks.filter((m) => m.blockId === block.id);
  blockMarks.forEach((m) => {
    reqs.push({ id: `um_${m.id}`, quote: m.quote });
  });

  const { segments } = buildTextSegments(block.text, reqs);
  const preUlClass =
    dir === 'vertical' ? 'pre-underline-vertical' : 'pre-underline-horizontal';

  return segments.map((seg, idx) => {
    const umId = seg.anchorIds.find((id) => id.startsWith('um_'));
    const matchedMark = umId
      ? blockMarks.find((m) => `um_${m.id}` === umId)
      : undefined;
    const hasPre = seg.preUnderlineLabels.length > 0;
    return (
      <span
        key={`${seg.start}-${idx}`}
        className={`${hasPre ? preUlClass : ''} ${
          umId ? getSolvePencilClass(matchedMark?.style, dir) : ''
        }`}
      >
        {seg.startingUnderlineLabels.map((u) => (
          <span
            key={u.id}
            className={
              dir === 'vertical'
                ? 'vertical-underline-badge rounded bg-[#334155] font-sans text-[10px] font-bold text-white select-none'
                : 'mx-0.5 inline-block rounded bg-[#334155] px-1 py-0.2 font-sans text-[10px] font-bold text-white select-none'
            }
          >
            {u.label}
          </span>
        ))}
        {dir === 'vertical' && /[A-Za-z0-9]/.test(seg.text)
          ? splitVerticalTypographyRuns(seg.text).map((run, rIdx) => {
              if (run.kind === 'normal') {
                return <React.Fragment key={rIdx}>{run.text}</React.Fragment>;
              }
              const cls =
                run.kind === 'tcy'
                  ? 'vertical-tcy'
                  : run.kind === 'upright'
                    ? 'vertical-upright'
                    : 'vertical-latin';
              return (
                <span key={rIdx} className={cls}>
                  {run.text}
                </span>
              );
            })
          : seg.text}
      </span>
    );
  });
}
