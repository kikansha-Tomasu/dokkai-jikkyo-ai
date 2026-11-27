import { createDemoSession } from '@/data/demoExams.ts';
import { answerInDemoTutor, buildSessionTutorContext } from '@/lib/demoTutor.ts';
import { describe, expect, it } from 'vitest';

describe('demoTutor', () => {
  it('answers specific choice elimination questions with exact breakdown and step citation', () => {
    const session = createDemoSession('modern_jp');
    const ans = answerInDemoTutor(session, '問1の③がダメな理由を教えて', 2);

    expect(ans.reply).toContain('問1');
    expect(ans.reply).toContain('③');
    expect(ans.reply).toContain('未言及');
    expect(ans.citedStepNumber).toBe(7);
    expect(ans.followUpSuggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('answers descriptive rubric questions accurately', () => {
    const session = createDemoSession('classical_jp');
    const ans = answerInDemoTutor(session, '問3の記述で満点を取るコツは？', 3);

    expect(ans.reply).toContain('問3');
    expect(ans.reply).toContain('必須要素');
    expect(ans.citedStepNumber).toBe(7);
  });

  it('explains reading aid / translation when asked for kakikudashi or modern Japanese', () => {
    const session = createDemoSession('kanbun');
    const ans = answerInDemoTutor(session, '書き下し文と現代語訳を教えて', 1);

    expect(ans.reply).toContain('書き下し文');
  });

  it('matches passage quotes mentioned directly by the student', () => {
    const session = createDemoSession('modern_jp');
    const ans = answerInDemoTutor(session, '本文の「しかし」に四角をつけるのはなぜ？', 0);

    expect(ans.citedStepNumber).toBe(3);
    expect(ans.reply).toContain('逆接');
  });

  it('serializes full session context cleanly for Gemini multi-turn chat', () => {
    const session = createDemoSession('english');
    const ctx = buildSessionTutorContext(session);

    expect(ctx).toContain('Reading: Why "Productive Boredom" Fuels Deep Creativity');
    expect(ctx).toContain('STEP 1');
    expect(ctx).toContain('Q1');
  });
});
