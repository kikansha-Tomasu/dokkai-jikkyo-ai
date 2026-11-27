import type { Annotation, CommentaryStep } from '@shared/types.ts';

export interface StepBulletItem {
  symbol: string;
  text: string;
}

const CHOICE_CIRCLES = ['①', '②', '③', '④', '⑤', '⑥'];

function choicePrefixFromBlockId(blockId: string | undefined): string {
  if (!blockId) return '';
  const m = blockId.match(/^q(\d+)_c(\d+)$/);
  if (!m) return '';
  const qNum = m[1];
  const cIdx = Number(m[2]) - 1;
  const circle = CHOICE_CIRCLES[cIdx] ?? `(${m[2]})`;
  return `問${qNum}${circle} `;
}

function trimQuote(quote: string | undefined, maxLen = 22): string {
  const clean = (quote ?? '').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen)}…`;
}

function symbolForAnnotation(ann: Annotation): string {
  switch (ann.kind) {
    case 'box':
      return '□';
    case 'double_underline':
      return '═';
    case 'wavy_underline':
      return '〰';
    case 'underline':
      return '―';
    case 'circle':
      return '◯';
    case 'bracket':
      return '〔〕';
    case 'slash':
      return '／';
    case 'check':
      return '○';
    case 'strike':
      return '×';
    case 'callout':
      return '注';
    case 'relation': {
      const sym = (ann.relationSymbol ?? '').trim();
      if (sym.includes('＝') || sym.includes('=')) return '＝';
      return '⇔';
    }
    case 'arrow': {
      const sym = (ann.relationSymbol ?? '').trim();
      if (sym.includes('＝') || sym.includes('=')) return '＝';
      return '→';
    }
    default:
      return '・';
  }
}

function cleanAnnotationLabel(label: string | undefined): string {
  return (label ?? '')
    .replace(/^[×○◎□◯→⇔＝＋\s]+/, '')
    .trim();
}

/**
 * Generates concise, scannable bullet points for the right-hand commentary card
 * so the UI never dumps the verbatim spoken `monologue` script!
 */
export function buildStepBulletPoints(step: CommentaryStep): StepBulletItem[] {
  if (step.bulletPoints && step.bulletPoints.length > 0) {
    return step.bulletPoints.map((line) => ({ symbol: '・', text: line.trim() })).filter((b) => b.text.length > 0);
  }

  const bullets: StepBulletItem[] = [];
  const seenKeys = new Set<string>();

  // Skip a bare `circle` if the exact same (blockId, quote) also has a directed `arrow` in this step
  const arrowFromKeys = new Set(
    step.annotations
      .filter((a) => a.kind === 'arrow' && a.target.blockId && a.target.quote)
      .map((a) => `${a.target.blockId}::${a.target.quote}`),
  );

  for (const ann of step.annotations) {
    const q = trimQuote(ann.target.quote, 20);
    const toQ = trimQuote(ann.toTarget?.quote, 16);
    const key = `${ann.target.blockId ?? ''}::${ann.target.quote ?? ''}`;

    if (ann.kind === 'circle' && arrowFromKeys.has(key)) {
      continue;
    }

    const sym = symbolForAnnotation(ann);
    const lbl = cleanAnnotationLabel(ann.label);
    const choicePref = choicePrefixFromBlockId(ann.target.blockId);

    let text = '';
    if ((ann.kind === 'arrow' || ann.kind === 'relation') && q && toQ) {
      text = `「${q}」${sym}「${toQ}」${lbl ? `（${lbl}）` : ''}`;
    } else if (choicePref && q) {
      text = `${choicePref}「${q}」${lbl ? `：${lbl}` : ann.kind === 'check' ? '：根拠と一致' : '：本文とズレ'}`;
    } else if (q) {
      text = `「${q}」${lbl ? `：${lbl}` : ''}`;
    } else if (lbl) {
      text = lbl;
    }

    if (text && !seenKeys.has(text)) {
      seenKeys.add(text);
      bullets.push({ symbol: sym, text });
    }
  }

  // For review steps or steps with few annotations, add concise structural takeaways from techniqueRule
  const rule = (step.techniqueRule ?? '').trim();
  if (rule) {
    if (bullets.length === 0) {
      // Split rule into short readable bullet points
      const parts = rule
        .split(/[。！？]/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 4);
      for (const p of parts.slice(0, 3)) {
        bullets.push({ symbol: '★', text: p });
      }
    } else if (bullets.length <= 4) {
      const compactRule = rule.split('。')[0]?.trim() || rule;
      bullets.push({
        symbol: '★',
        text: compactRule.length > 52 ? `${compactRule.slice(0, 50)}…` : compactRule,
      });
    }
  }

  if (bullets.length === 0) {
    bullets.push({ symbol: '・', text: step.title });
  }

  return bullets;
}
