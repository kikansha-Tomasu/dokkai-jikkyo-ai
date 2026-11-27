import { DEMO_PACKS } from '@/data/demoExams.ts';
import { SUBJECT_META } from '@shared/techniques.ts';
import type {
  AnnotationTarget,
  Box2D,
  ExamSession,
  PageImageData,
  ReadingTrackSegment,
  Subject,
} from '@shared/types.ts';

interface DrawnSpanRecord {
  blockId: string;
  text: string;
  /** Exact character bounding boxes in canvas pixels: [x, y, w, h] */
  charRects: Array<{ x: number; y: number; w: number; h: number }>;
}

/**
 * Renders a crisp, realistic university entrance exam sheet PNG onto an offscreen canvas
 * AND records exact glyph-level bounding boxes so that Image Overlay Live Commentary
 * works with laser-accurate `box_2d` annotations for all 4 subjects out-of-the-box!
 */
export function createSampleExamImageSession(subject: Subject): ExamSession {
  const pack = DEMO_PACKS[subject];
  const width = 1040;
  const height = 1480;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  if (!ctx) {
    return {
      id: `demo_img_${subject}_${Date.now()}`,
      createdAt: new Date().toISOString(),
      source: 'demo',
      subject,
      difficulty: pack.difficulty,
      title: `${pack.title}（原稿画像オーバーレイ体験）`,
      subtitle: pack.subtitle,
      writingDirection: pack.writingDirection,
      blocks: pack.blocks,
      questions: pack.questions,
      steps: pack.steps,
      readingMap: pack.readingMap,
      usedModel: 'デモ教材（画像オーバーレイ）',
    };
  }

  // Warm exam paper background + subtle printed border
  ctx.fillStyle = '#FDFBF7';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#2B2F36';
  ctx.lineWidth = 2;
  ctx.strokeRect(36, 36, width - 72, height - 72);
  ctx.lineWidth = 0.8;
  ctx.strokeRect(42, 42, width - 84, height - 84);

  // Header band
  ctx.fillStyle = '#1C1E21';
  ctx.font = 'bold 20px "Shippori Mincho", "Yu Mincho", serif';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `2026年度 大学入試対策 模擬試験問題 【${SUBJECT_META[subject].name}】`,
    64,
    60,
  );
  ctx.font = '14px "Noto Sans JP", sans-serif';
  ctx.fillStyle = '#525866';
  ctx.fillText(pack.title, 64, 90);

  // Divider line
  ctx.strokeStyle = '#9CA3AF';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(60, 118);
  ctx.lineTo(width - 60, 118);
  ctx.stroke();

  const records = new Map<string, DrawnSpanRecord>();

  if (subject === 'english') {
    drawHorizontalExamSheet(ctx, width, pack, records);
  } else {
    drawVerticalJapaneseExamSheet(ctx, width, pack, records);
  }

  const readingTrack = buildNormalizedReadingTrack(records, subject, width, height);

  const pageImage: PageImageData = {
    pageIndex: 0,
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
    label: `サンプル試験用紙_${SUBJECT_META[subject].name}.png`,
    readingTrack,
  };

  // Enrich every annotation target & toTarget with exact per-column/per-line normalized boxes_2d
  // AND union box_2d from direct canvas glyph measurements (zero interpolation drift!)
  const enrichTarget = (t?: AnnotationTarget): AnnotationTarget | undefined => {
    if (!t) return undefined;
    if (t.blockId && t.quote) {
      const isVerticalBlock = subject !== 'english' && !t.blockId.startsWith('q');
      const measured = measureQuoteBoxes2D(
        records,
        t.blockId,
        t.quote,
        t.occurrence ?? 0,
        width,
        height,
        isVerticalBlock,
      );
      if (measured) {
        return {
          ...t,
          pageIndex: 0,
          box_2d: measured.unionBox,
          boxes_2d: measured.boxes,
        };
      }
    }
    return t;
  };

  const enrichedSteps = pack.steps.map((step) => ({
    ...step,
    annotations: step.annotations.map((ann) => ({
      ...ann,
      target: enrichTarget(ann.target) ?? ann.target,
      toTarget: enrichTarget(ann.toTarget),
    })),
  }));

  return {
    id: `sample_img_${subject}_${Date.now()}`,
    createdAt: new Date().toISOString(),
    source: 'demo',
    subject,
    difficulty: pack.difficulty,
    title: `${pack.title}（問題用紙画像）`,
    subtitle: `${pack.subtitle} — 画像オーバーレイ実況`,
    writingDirection: pack.writingDirection,
    targetMinutes: pack.targetMinutes,
    pageImages: [pageImage],
    blocks: pack.blocks,
    questions: pack.questions,
    steps: enrichedSteps,
    readingMap: pack.readingMap,
    usedModel: 'デモ教材（画像オーバーレイ体験）',
  };
}

const VERTICAL_ROTATE_90_CHARS = new Set([
  '「',
  '」',
  '『',
  '』',
  '（',
  '）',
  '(',
  ')',
  '［',
  '］',
  '[',
  ']',
  '｛',
  '｝',
  '〈',
  '〉',
  '《',
  '》',
  '【',
  '】',
  'ー',
  '―',
  '—',
  '‐',
  '－',
  '-',
  '〜',
  '～',
  '…',
  '‥',
  '＝',
  '⇔',
  '→',
  '←',
]);

const VERTICAL_PUNCT_TOP_RIGHT = new Set(['、', '。', '，', '．']);

const VERTICAL_SMALL_KANA = new Set([
  'ぁ',
  'ぃ',
  'ぅ',
  'ぇ',
  'ぉ',
  'っ',
  'ゃ',
  'ゅ',
  'ょ',
  'ゎ',
  'ァ',
  'ィ',
  'ゥ',
  'ェ',
  'ォ',
  'ッ',
  'ャ',
  'ュ',
  'ョ',
  'ヮ',
]);

// JIS X 4051 kinsoku sets:
// Characters prohibited at the start of a vertical column (hang cleanly at bottom of previous column)
const KINSOKU_NO_START = new Set([
  '、',
  '。',
  '，',
  '．',
  '」',
  '』',
  '）',
  '］',
  '｝',
  '】',
  '〉',
  '》',
]);
// Characters prohibited at the very end of a vertical column (wrap to next column with following char)
const KINSOKU_NO_END = new Set(['「', '『', '（', '［', '｛', '【', '〈', '《']);

/**
 * Draws a single character in authentic Japanese vertical typography (JIS X 4051):
 * - Brackets (`「」『』（）`), long vowel marks (`ー`), dashes, and leaders rotate +90deg clockwise.
 * - Punctuation (`、`, `。`) is positioned in the upper-right quadrant of the character cell
 *   using real ink-bounds measurement so it works accurately across all Mincho fonts/OSes.
 * - Small kana (`っ`, `ゃ`, `ゅ`, `ょ`, etc.) shift slightly to the upper-right.
 */
function drawVerticalGlyph(
  ctx: CanvasRenderingContext2D,
  ch: string,
  colX: number,
  y: number,
  charSize: number,
): void {
  const cx = colX + charSize / 2;
  const cy = y + charSize / 2;

  if (VERTICAL_ROTATE_90_CHARS.has(ch)) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(Math.PI / 2);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
    return;
  }

  if (VERTICAL_PUNCT_TOP_RIGHT.has(ch)) {
    const m = ctx.measureText(ch);
    const left = m.actualBoundingBoxLeft ?? charSize * 0.35;
    const right = m.actualBoundingBoxRight ?? 0;
    const ascent = m.actualBoundingBoxAscent ?? 0;
    const descent = m.actualBoundingBoxDescent ?? charSize * 0.35;
    // Current ink center relative to (0, 0) under center/middle alignment
    const inkOffsetX = (right - left) / 2;
    const inkOffsetY = (descent - ascent) / 2;
    // Target ink center: upper-right quadrant of the character cell
    const targetX = colX + charSize * 0.78;
    const targetY = y + charSize * 0.24;
    ctx.fillText(ch, targetX - inkOffsetX, targetY - inkOffsetY);
    return;
  }

  if (VERTICAL_SMALL_KANA.has(ch)) {
    ctx.fillText(ch, cx + charSize * 0.09, cy - charSize * 0.07);
    return;
  }

  ctx.fillText(ch, cx, cy);
}

function drawVerticalJapaneseExamSheet(
  ctx: CanvasRenderingContext2D,
  width: number,
  pack: (typeof DEMO_PACKS)[Subject],
  records: Map<string, DrawnSpanRecord>,
): void {
  // Top half (y: 148..716): Passage printed in authentic right-to-left vertical columns
  // with generous column spacing so pencil marks never touch adjacent columns!
  const topY = 148;
  const bottomY = 716;
  const charSize = 20;
  const stepY = 23;

  // Estimate column count so spacing stays airy (42px) while always fitting inside margins
  const firstColCap = Math.max(1, Math.floor((bottomY - (topY + 22)) / stepY));
  const fullColCap = Math.max(1, Math.floor((bottomY - topY) / stepY));
  let totalCols = 0;
  for (const block of pack.blocks) {
    const rem = Math.max(0, block.text.length - firstColCap);
    totalCols += 1 + Math.ceil(rem / fullColCap) + 1;
  }
  const paraGaps = Math.max(0, pack.blocks.length - 1) * 12;
  const usableWidth = width - 160;
  const colStepX = Math.max(
    36,
    Math.min(44, Math.floor((usableWidth - paraGaps) / Math.max(1, totalCols))),
  );
  let colX = width - 86;

  for (const block of pack.blocks) {
    // Paragraph label at top of first column
    if (block.label) {
      ctx.save();
      ctx.fillStyle = '#6B7280';
      ctx.font = 'bold 13px "Noto Sans JP", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(block.label, colX + charSize / 2, topY - 4);
      ctx.restore();
    }

    const charRects: Array<{ x: number; y: number; w: number; h: number }> = [];
    let y = topY + 22; // Japanese paragraph indent

    ctx.save();
    ctx.fillStyle = '#1A1C1F';
    ctx.font = `${charSize}px "Shippori Mincho", "Yu Mincho", "MS Mincho", serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const hangBottomY = bottomY + stepY - 2; // Up to 1 hanging punctuation cell (divider sits at y=744)
    for (let i = 0; i < block.text.length; i++) {
      const ch = block.text[i];
      const wouldExceed = y + stepY > bottomY;
      // JIS X 4051 kinsoku:
      // 1) Never leave an opening bracket alone at the very bottom of a column
      if (!wouldExceed && KINSOKU_NO_END.has(ch) && y + stepY * 2 > bottomY) {
        colX -= colStepX;
        y = topY;
      } else if (wouldExceed) {
        // 2) Allow closing punctuation/brackets to hang cleanly at bottom of the column instead of starting the next column
        if (KINSOKU_NO_START.has(ch) && y + charSize <= hangBottomY) {
          // keep in current column (ぶら下げ組)
        } else {
          colX -= colStepX;
          y = topY;
        }
      }
      drawVerticalGlyph(ctx, ch, colX, y, charSize);
      charRects.push({ x: colX, y, w: charSize, h: charSize });
      y += stepY;
    }
    ctx.restore();

    records.set(block.id, { blockId: block.id, text: block.text, charRects });

    // Pre-printed exam underlines (傍線部) on right side of column
    if (block.underlines) {
      for (const ul of block.underlines) {
        const idx = block.text.indexOf(ul.quote);
        if (idx >= 0) {
          const slice = charRects.slice(idx, idx + ul.quote.length);
          drawExamPreUnderlineVertical(ctx, slice, ul.label);
        }
      }
    }

    colX -= colStepX + 12;
  }

  // Horizontal separator between passage and questions
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(60, 744);
  ctx.lineTo(width - 60, 744);
  ctx.stroke();

  // Bottom half (y: 760..1435): Questions & choices with generous line spacing
  // so underlines / double-underlines / × / ◎ never collide with the next choice!
  ctx.save();
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 16px "Noto Sans JP", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('【設問】', 64, 758);
  ctx.restore();

  let curY = 792;
  const maxX = width - 72;

  for (const q of pack.questions) {
    const promptLine = `${q.numberLabel}  ${q.prompt}`;
    curY = drawWrappedHorizontalText(
      ctx,
      q.id,
      q.prompt,
      `${q.numberLabel}  `,
      68,
      curY,
      maxX,
      14.5,
      27,
      true,
      records,
    );
    curY += 3;

    if (q.choices) {
      for (const c of q.choices) {
        curY = drawWrappedHorizontalText(
          ctx,
          c.id,
          c.text,
          `  ${c.label} `,
          84,
          curY,
          maxX,
          13.5,
          30,
          false,
          records,
        );
      }
    } else if (promptLine) {
      // Answer box line for descriptive question
      ctx.strokeStyle = '#94A3B8';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(86, curY + 6, maxX - 96, 28);
      ctx.setLineDash([]);
      curY += 42;
    }
    curY += 14;
  }
}

function drawHorizontalExamSheet(
  ctx: CanvasRenderingContext2D,
  width: number,
  pack: (typeof DEMO_PACKS)[Subject],
  records: Map<string, DrawnSpanRecord>,
): void {
  let curY = 142;
  const leftX = 68;
  const maxX = width - 68;

  for (const block of pack.blocks) {
    curY = drawWrappedHorizontalText(
      ctx,
      block.id,
      block.text,
      block.label ? `${block.label}  ` : '',
      leftX,
      curY,
      maxX,
      15.5,
      32,
      false,
      records,
      '"Source Serif 4", Georgia, serif',
    );

    // Pre-printed underlines
    const rec = records.get(block.id);
    if (rec && block.underlines) {
      for (const ul of block.underlines) {
        const idx = block.text.indexOf(ul.quote);
        if (idx >= 0) {
          const slice = rec.charRects.slice(idx, idx + ul.quote.length);
          drawExamPreUnderlineHorizontal(ctx, slice, ul.label);
        }
      }
    }
    curY += 16;
  }

  // Separator
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(60, curY);
  ctx.lineTo(width - 60, curY);
  ctx.stroke();
  curY += 18;

  ctx.save();
  ctx.fillStyle = '#334155';
  ctx.font = 'bold 16px "Inter", "Noto Sans JP", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('Questions', leftX, curY);
  ctx.restore();
  curY += 30;

  for (const q of pack.questions) {
    curY = drawWrappedHorizontalText(
      ctx,
      q.id,
      q.prompt,
      `${q.numberLabel}. `,
      leftX,
      curY,
      maxX,
      14,
      27,
      true,
      records,
    );
    curY += 3;
    if (q.choices) {
      for (const c of q.choices) {
        curY = drawWrappedHorizontalText(
          ctx,
          c.id,
          c.text,
          `  ${c.label} `,
          leftX + 16,
          curY,
          maxX,
          13.5,
          30,
          false,
          records,
        );
      }
    } else {
      ctx.strokeStyle = '#94A3B8';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(leftX + 16, curY + 6, maxX - leftX - 24, 28);
      ctx.setLineDash([]);
      curY += 42;
    }
    curY += 14;
  }
}

function drawWrappedHorizontalText(
  ctx: CanvasRenderingContext2D,
  blockId: string,
  text: string,
  prefix: string,
  startX: number,
  startY: number,
  maxX: number,
  fontSize: number,
  lineHeight: number,
  bold: boolean,
  records: Map<string, DrawnSpanRecord>,
  fontFamily = '"Noto Sans JP", "Inter", sans-serif',
): number {
  ctx.save();
  ctx.fillStyle = '#1A1C1F';
  ctx.font = `${bold ? 'bold ' : ''}${fontSize}px ${fontFamily}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';

  // Measure real font ascent/descent so recorded boxes hug exact painted glyphs across all OS/fonts
  const sampleMetrics = ctx.measureText('あAgjpqy');
  const ascent =
    typeof sampleMetrics.fontBoundingBoxAscent === 'number' && sampleMetrics.fontBoundingBoxAscent > 0
      ? sampleMetrics.fontBoundingBoxAscent
      : fontSize * 0.88;
  const descent =
    typeof sampleMetrics.fontBoundingBoxDescent === 'number' && sampleMetrics.fontBoundingBoxDescent > 0
      ? sampleMetrics.fontBoundingBoxDescent
      : fontSize * 0.22;
  const glyphBoxTopOffset = Math.max(0, ascent - fontSize * 0.94);
  const glyphBoxHeight = Math.max(fontSize * 1.04, Math.min(fontSize * 1.22, ascent - glyphBoxTopOffset + descent));

  let x = startX;
  let y = startY;

  if (prefix) {
    ctx.fillStyle = '#334155';
    ctx.fillText(prefix, x, y + ascent);
    x += ctx.measureText(prefix).width;
    ctx.fillStyle = '#1A1C1F';
  }

  const charRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const isLatin = /^[ -~]+$/.test(text.slice(0, 20));

  if (isLatin) {
    // Word-boundary wrapping for clean English typography while preserving exact per-char rects
    let idx = 0;
    while (idx < text.length) {
      let nextIdx = idx + 1;
      if (text[idx] !== ' ') {
        while (nextIdx < text.length && text[nextIdx] !== ' ') nextIdx++;
      }
      const token = text.slice(idx, nextIdx);
      const tokenWidth = ctx.measureText(token).width;
      if (x + tokenWidth > maxX && x > startX + 20 && token.trim()) {
        x = startX;
        y += lineHeight;
      }
      for (let k = 0; k < token.length; k++) {
        const ch = token[k];
        const w = ctx.measureText(ch).width;
        ctx.fillText(ch, x, y + ascent);
        charRects.push({
          x,
          y: y + glyphBoxTopOffset,
          w: Math.max(1, w),
          h: glyphBoxHeight,
        });
        x += w;
      }
      idx = nextIdx;
    }
  } else {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const w = ctx.measureText(ch).width;
      if (x + w > maxX) {
        x = startX;
        y += lineHeight;
      }
      ctx.fillText(ch, x, y + ascent);
      charRects.push({
        x,
        y: y + glyphBoxTopOffset,
        w: Math.max(1, w),
        h: glyphBoxHeight,
      });
      x += w;
    }
  }

  ctx.restore();
  records.set(blockId, { blockId, text, charRects });
  return y + lineHeight;
}

function drawExamPreUnderlineVertical(
  ctx: CanvasRenderingContext2D,
  slice: Array<{ x: number; y: number; w: number; h: number }>,
  label: string,
): void {
  if (slice.length === 0) return;
  ctx.save();
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.25;
  // Group by column x
  const groups = new Map<number, Array<{ x: number; y: number; w: number; h: number }>>();
  for (const r of slice) {
    const key = Math.round(r.x);
    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
  }
  let labeled = false;
  for (const [, rects] of groups) {
    const first = rects[0];
    const last = rects[rects.length - 1];
    const lineX = first.x + first.w + 2.2;
    ctx.beginPath();
    ctx.moveTo(lineX, first.y);
    ctx.lineTo(lineX, last.y + last.h);
    ctx.stroke();
    if (!labeled) {
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 11px "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, lineX + 3, first.y - 2);
      labeled = true;
    }
  }
  ctx.restore();
}

function drawExamPreUnderlineHorizontal(
  ctx: CanvasRenderingContext2D,
  slice: Array<{ x: number; y: number; w: number; h: number }>,
  label: string,
): void {
  if (slice.length === 0) return;
  ctx.save();
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.25;
  const groups = new Map<number, Array<{ x: number; y: number; w: number; h: number }>>();
  for (const r of slice) {
    const key = Math.round(r.y);
    const arr = groups.get(key) ?? [];
    arr.push(r);
    groups.set(key, arr);
  }
  let labeled = false;
  for (const [, rects] of groups) {
    const first = rects[0];
    const last = rects[rects.length - 1];
    const lineY = first.y + first.h + 1.5;
    ctx.beginPath();
    ctx.moveTo(first.x, lineY);
    ctx.lineTo(last.x + last.w, lineY);
    ctx.stroke();
    if (!labeled) {
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 11px "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, first.x - 2, lineY + 2);
      labeled = true;
    }
  }
  ctx.restore();
}

function toNormalizedBox(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  width: number,
  height: number,
): Box2D {
  const norm = (v: number, denom: number) =>
    Math.max(0, Math.min(1000, Math.round((v / denom) * 10000) / 10));
  return [
    norm(minY, height),
    norm(minX, width),
    norm(maxY, height),
    norm(maxX, width),
  ];
}

function measureQuoteBoxes2D(
  records: Map<string, DrawnSpanRecord>,
  blockId: string,
  quote: string,
  occurrence: number,
  width: number,
  height: number,
  isVertical: boolean,
): { unionBox: Box2D; boxes: Box2D[] } | null {
  const rec = records.get(blockId);
  if (!rec) return null;

  let pos = -1;
  let search = 0;
  for (let i = 0; i <= occurrence; i++) {
    const found = rec.text.indexOf(quote, search);
    if (found === -1) break;
    pos = found;
    search = found + 1;
  }
  if (pos === -1) pos = rec.text.indexOf(quote);
  if (pos === -1) return null;

  const slice = rec.charRects.slice(pos, pos + quote.length);
  if (slice.length === 0) return null;

  // Group characters into exact painted column/line segments preserving reading order
  const groups: Array<Array<{ x: number; y: number; w: number; h: number }>> = [];
  for (const r of slice) {
    const prevGroup = groups[groups.length - 1];
    if (!prevGroup) {
      groups.push([r]);
      continue;
    }
    const prev = prevGroup[prevGroup.length - 1];
    const sameTrack = isVertical ? Math.abs(r.x - prev.x) <= 6 : Math.abs(r.y - prev.y) <= 6;
    if (sameTrack) {
      prevGroup.push(r);
    } else {
      groups.push([r]);
    }
  }

  let uMinX = Infinity;
  let uMinY = Infinity;
  let uMaxX = -Infinity;
  let uMaxY = -Infinity;
  const boxes: Box2D[] = [];

  for (const grp of groups) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of grp) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w);
      maxY = Math.max(maxY, r.y + r.h);
    }
    uMinX = Math.min(uMinX, minX);
    uMinY = Math.min(uMinY, minY);
    uMaxX = Math.max(uMaxX, maxX);
    uMaxY = Math.max(uMaxY, maxY);
    boxes.push(toNormalizedBox(minX, minY, maxX, maxY, width, height));
  }

  return {
    unionBox: toNormalizedBox(uMinX, uMinY, uMaxX, uMaxY, width, height),
    boxes,
  };
}

/**
 * Extracts exact column-by-column (vertical) or line-by-line (horizontal) reading segments
 * from measured glyph boxes so the AI Eye glides smoothly along every single line of text!
 */
function buildNormalizedReadingTrack(
  records: Map<string, DrawnSpanRecord>,
  subject: Subject,
  width: number,
  height: number,
): ReadingTrackSegment[] {
  const segments: ReadingTrackSegment[] = [];

  for (const [blockId, rec] of records) {
    if (rec.charRects.length === 0) continue;
    const isVerticalBlock = subject !== 'english' && !blockId.startsWith('q');

    let segStart = 0;
    for (let i = 1; i <= rec.charRects.length; i++) {
      const prev = rec.charRects[i - 1];
      const cur = rec.charRects[i];
      const lineBreak =
        !cur ||
        (isVerticalBlock
          ? Math.abs(cur.x - prev.x) > 10
          : Math.abs(cur.y - prev.y) > 10);

      if (lineBreak) {
        const first = rec.charRects[segStart];
        const last = rec.charRects[i - 1];
        if (isVerticalBlock) {
          const cx = ((first.x + first.w / 2) / width) * 1000;
          segments.push({
            blockId,
            startChar: segStart,
            endChar: i,
            x1: cx,
            y1: (first.y / height) * 1000,
            x2: cx,
            y2: ((last.y + last.h) / height) * 1000,
            direction: 'vertical',
          });
        } else {
          const cy = ((first.y + first.h / 2) / height) * 1000;
          segments.push({
            blockId,
            startChar: segStart,
            endChar: i,
            x1: (first.x / width) * 1000,
            y1: cy,
            x2: ((last.x + last.w) / width) * 1000,
            y2: cy,
            direction: 'horizontal',
          });
        }
        segStart = i;
      }
    }
  }

  return segments;
}
