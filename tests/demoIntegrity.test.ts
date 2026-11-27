import { DEMO_PACKS } from '@/data/demoExams.ts';
import { findQuoteRange } from '@/lib/spanLayout.ts';
import type { Subject } from '@shared/types.ts';
import { describe, expect, it } from 'vitest';

const SUBJECTS: Subject[] = ['modern_jp', 'classical_jp', 'kanbun', 'english'];

describe('DEMO_PACKS integrity', () => {
  for (const subject of SUBJECTS) {
    it(`verifies all anchors, underlines, choices, and kunten tokens resolve cleanly for ${subject}`, () => {
      const pack = DEMO_PACKS[subject];
      const textMap = new Map<string, string>();

      for (const b of pack.blocks) {
        textMap.set(b.id, b.text);
        if (b.underlines) {
          for (const ul of b.underlines) {
            expect(
              findQuoteRange(b.text, ul.quote),
              `${subject} block ${b.id} underline "${ul.quote}" must exist`,
            ).not.toBeNull();
          }
        }
        if (b.kanbunTokens) {
          const joined = b.kanbunTokens.map((t) => t.kanji).join('');
          expect(joined).toBe(b.text);
        }
      }

      for (const q of pack.questions) {
        textMap.set(q.id, q.prompt);
        if (q.choices) {
          for (const c of q.choices) {
            textMap.set(c.id, c.text);
          }
          if (q.correctChoiceId) {
            expect(q.choices.some((c) => c.id === q.correctChoiceId)).toBe(true);
          }
        }
      }

      expect(pack.steps.length).toBeGreaterThanOrEqual(5);

      for (const step of pack.steps) {
        for (const ann of step.annotations) {
          if (ann.target.blockId && ann.target.quote) {
            const blockText = textMap.get(ann.target.blockId);
            expect(
              blockText,
              `${subject} step ${step.stepNumber} ann ${ann.id}: missing block ${ann.target.blockId}`,
            ).toBeDefined();
            expect(
              findQuoteRange(blockText!, ann.target.quote, ann.target.occurrence ?? 0),
              `${subject} step ${step.stepNumber} ann ${ann.id}: quote "${ann.target.quote}" not found in ${ann.target.blockId}`,
            ).not.toBeNull();
          }
          if (ann.toTarget?.blockId && ann.toTarget.quote) {
            const toText = textMap.get(ann.toTarget.blockId);
            expect(toText).toBeDefined();
            expect(
              findQuoteRange(toText!, ann.toTarget.quote, ann.toTarget.occurrence ?? 0),
              `${subject} step ${step.stepNumber} ann ${ann.id}: toTarget quote "${ann.toTarget.quote}" not found in ${ann.toTarget.blockId}`,
            ).not.toBeNull();
          }
        }
      }
    });
  }

  it('targets the conjunctive particle 「に」 immediately after 「たまふ」 in classical_jp (not 「静かに」)', () => {
    const pack = DEMO_PACKS.classical_jp;
    const p1 = pack.blocks.find((b) => b.id === 'p1')!;
    const step2 = pack.steps.find((s) => s.id === 'c_step_2')!;
    const annNi = step2.annotations.find((a) => a.id === 'c_ann_4')!;
    const range = findQuoteRange(p1.text, annNi.target.quote!, annNi.target.occurrence ?? 0)!;
    expect(p1.text.slice(Math.max(0, range.start - 3), range.end)).toBe('たまふに');
  });
});
