import { DEMO_PACKS } from '@/data/demoExams.ts';
import { buildStepBulletPoints } from '@/lib/stepBullets.ts';
import { pickDecisiveChoicePhrase } from '@shared/choiceMarking.ts';
import { buildLocalHeuristicSession } from '../server/localFallback.ts';
import { describe, expect, it } from 'vitest';

describe('stepBullets & decisive choice phrase extraction', () => {
  it('turns every demo step into concise bullet points distinct from the full spoken monologue', () => {
    for (const pack of Object.values(DEMO_PACKS)) {
      for (const step of pack.steps) {
        const bullets = buildStepBulletPoints(step);
        expect(bullets.length, `${step.id} should have at least 1 bullet`).toBeGreaterThanOrEqual(1);
        for (const b of bullets) {
          expect(b.symbol.length).toBeGreaterThan(0);
          expect(b.text.length).toBeGreaterThan(0);
          // Never dump the entire verbatim spoken monologue into a single bullet!
          expect(b.text).not.toBe(step.monologue);
        }
      }
    }
  });

  it('picks decisive trap/matching clauses inside choices without chopping mid-word', () => {
    // 1. Exact quoted phrase from choice breakdown reason
    expect(
      pickDecisiveChoicePhrase(
        '非効率な手間を完全に廃止するのではなく、検索と読書を同じ割合で併用すべきである。',
        '「同じ割合で併用すべき」は本文未言及。',
        false,
      ),
    ).toBe('同じ割合で併用すべき');

    // 2. Extreme trap pattern when no explicit quote in reason
    const trap = pickDecisiveChoicePhrase(
      '正解へたどり着くこと自体が無意味であり、知識を調べる行為はすべて避けるべきだ。',
      '極端な言い過ぎの罠。',
      false,
    );
    expect(trap).toContain('無意味');
    expect('正解へたどり着くこと自体が無意味であり、知識を調べる行為はすべて避けるべきだ。').toContain(trap);

    // 3. English extreme trap pattern
    const enTrap = pickDecisiveChoicePhrase(
      'Because smartphone screens permanently disable the brain regions needed for memory.',
      'Extreme overstatement.',
      false,
    );
    expect(enTrap).toContain('permanently disable');

    // 4. Clean clause extraction for correct choice (never chops mid-word!)
    const jpCorrect = pickDecisiveChoicePhrase(
      '予定外の知識や想定外の疑問に立ち止まって考え抜く経験を通して、知識が互いに関連づけられ実践的に活かせるようになるから。',
      '本文の論理と一致。',
      true,
    );
    expect(jpCorrect).toBe('知識が互いに関連づけられ実践的に活かせるようになるから');
  });

  it('localFallback produces meaningful, non-arbitrary annotations without mid-word truncation', () => {
    const raw = [
      'テスト読解',
      '',
      '現代社会では、疑問が生じた瞬間に検索して答えを得るのが当たり前になった。',
      '',
      'しかし、重要なのは「正解を素早く得ること」ではなく、寄り道しながら考え抜く過程そのものである。',
      '',
      'なぜなら、偶然の違和感に向き合うことで初めて既存の知識同士が結びつき、応用力が育つからである。',
      '',
      '問1 筆者が「寄り道しながら考え抜く過程」を重視する理由として最も適当なものを次から選べ。',
      '① 検索はすべて不要だから。',
      '② 偶然の違和感に向き合うことで既存の知識が結びつき応用力が育つから。',
      '③ 正解を素早く得ることが最も重要だから。',
      '④ 疑問を放置した方が記憶に残るから。',
    ].join('\n');

    const session = buildLocalHeuristicSession({
      subjectHint: 'modern_jp',
      rawText: raw,
    });

    const blockTextMap = new Map<string, string>();
    for (const b of session.blocks) blockTextMap.set(b.id, b.text);
    for (const q of session.questions) {
      blockTextMap.set(q.id, q.prompt);
      for (const c of q.choices ?? []) blockTextMap.set(c.id, c.text);
    }

    const allAnns = session.steps.flatMap((s) => s.annotations);
    expect(allAnns.length).toBeGreaterThanOrEqual(4);
    for (const ann of allAnns) {
      const q = ann.target.quote ?? '';
      expect(q.length).toBeGreaterThanOrEqual(2);
      const blk = blockTextMap.get(ann.target.blockId ?? '');
      if (blk) {
        expect(blk).toContain(q);
      }
      expect(q).not.toMatch(/\s[A-Za-z]$/);
    }
    const choiceAnns = allAnns.filter((a) => /^q\d+_c\d+$/.test(a.target.blockId ?? ''));
    expect(choiceAnns.length).toBe(4);
    expect(choiceAnns.filter((a) => a.kind === 'check').length).toBe(1);
    expect(choiceAnns.filter((a) => a.kind === 'strike').length).toBe(3);
  });
});
