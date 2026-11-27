import { SUBJECT_META } from '@shared/techniques.ts';
import type { ExamSession } from '@shared/types.ts';

export interface TutorAnswer {
  reply: string;
  citedStepNumber?: number;
  citedQuote?: string;
  followUpSuggestions: string[];
  interactionId?: string;
}

/**
 * Serializes the full exam session (passage, questions, steps, reading map, and user grades)
 * into a concise context payload for Gemini multi-turn tutoring.
 */
export function buildSessionTutorContext(session: ExamSession): string {
  const passage = session.blocks
    .map((b) => `[${b.id}${b.label ? ` ${b.label}` : ''}] ${b.text}${b.readingAid ? `\n  (${b.readingAid})` : ''}`)
    .join('\n');

  const questions = session.questions
    .map((q) => {
      const choices = q.choices
        ? q.choices.map((c) => `${c.label}${c.text}`).join(' / ')
        : '';
      const breakdowns = q.choiceBreakdowns
        ? q.choiceBreakdowns.map((b) => `${b.choiceId}:${b.verdict}(${b.reason})`).join('; ')
        : '';
      const rubric = q.scoringRubric
        ? q.scoringRubric.map((r) => `${r.point}(${r.weight}点)`).join(' / ')
        : '';
      const userAns = session.userAttempt?.answers[q.id];
      const grade = session.userAttempt?.grades.find((g) => g.questionId === q.id);
      return `${q.numberLabel}(${q.id}, ${q.type}): ${q.prompt}\n  選択肢: ${choices}\n  正解: ${q.modelAnswer}\n  解説: ${q.explanationSummary}${breakdowns ? `\n  消去理由: ${breakdowns}` : ''}${rubric ? `\n  採点基準: ${rubric}` : ''}${userAns ? `\n  受験生解答: ${userAns}` : ''}${grade ? ` (${grade.earnedPoints}/${grade.maxPoints}点: ${grade.feedback})` : ''}`;
    })
    .join('\n');

  const steps = session.steps
    .map((s) => `STEP ${s.stepNumber} [${s.techniqueTag}] ${s.title}: ${s.monologue}`)
    .join('\n');

  return `=== 対象問題 (${SUBJECT_META[session.subject].name}: ${session.title}) ===
【本文】
${passage}

【全体構造マップ】
主題: ${session.readingMap.mainTheme}
要旨: ${session.readingMap.thesisSummary}

【設問】
${questions}

【実況ステップ一覧】
${steps}`;
}

/**
 * Smart context-aware offline / demo tutor so students can ask follow-up questions
 * by text or voice even before connecting a Gemini API key.
 */
export function answerInDemoTutor(
  session: ExamSession,
  userQuestion: string,
  currentStepIndex: number,
): TutorAnswer {
  const qText = userQuestion.trim();
  const normalized = qText.toLowerCase();
  const currentStep = session.steps[currentStepIndex] ?? session.steps[0];

  // 1. Check if asking about a specific question number (問1/問2/問3 or Q1/Q2/Q3)
  const qNumMatch = qText.match(/(?:問|q|Ｑ)\s*([1-9１-９])/i);
  const targetQuestion = qNumMatch
    ? session.questions[toHalfWidthNumber(qNumMatch[1]) - 1]
    : currentStep?.relatedQuestionId
      ? session.questions.find((q) => q.id === currentStep.relatedQuestionId)
      : undefined;

  // Check if asking about a specific choice (①②③④ or 1番/2番/3番/4番)
  const choiceIdx = detectChoiceIndex(qText);

  if (targetQuestion && (choiceIdx !== null || /選択肢|消去|ダメ|間違い|なぜ.*選|ちがう|違う/.test(qText))) {
    const relatedStep = session.steps.find((s) => s.relatedQuestionId === targetQuestion.id);

    if (choiceIdx !== null && targetQuestion.choices?.[choiceIdx]) {
      const choice = targetQuestion.choices[choiceIdx];
      const bd = targetQuestion.choiceBreakdowns?.find((b) => b.choiceId === choice.id);
      if (bd) {
        const verdictText = bd.verdict === 'correct' ? '正解の選択肢' : '誤選択肢（消去対象）';
        return {
          reply: `${targetQuestion.numberLabel}の${choice.label}は${verdictText}です。理由は「${bd.reason}」という点にあります。${targetQuestion.explanationSummary}`,
          citedStepNumber: relatedStep?.stepNumber ?? currentStep?.stepNumber,
          citedQuote: choice.text.slice(0, 26),
          followUpSuggestions: [
            `${targetQuestion.numberLabel}の他の選択肢がダメな理由も教えて`,
            '本番で同じ罠を見抜くコツは？',
            '文章全体の構造を短く整理して',
          ],
        };
      }
    }

    if (targetQuestion.choiceBreakdowns && targetQuestion.choiceBreakdowns.length > 0) {
      const summary = targetQuestion.choiceBreakdowns
        .map((b) => {
          const ch = targetQuestion.choices?.find((c) => c.id === b.choiceId);
          return `${ch?.label ?? b.choiceId}(${b.verdict === 'correct' ? '◎' : '×'}): ${b.reason}`;
        })
        .join(' ／ ');
      return {
        reply: `${targetQuestion.numberLabel}の選択肢の切り分けですね！${summary}。迷ったら「本文にない極端語」と「対比の逆転」から先に×を打つのが鉄則です。`,
        citedStepNumber: relatedStep?.stepNumber ?? currentStep?.stepNumber,
        followUpSuggestions: [
          '記述問題のポイントも教えて',
          'この問題の全体構造を復習したい',
          '本番で再現できる鉄則をまとめて',
        ],
      };
    }
  }

  // 2. Descriptive rubric / user's own answer review
  if (/記述|採点|自分の解答|足り|減点|満点|添削/.test(qText)) {
    const descQ =
      (targetQuestion?.type === 'descriptive' ? targetQuestion : null) ??
      session.questions.find((q) => q.type === 'descriptive');

    if (descQ) {
      const grade = session.userAttempt?.grades.find((g) => g.questionId === descQ.id);
      const rubricList = descQ.scoringRubric?.map((r) => `「${r.point}」(${r.weight}点)`).join('・');
      const relatedStep = session.steps.find((s) => s.relatedQuestionId === descQ.id);

      const userFeedbackPart = grade
        ? `あなたの解答は${grade.earnedPoints}/${grade.maxPoints}点でした。${grade.feedback}`
        : `模範解答は「${descQ.modelAnswer}」です。`;

      return {
        reply: `${descQ.numberLabel}の記述攻略ですね！必須要素は ${rubricList || '本文の因果と対比'} です。${userFeedbackPart} 自分の言葉で書く前に、まず本文の根拠箇所をそのまま部品として抜き出すと減点を防げますよ。`,
        citedStepNumber: relatedStep?.stepNumber ?? currentStep?.stepNumber,
        followUpSuggestions: [
          `${descQ.numberLabel}の模範解答をもう一度確認したい`,
          '字数制限に収めるコツを教えて',
          '全体の論理構成をおさらいしたい',
        ],
      };
    }
  }

  // 3. Modern translation / reading aid / Kanbun kakikudashi
  if (/現代語訳|書き下し|和訳|全訳|日本語訳|意味がわか/.test(qText)) {
    const aids = session.blocks
      .filter((b) => b.readingAid)
      .map((b) => `${b.label ? `${b.label} ` : ''}${b.readingAid}`)
      .join(' ');
    if (aids) {
      return {
        reply: `本文の訳・書き下しを確認しましょう！ ${aids.slice(0, 320)}${aids.length > 320 ? '…（紙面上部のガイドボタンから全段落まとめて表示できます！）' : ''}`,
        citedStepNumber: currentStep?.stepNumber,
        followUpSuggestions: [
          'この文章の主題をひとことで言うと？',
          '重要な文法・句形ポイントを教えて',
          '問1の解き方をおさらいしたい',
        ],
      };
    }
  }

  // 4. Overall structure / contrast / thesis / characters
  if (/全体|構造|要約|要旨|主題|対比|登場人物|まとめ|コツ|本番/.test(qText)) {
    const pairs = session.readingMap.keyPairs
      ?.map((p) => `「${p.left}」${p.relation}「${p.right}」`)
      .join('、');
    const chars = session.readingMap.charactersOrRoles
      ?.map((c) => `${c.name}(${c.role})`)
      .join('・');

    return {
      reply: `全体の骨格を整理しましょう！主題は「${session.readingMap.mainTheme}」です。${session.readingMap.thesisSummary}${pairs ? ` 特に押さえるべき軸は ${pairs} です。` : ''}${chars ? ` 人物関係は ${chars} を軸に見ると主語を見失いません。` : ''} ${session.readingMap.overallAdvice}`,
      citedStepNumber: session.steps.length,
      followUpSuggestions: [
        '今のステップの記号の意味を詳しく教えて',
        '各設問の根拠をもう一度確認したい',
        '弱点対策に似た問題で練習したい',
      ],
    };
  }

  // 5. Quote / keyword lookup directly inside passage or steps
  for (const step of session.steps) {
    const matchedAnn = step.annotations.find(
      (a) =>
        (a.target.quote && a.target.quote.length >= 2 && qText.includes(a.target.quote)) ||
        (a.label && a.label.length >= 2 && qText.includes(a.label)),
    );
    if (matchedAnn) {
      return {
        reply: `良いところに目をつけましたね！STEP ${step.stepNumber}「${step.title}」（${step.techniqueTag}）がまさにそこです。${step.monologue} 鉄則として「${step.techniqueRule}」を覚えておくと他の入試問題でも即応用できますよ！`,
        citedStepNumber: step.stepNumber,
        citedQuote: matchedAnn.target.quote,
        followUpSuggestions: [
          '他のステップとのつながりも教えて',
          '設問の根拠にどう結びつく？',
          '全体の要約をひとことで教えて',
        ],
      };
    }
  }

  // 6. Current step deep dive (default smart contextual response)
  if (currentStep) {
    const isWhyOrDetail = /なぜ|なんで|理由|詳し|噛み砕|わか|意味|記号|線|矢印|ステップ|step/.test(normalized);
    return {
      reply: isWhyOrDetail
        ? `STEP ${currentStep.stepNumber}「${currentStep.title}」のポイントですね！ここでは【${currentStep.techniqueTag}】を使っています。${currentStep.monologue} 本番で再現するための鉄則は「${currentStep.techniqueRule}」です。`
        : `ご質問ありがとうございます！今のSTEP ${currentStep.stepNumber}（${currentStep.techniqueTag}）の視点で考えると、「${currentStep.techniqueRule}」がカギになります。また文章全体の軸は「${session.readingMap.mainTheme}」なので、この軸と照らし合わせると迷わず判断できますよ！`,
      citedStepNumber: currentStep.stepNumber,
      citedQuote: currentStep.annotations[0]?.target.quote,
      followUpSuggestions: [
        session.questions[0] ? `${session.questions[0].numberLabel}の誤選択肢がダメな理由は？` : 'この記号を引く理由は？',
        '文章全体の対比・構造を整理して',
        session.questions.some((q) => q.type === 'descriptive')
          ? '記述問題で満点を取るコツは？'
          : '本番で気をつけるべき罠を教えて',
      ],
    };
  }

  return {
    reply: `この問題（${session.title}）の主題は「${session.readingMap.mainTheme}」です。気になる設問番号や語句を教えていただければ、根拠箇所を指しながら詳しく解説します！`,
    followUpSuggestions: ['全体の構造を整理して', '問1の解説を詳しく', '本番で使えるテクニックは？'],
  };
}

function toHalfWidthNumber(ch: string): number {
  const code = ch.charCodeAt(0);
  if (code >= 0xff10 && code <= 0xff19) {
    return code - 0xff10;
  }
  return Number(ch) || 1;
}

function detectChoiceIndex(text: string): number | null {
  const circled = ['①', '②', '③', '④', '⑤'];
  for (let i = 0; i < circled.length; i++) {
    if (text.includes(circled[i])) return i;
  }
  const m = text.match(/(?:選択肢|番号)?\s*([1-5１-５])\s*(?:番|つめ|つ目)/);
  if (m) return toHalfWidthNumber(m[1]) - 1;
  return null;
}
