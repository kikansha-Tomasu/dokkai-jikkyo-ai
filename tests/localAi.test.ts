import { describe, expect, it } from 'vitest';
import {
  buildLocalFallbackExamDraft,
  buildLocalFallbackGrading,
  buildLocalHeuristicSession,
  detectSubjectFromText,
  parseRawExamText,
} from '../server/localFallback.ts';
import {
  buildOcrReadingTrack,
  enrichSessionWithOcrBoxes,
  matchQuoteToOcrBoxes,
  type OcrPageResult,
} from '../server/localOcr.ts';
import { normalizeHfVoice } from '../server/hfTts.ts';
import { getExamBlueprint } from '../shared/examBlueprints.ts';
import type { DifficultyLevel, Subject } from '../shared/types.ts';
import { shouldUseLiveApi, shouldUseServerAi, type ServerHealth } from '../src/lib/api.ts';
import { findQuoteRange } from '../src/lib/spanLayout.ts';
import { DEFAULT_SETTINGS } from '../src/lib/storage.ts';

describe('API-free Local AI routing', () => {
  const localServerHealth: ServerHealth = {
    ok: true,
    hasServerApiKey: false,
    defaultModel: 'gemini-4-hydrogen',
    hasLocalAi: true,
    localAiReady: true,
    localLlmAvailable: true,
  };

  it('defaults to API-free local AI mode without requiring any API key', () => {
    expect(DEFAULT_SETTINGS.aiProvider).toBe('local');
    expect(shouldUseServerAi(DEFAULT_SETTINGS, localServerHealth)).toBe(true);
    expect(shouldUseLiveApi(DEFAULT_SETTINGS, localServerHealth)).toBe(false);
  });

  it('attempts the real server while the health check is still pending', () => {
    const pendingHealth: ServerHealth = {
      checked: false,
      ok: false,
      hasServerApiKey: false,
      defaultModel: 'gemini-4-hydrogen',
    };
    expect(shouldUseServerAi(DEFAULT_SETTINGS, pendingHealth)).toBe(true);
  });

  it('only enables Gemini cloud mode when explicitly selected with an API key', () => {
    const geminiNoKey = { ...DEFAULT_SETTINGS, aiProvider: 'gemini' as const, apiKey: '' };
    expect(shouldUseServerAi(geminiNoKey, localServerHealth)).toBe(false);
    expect(shouldUseLiveApi(geminiNoKey, localServerHealth)).toBe(false);

    const geminiWithKey = { ...DEFAULT_SETTINGS, aiProvider: 'gemini' as const, apiKey: 'AIzaTest123' };
    expect(shouldUseServerAi(geminiWithKey, localServerHealth)).toBe(true);
    expect(shouldUseLiveApi(geminiWithKey, localServerHealth)).toBe(true);
  });
});

describe('Local exam parser & heuristic analyzer', () => {
  it('auto-detects English, Classical Japanese, Kanbun, and Modern Japanese', () => {
    expect(
      detectSubjectFromText(
        'Many people assume that technological efficiency always improves human judgment. However, reflection requires time.',
        'auto',
      ),
    ).toBe('english');

    expect(
      detectSubjectFromText(
        '帝、いとあはれに思しめして、御覧じたまふに、人々涙を流し侍りけり。',
        'auto',
      ),
    ).toBe('classical_jp');

    expect(
      detectSubjectFromText(
        '子曰、学而時習之、不亦説乎。有朋自遠方来、不亦楽乎。人不知而不慍、不亦君子乎。',
        'auto',
      ),
    ).toBe('kanbun');

    expect(
      detectSubjectFromText(
        '現代社会では検索の速さが重視される。しかし、真の思考は立ち止まり問い直す過程にある。',
        'auto',
      ),
    ).toBe('modern_jp');
  });

  it('parses user passage and multiple-choice questions and grounds every annotation in actual text', () => {
    const raw = `検索と知性の関係

私たちは疑問を数秒で検索できる。しかし、思考は一直線に進むものではない。つまり、迷う時間こそが知性を育てる。

問1 筆者の主張として最も適切なものを選べ。
① 検索速度だけが知性のすべてである。
② 迷う時間こそが知性を育てる。`;

    const parsed = parseRawExamText(raw, 'modern_jp');
    expect(parsed.title).toBe('検索と知性の関係');
    expect(parsed.blocks.length).toBeGreaterThanOrEqual(1);
    expect(parsed.questions).toHaveLength(1);
    expect(parsed.questions[0].type).toBe('choice');
    expect(parsed.questions[0].choices).toHaveLength(2);

    const session = buildLocalHeuristicSession({
      subjectHint: 'auto',
      rawText: raw,
    });
    expect(session.subject).toBe('modern_jp');
    expect(session.steps.length).toBeGreaterThanOrEqual(3);

    const blockMap = new Map<string, string>();
    for (const b of session.blocks) blockMap.set(b.id, b.text);
    for (const q of session.questions) {
      blockMap.set(q.id, q.prompt);
      for (const c of q.choices ?? []) blockMap.set(c.id, c.text);
    }

    for (const step of session.steps) {
      for (const ann of step.annotations) {
        if (ann.target.blockId && ann.target.quote) {
          expect(blockMap.get(ann.target.blockId)).toContain(ann.target.quote);
        }
      }
    }
  });

  it('produces 16 completely distinct, real-entrance-exam-scale drafts across all 4 subjects × 4 difficulties and grades cleanly', () => {
    const subjects: Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];
    const difficulties: DifficultyLevel[] = [
      'kyotsu',
      'march_kankandoritsu',
      'sokei_kyutei',
      'todai_kyodai',
    ];

    for (const subject of subjects) {
      const seenTitles = new Set<string>();
      const seenP1 = new Set<string>();
      const lengths: number[] = [];
      const minutes: number[] = [];

      for (const difficulty of difficulties) {
        const bp = getExamBlueprint(subject, difficulty);
        const draft = buildLocalFallbackExamDraft({
          subject,
          difficulty,
          format: 'mixed',
        });

        // Distinct title & completely distinct passage across every difficulty level
        expect(seenTitles.has(draft.title), `Duplicate title for ${subject}/${difficulty}`).toBe(false);
        expect(seenP1.has(draft.blocks[0].text), `Duplicate P1 for ${subject}/${difficulty}`).toBe(false);
        seenTitles.add(draft.title);
        seenP1.add(draft.blocks[0].text);

        // Authentic entrance exam length & paragraph count
        const mainBlocks = draft.blocks.filter((b) => b.label !== '注');
        expect(mainBlocks.length).toBeGreaterThanOrEqual(bp.paragraphCount);
        if (bp.includeNotes) {
          expect(draft.blocks.some((b) => b.label === '注')).toBe(true);
        }

        const measured =
          subject === 'english'
            ? mainBlocks.map((b) => b.text).join(' ').trim().split(/\s+/).length
            : mainBlocks.map((b) => b.text).join('').replace(/\s+/g, '').length;
        expect(
          measured,
          `${subject}/${difficulty} measured ${measured} ${bp.lengthUnit} < min ${bp.minLengthUnits}`,
        ).toBeGreaterThanOrEqual(bp.minLengthUnits);
        lengths.push(measured);
        minutes.push(draft.targetMinutes);

        // Every pre-printed underline quote must exist verbatim inside its block
        for (const blk of draft.blocks) {
          for (const ul of blk.underlines ?? []) {
            expect(
              findQuoteRange(blk.text, ul.quote),
              `${subject}/${difficulty} block ${blk.id} missing underline "${ul.quote}"`,
            ).not.toBeNull();
          }
        }

        // Question split matches difficulty blueprint (kyotsu 3+1, march 3+1, sokei 2+2, todai 1+3)
        expect(draft.questions).toHaveLength(bp.questionCount);
        expect(draft.questions.filter((q) => q.type === 'choice')).toHaveLength(bp.mixedSplit.choice);
        expect(draft.questions.filter((q) => q.type === 'descriptive')).toHaveLength(
          bp.mixedSplit.descriptive,
        );
        expect(draft.questions.reduce((s, q) => s + q.points, 0)).toBe(100);
      }

      // Length and solving time must meaningfully scale upward from kyotsu to todai_kyodai
      expect(lengths[3], `${subject} todai should be longer than kyotsu`).toBeGreaterThan(lengths[0]);
      expect(minutes[0]).toBeLessThan(minutes[1]);
      expect(minutes[1]).toBeLessThan(minutes[2]);
      expect(minutes[2]).toBeLessThan(minutes[3]);
    }

    // Grading preserves exact blockIds, awards points accurately, and never points arrows at 注 block
    const classical = buildLocalFallbackExamDraft({
      subject: 'classical_jp',
      difficulty: 'todai_kyodai',
      format: 'mixed',
    });
    const firstChoice = classical.questions.find((q) => q.type === 'choice')!;
    const firstDesc = classical.questions.find((q) => q.type === 'descriptive')!;
    const graded = buildLocalFallbackGrading({
      subject: classical.subject,
      title: classical.title,
      blocks: classical.blocks,
      questions: classical.questions,
      userAnswers: {
        [firstChoice.id]: firstChoice.correctChoiceId!,
        [firstDesc.id]: firstDesc.modelAnswer,
      },
    });
    expect(graded.grades.find((g) => g.questionId === firstChoice.id)?.status).toBe('correct');
    expect(graded.grades.find((g) => g.questionId === firstDesc.id)?.earnedPoints).toBeGreaterThan(0);
    expect(graded.steps.length).toBeGreaterThanOrEqual(8);

    const noteBlockId = classical.blocks.find((b) => b.label === '注')?.id;
    const validIds = new Set<string>([
      ...classical.blocks.map((b) => b.id),
      ...classical.questions.map((q) => q.id),
      ...classical.questions.flatMap((q) => (q.choices ?? []).map((c) => c.id)),
    ]);
    for (const step of graded.steps) {
      for (const ann of step.annotations) {
        if (ann.target.blockId) {
          expect(validIds.has(ann.target.blockId)).toBe(true);
          expect(ann.target.blockId).not.toBe(noteBlockId);
        }
      }
    }
  });
});

describe('Local OCR quote-to-box matching & reading track', () => {
  const sampleOcrPage: OcrPageResult = {
    pageIndex: 0,
    width: 1000,
    height: 1400,
    detectedDirection: 'vertical',
    fullText: 'しかし、思考は回り道である。\n問一　理由を答えよ。',
    lines: [
      {
        text: 'しかし、思考は回り道である。',
        box_2d: [100, 700, 500, 730],
        score: 0.99,
        isVertical: true,
      },
      {
        text: '問一　理由を答えよ。',
        box_2d: [100, 620, 420, 650],
        score: 0.98,
        isVertical: true,
      },
    ],
  };

  it('interpolates exact vertical sub-boxes for substring quotes', () => {
    const hit = matchQuoteToOcrBoxes('しかし', [sampleOcrPage]);
    expect(hit).not.toBeNull();
    expect(hit!.pageIndex).toBe(0);
    expect(hit!.box_2d[0]).toBeGreaterThanOrEqual(100);
    expect(hit!.box_2d[2]).toBeLessThan(260);
    expect(hit!.box_2d[1]).toBe(700);
    expect(hit!.box_2d[3]).toBe(730);
  });

  it('enriches a session with OCR boxes and vertical reading track', () => {
    const session = buildLocalHeuristicSession({
      subjectHint: 'modern_jp',
      rawText: 'しかし、思考は回り道である。\n\n問1 理由を答えよ。',
      pageImages: [{ pageIndex: 0, dataUrl: 'data:image/png;base64,AA==', width: 1000, height: 1400 }],
    });
    const enriched = enrichSessionWithOcrBoxes(session, [sampleOcrPage]);
    expect(enriched.pageImages?.[0].readingTrack).toHaveLength(2);
    expect(buildOcrReadingTrack(sampleOcrPage)[0].direction).toBe('vertical');
    const boxedAnns = enriched.steps.flatMap((s) => s.annotations).filter((a) => Boolean(a.target.box_2d));
    expect(boxedAnns.length).toBeGreaterThan(0);
  });
});

describe('Balanced 2x2 speaker voices normalization', () => {
  it('accepts balanced F1, F2, M1, M2 voices and maps legacy F3 -> F1 seamlessly', () => {
    for (const v of ['F1', 'F2', 'M1', 'M2'] as const) {
      expect(normalizeHfVoice(v)).toBe(v);
    }
    expect(normalizeHfVoice('F3')).toBe('F1');
    expect(normalizeHfVoice('invalid')).toBe('F1');
    expect(DEFAULT_SETTINGS.hfTtsVoice).toBe('F1');
    expect(DEFAULT_SETTINGS.geminiTtsVoice).toBe('Zephyr');
  });
});
