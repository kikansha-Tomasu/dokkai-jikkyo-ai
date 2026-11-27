import type { Annotation, CommentaryStep, ExamQuestion } from './types.ts';

const WRONG_TRAP_PATTERNS_JP: RegExp[] = [
  /[^、。]{0,12}(?:すべて|全く|まったく|常に|完全に|全面的に|絶対に|一切|のみ|だけ|禁止|無意味|不要|誤り|真逆|同じ割合|併用すべき|避けるべき|べきではない|べきだから)[^、。]{0,12}/,
  /[^、。]{2,18}(?:すべき(?:である|だ)|に違いない|である必要はない|とは無関係|が唯一の|だけ(?:である|が))[^、。]{0,6}/,
];

const WRONG_TRAP_PATTERNS_EN: RegExp[] = [
  /\b(?:always|never|completely|permanently|entirely|solely|only|impossible|must abandon|eliminat\w+|all\s+\w+)\b[^,.;!?]{0,28}/i,
];

/**
 * Picks a syntactically complete, decisive phrase INSIDE a multiple-choice option
 * (NEVER arbitrarily slicing mid-word like `text.slice(0, 28)`!):
 * 1. Exact quoted phrase inside `reason` (`「...」` / `"..."`) that appears verbatim in `choiceText`.
 * 2. Concrete trap/extreme distortion clause for wrong choices.
 * 3. Clean clause bounded strictly by punctuation (`、`, `。`, `,`, `.`) or word boundaries.
 */
export function pickDecisiveChoicePhrase(
  choiceText: string,
  reason?: string,
  isCorrect = false,
): string {
  const clean = choiceText.trim();
  if (!clean) return '';

  const isEnglish = /[A-Za-z]{4,}/.test(clean) && !/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]{4,}/.test(clean);

  // 1. Prefer an explicit verbatim quote cited in the choice breakdown reason
  if (reason) {
    const quotedMatches = reason.matchAll(/[「『"]([^「『"」』]{3,60})[」』"]/g);
    for (const m of quotedMatches) {
      const cand = m[1].trim();
      if (cand.length >= 3 && clean.includes(cand)) {
        return cand;
      }
    }
  }

  // 2. For wrong choices, pinpoint the specific trap/extreme clause verbatim inside choiceText
  if (!isCorrect) {
    const pats = isEnglish ? WRONG_TRAP_PATTERNS_EN : WRONG_TRAP_PATTERNS_JP;
    for (const pat of pats) {
      const m = clean.match(pat);
      if (m && m[0]) {
        const trimmed = m[0].replace(/^[、。,\s]+|[、。.,\s]+$/g, '').trim();
        if (trimmed.length >= 4 && clean.includes(trimmed)) {
          return trimmed;
        }
      }
    }
  }

  // 3. Split cleanly along syntactic clause boundaries (punctuation), NEVER cutting mid-word!
  if (isEnglish) {
    const clauses = clean
      .split(/(?<=[,;:.!?])\s+|\s+(?=(?:because|which|that|unless|although|while|rather|to\s+\w+)\b)/i)
      .map((s) => s.replace(/[.,;:!?]+$/, '').trim())
      .filter((s) => s.length >= 12);
    if (clauses.length >= 2) {
      // Pick the most substantive predicate/result clause (not just "Because...")
      const substantive =
        clauses.find((c, i) => i > 0 && c.length >= 14 && c.length <= 56) ??
        clauses[clauses.length - 1];
      if (substantive && clean.includes(substantive)) return substantive;
    }
    // Word-boundary fallback (never mid-word)
    const words = clean.replace(/[.?!]+$/, '').split(/\s+/);
    if (words.length <= 8) return words.join(' ');
    const slice = words.slice(Math.max(0, words.length - 7)).join(' ');
    return clean.includes(slice) ? slice : words.slice(0, 7).join(' ');
  }

  // Japanese: split on `、` and `。` to select a complete meaningful clause (usually the decisive predicate clause!)
  const clauses = clean
    .replace(/[。！？]+$/, '')
    .split('、')
    .map((c) => c.trim())
    .filter((c) => c.length >= 5);

  if (clauses.length >= 2) {
    // Prefer the decisive concluding/predicate clause (last clause, or second-to-last if last is tiny)
    const last = clauses[clauses.length - 1];
    if (last.length >= 7 && last.length <= 34 && clean.includes(last)) {
      return last;
    }
    const medium = clauses.find((c) => c.length >= 8 && c.length <= 32);
    if (medium && clean.includes(medium)) return medium;
  }

  // Single concise clause without comma: keep the complete clause (strip trailing period only)
  const noPeriod = clean.replace(/[。！？]+$/, '');
  if (noPeriod.length <= 34) return noPeriod;

  // Long single-clause Japanese sentence: split cleanly on a natural particle boundary (`を`/`が`/`は`/`に`/`で`/`と`)
  const targetStart = Math.max(4, noPeriod.length - 26);
  const particleIdx = noPeriod.slice(targetStart - 4, targetStart + 10).search(/[はがをにでと]/);
  if (particleIdx >= 0) {
    const start = targetStart - 4 + particleIdx + 1;
    const candidate = noPeriod.slice(start).trim();
    if (candidate.length >= 6 && clean.includes(candidate)) {
      return candidate;
    }
  }
  return noPeriod;
}

function resolveCorrectChoiceId(q: ExamQuestion): string | undefined {
  if (!q.choices || q.choices.length === 0) return undefined;
  if (q.correctChoiceId && q.choices.some((c) => c.id === q.correctChoiceId)) {
    return q.correctChoiceId;
  }
  const byBreakdown = q.choiceBreakdowns?.find((b) => b.verdict === 'correct')?.choiceId;
  if (byBreakdown && q.choices.some((c) => c.id === byBreakdown)) {
    return byBreakdown;
  }
  const byLabel = q.choices.find(
    (c) => q.modelAnswer && q.modelAnswer.trim().includes(c.label),
  );
  return byLabel?.id ?? q.choices[0].id;
}

/**
 * Guarantees that EVERY multiple-choice option (①, ②, ③, ④, ...) of EVERY choice question
 * receives an explicit `check` (○) on a decisive valid clause or `strike` (×) on a decisive wrong clause,
 * ordered sequentially (① -> ② -> ③ -> ④) inside its solving step!
 */
export function ensureAllChoicesMarked(
  questions: ExamQuestion[],
  steps: CommentaryStep[],
): CommentaryStep[] {
  if (questions.length === 0 || steps.length === 0) return steps;

  const clonedSteps: CommentaryStep[] = steps.map((st) => ({
    ...st,
    annotations: [...st.annotations],
  }));

  const choiceQuestions = questions.filter(
    (q) => q.type === 'choice' && q.choices && q.choices.length > 0,
  );
  if (choiceQuestions.length === 0) return clonedSteps;

  const findTargetStepIndex = (q: ExamQuestion): number => {
    const choiceIdSet = new Set((q.choices ?? []).map((c) => c.id));
    const byExistingChoice = clonedSteps.findIndex(
      (st) =>
        st.phase === 'solving' &&
        st.annotations.some((a) => a.target.blockId && choiceIdSet.has(a.target.blockId)),
    );
    if (byExistingChoice >= 0) return byExistingChoice;

    const byRelated = clonedSteps.findIndex(
      (st) => st.phase === 'solving' && st.relatedQuestionId === q.id,
    );
    if (byRelated >= 0) return byRelated;

    const byQTarget = clonedSteps.findIndex(
      (st) =>
        st.phase === 'solving' &&
        st.annotations.some(
          (a) => a.target.blockId === q.id || a.toTarget?.blockId === q.id,
        ),
    );
    if (byQTarget >= 0) return byQTarget;

    // Never pollute a pure reading/strategy step that has no solving step
    return clonedSteps.findIndex((st) => st.phase === 'solving');
  };

  for (const q of choiceQuestions) {
    const choices = q.choices ?? [];
    const correctId = resolveCorrectChoiceId(q);
    const choiceIdSet = new Set(choices.map((c) => c.id));
    const stepIdx = findTargetStepIndex(q);
    if (stepIdx < 0) continue;
    const step = clonedSteps[stepIdx];
    if (!step) continue;

    const existingByChoice = new Map<string, Annotation>();
    for (const st of clonedSteps) {
      for (const ann of st.annotations) {
        if (
          ann.target.blockId &&
          choiceIdSet.has(ann.target.blockId) &&
          (ann.kind === 'check' || ann.kind === 'strike') &&
          !existingByChoice.has(ann.target.blockId)
        ) {
          existingByChoice.set(ann.target.blockId, ann);
        }
      }
    }

    const orderedChoiceAnns: Annotation[] = [];
    for (const c of choices) {
      const isCorrect = c.id === correctId;
      const existing = existingByChoice.get(c.id);
      const reason = q.choiceBreakdowns?.find((b) => b.choiceId === c.id)?.reason;
      const quote =
        existing?.target.quote && c.text.includes(existing.target.quote)
          ? existing.target.quote
          : pickDecisiveChoicePhrase(c.text, reason, isCorrect);
      if (!quote) continue;

      if (existing) {
        orderedChoiceAnns.push({
          ...existing,
          kind: isCorrect ? 'check' : 'strike',
          color: isCorrect ? 'crimson' : 'slate',
          category: 'evidence',
          target: {
            ...existing.target,
            blockId: c.id,
            quote,
          },
          label:
            existing.label ||
            (isCorrect ? `○${q.numberLabel}正解` : '×誤り'),
        });
      } else {
        const shortLabel = isCorrect
          ? `○${q.numberLabel}正解`
          : reason
            ? `×${reason.slice(0, 14)}`
            : '×誤り';
        orderedChoiceAnns.push({
          id: `auto_choice_${isCorrect ? 'o' : 'x'}_${c.id}`,
          kind: isCorrect ? 'check' : 'strike',
          color: isCorrect ? 'crimson' : 'slate',
          category: 'evidence',
          target: {
            blockId: c.id,
            quote,
          },
          label: shortLabel,
        });
      }
    }

    for (let i = 0; i < clonedSteps.length; i++) {
      clonedSteps[i] = {
        ...clonedSteps[i],
        annotations: clonedSteps[i].annotations.filter(
          (a) =>
            !(
              a.target.blockId &&
              choiceIdSet.has(a.target.blockId) &&
              (a.kind === 'check' || a.kind === 'strike')
            ),
        ),
      };
    }

    clonedSteps[stepIdx] = {
      ...clonedSteps[stepIdx],
      annotations: [...clonedSteps[stepIdx].annotations, ...orderedChoiceAnns],
    };
  }

  return clonedSteps;
}
