import { buildAuthenticExamDraft } from '../shared/authenticExamBank.ts';
import {
  ensureAllChoicesMarked,
  pickDecisiveChoicePhrase,
} from '../shared/choiceMarking.ts';
import { SUBJECT_META } from '../shared/techniques.ts';
import type {
  Annotation,
  CommentaryStep,
  DifficultyLevel,
  ExamQuestion,
  ExamSession,
  GeneratedExamDraft,
  PageImageData,
  PassageBlock,
  QuestionChoice,
  QuestionFormatPreference,
  QuestionGrade,
  ReadingMap,
  Subject,
} from '../shared/types.ts';

/**
 * Deterministic, zero-API-key structural analyzer & fallback engine.
 * Always parses the user's ACTUAL pasted text or OCR-extracted exam text
 * (never silently substituting an unrelated canned demo passage).
 */
export function detectSubjectFromText(text: string, hint: Subject | 'auto'): Subject {
  if (hint !== 'auto') return hint;
  const trimmed = text.trim();
  if (!trimmed) return 'modern_jp';

  const asciiLetters = (trimmed.match(/[A-Za-z]/g) ?? []).length;
  const jpChars = (trimmed.match(/[\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FFF]/g) ?? []).length;
  if (asciiLetters > jpChars * 1.4 && asciiLetters >= 40) {
    return 'english';
  }

  // Kanbun markers (kaeriten, high Kanji density with classical Chinese function chars)
  const kanjiCount = (trimmed.match(/[\u4E00-\u9FFF]/g) ?? []).length;
  const kanaCount = (trimmed.match(/[\u3040-\u309F\u30A0-\u30FF]/g) ?? []).length;
  const hasKanbunMarkers = /[レ一二三上下甲乙]|曰く|豈|不亦|所以|雖|於是|故に/.test(trimmed);
  if ((kanjiCount > 20 && kanaCount < kanjiCount * 0.25) || (hasKanbunMarkers && kanjiCount > kanaCount * 1.2)) {
    return 'kanbun';
  }

  // Classical Japanese markers (exclude expressions common in modern Japanese essays like standalone こそ)
  const classicalHits = (
    trimmed.match(
      /たまふ|給ふ|たまひ|給ひ|侍り|けり|ぬべし|なむ|いと|あはれ|をかし|聞え|聞こえ|御覧|おほし|思し|まゐり|なりけり|ざりけり|べからず|候ふ|たまへり|まほし|めり/g,
    ) ?? []
  ).length;
  if (classicalHits >= 2) {
    return 'classical_jp';
  }

  return 'modern_jp';
}

interface ParsedInputExam {
  title: string;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
}

export function parseRawExamText(rawText: string, subject: Subject): ParsedInputExam {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  const lines = normalized.split('\n').map((l) => l.trim());

  // Split passage lines from question section
  const questionStartRe = /^(?:【設問】|設問|Questions?\b|問\s*[1-9１-９一二三四五]|Q\s*[1-9]|第[1-9１-９]問|\([1-9]\)\s*傍線|〔問)/i;
  let splitIdx = lines.findIndex((l, idx) => idx > 0 && questionStartRe.test(l));
  if (splitIdx === -1) {
    splitIdx = lines.length;
  }

  const passageLines = lines.slice(0, splitIdx);
  const questionLines = lines.slice(splitIdx).filter(Boolean);

  // Build paragraph blocks from passageLines (preserving blank-line paragraph boundaries)
  const blocks: PassageBlock[] = [];
  const rawParagraphs = passageLines
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, subject === 'english' ? ' ' : '').trim())
    .filter(Boolean);

  let title = `${SUBJECT_META[subject].name} 読解実況`;
  let paraList = rawParagraphs;

  // If the first paragraph is very short (like a title), extract it as title
  if (paraList.length >= 2 && paraList[0].length <= 42 && !/[。.!?]$/.test(paraList[0])) {
    title = paraList[0];
    paraList = paraList.slice(1);
  }

  // If only 1 long paragraph, split into natural chunks by sentence boundaries for clearer layout
  if (paraList.length === 1 && paraList[0].length > (subject === 'english' ? 420 : 240)) {
    const splitSentences =
      subject === 'english'
        ? paraList[0].split(/(?<=[.!?])\s+/)
        : paraList[0].split(/(?<=[。！？])/);
    const grouped: string[] = [];
    let buf = '';
    const limit = subject === 'english' ? 360 : 190;
    for (const s of splitSentences) {
      if (buf && buf.length + s.length > limit) {
        grouped.push(buf.trim());
        buf = s;
      } else {
        buf = buf ? (subject === 'english' ? `${buf} ${s}` : `${buf}${s}`) : s;
      }
    }
    if (buf.trim()) grouped.push(buf.trim());
    if (grouped.length >= 2) paraList = grouped;
  }

  const jpNums = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
  paraList.slice(0, 10).forEach((text, idx) => {
    blocks.push({
      id: `p${idx + 1}`,
      label: subject === 'english' ? `P${idx + 1}` : jpNums[idx] ?? `${idx + 1}`,
      text,
    });
  });

  if (blocks.length === 0) {
    blocks.push({
      id: 'p1',
      label: subject === 'english' ? 'P1' : '一',
      text: normalized || '入力テキストが空です。',
    });
  }

  // Parse questions & choices if present
  const questions = parseQuestionsFromLines(questionLines);
  if (questions.length === 0) {
    questions.push({
      id: 'q1',
      numberLabel: '問1',
      type: 'descriptive',
      prompt: 'この文章の筆者の中心的な主張・要旨を、論理展開を踏まえて簡潔に説明せよ。',
      points: 100,
      modelAnswer: blocks[blocks.length - 1]?.text.slice(0, 110) || blocks[0].text.slice(0, 110),
      explanationSummary: '逆接や結論マーカーの直後にある抽象文を軸に、具体例との対応を整理してまとめます。',
    });
  }

  return { title, blocks, questions };
}

function parseQuestionsFromLines(lines: string[]): ExamQuestion[] {
  const questions: ExamQuestion[] = [];
  const qHeaderRe = /^(?:問\s*([1-9１-９一二三四五])|Q\s*([1-9])\.?|第([1-9１-９])問)\s*(.*)$/i;
  const choiceRe = /^([①②③④⑤⑥]|[1-5１-５][.)．]|[A-E][.)]|ア|イ|ウ|エ|オ)\s*(.+)$/;

  let curQ: {
    label: string;
    promptParts: string[];
    choices: QuestionChoice[];
  } | null = null;

  const flush = () => {
    if (!curQ) return;
    const qId = `q${questions.length + 1}`;
    const isChoice = curQ.choices.length >= 2;
    const choices = isChoice
      ? curQ.choices.map((c, idx) => ({
          id: `${qId}_c${idx + 1}`,
          label: c.label,
          text: c.text,
        }))
      : undefined;

    questions.push({
      id: qId,
      numberLabel: curQ.label,
      type: isChoice ? 'choice' : 'descriptive',
      prompt: curQ.promptParts.join(' ').trim() || `${curQ.label}に答えよ。`,
      points: 0,
      choices,
      correctChoiceId: choices?.[0]?.id,
      modelAnswer: choices?.[0]?.label ?? '本文の根拠表現を踏まえて要点をまとめる。',
      explanationSummary: '本文の論理マーカー・言い換え箇所と設問条件を照合して根拠を確定します。',
    });
    curQ = null;
  };

  for (const line of lines) {
    if (/^(?:【設問】|設問|Questions?)$/i.test(line)) continue;
    const qm = line.match(qHeaderRe);
    if (qm) {
      flush();
      const num = qm[1] || qm[2] || qm[3] || String(questions.length + 1);
      curQ = {
        label: `問${num}`,
        promptParts: qm[4] ? [qm[4].trim()] : [],
        choices: [],
      };
      continue;
    }

    const cm = line.match(choiceRe);
    if (cm && curQ) {
      curQ.choices.push({
        id: '',
        label: cm[1],
        text: cm[2].trim(),
      });
      continue;
    }

    if (curQ) {
      curQ.promptParts.push(line);
    }
  }
  flush();

  if (questions.length > 0) {
    const basePts = Math.floor(100 / questions.length);
    questions.forEach((q, idx) => {
      q.points = idx === questions.length - 1 ? 100 - basePts * (questions.length - 1) : basePts;
    });
  }

  return questions;
}

interface MarkerPattern {
  re: RegExp;
  kind: Annotation['kind'];
  color: Annotation['color'];
  category: Annotation['category'];
  label: string;
  tag: string;
  rule: string;
  explain: (match: string) => string;
}

const MARKERS_BY_SUBJECT: Record<Subject, MarkerPattern[]> = {
  modern_jp: [
    {
      re: /しかし|だが|けれども|ところが|一方で|むしろ|にもかかわらず/,
      kind: 'box',
      color: 'emerald',
      category: 'logic',
      label: '逆接・転換',
      tag: '逆接マーカー',
      rule: '「しかし・むしろ・一方で」の直後に筆者の本音・対比軸が来る。',
      explain: (m) => `おっ、ここに逆接・転換のサイン「${m}」が出ました！四角で囲んで、ここから後ろに来る筆者の本音にギアを上げましょう。`,
    },
    {
      re: /つまり|すなわち|要するに|このように|したがって|だからこそ|ほかならない/,
      kind: 'box',
      color: 'crimson',
      category: 'logic',
      label: '結論・要約',
      tag: '結論マーカー',
      rule: '「つまり・すなわち・したがって」の後ろは言い換え・結論の最重要文。',
      explain: (m) => `まとめのサイン「${m}」を発見！直後の文は筆者の主張をギュッと凝縮した核心パートなので、しっかりマークします。`,
    },
    {
      re: /なぜなら|というのも|そのため|なぜならば/,
      kind: 'box',
      color: 'amber',
      category: 'logic',
      label: '理由・因果',
      tag: '因果マーカー',
      rule: '「なぜなら・そのため」は理由説明問題の直接の根拠になる。',
      explain: (m) => `因果の目印「${m}」をチェック！理由を問う設問が来たら、ここがそのまま根拠の出発点になります。`,
    },
    {
      re: /このような|こうした|その意味で|この意味において|それゆえ|これに対して/,
      kind: 'circle',
      color: 'amber',
      category: 'reference',
      label: '指示語',
      tag: '指示語追跡',
      rule: '指示語を見つけたら丸で囲み、直前の具体内容と必ずイコールで結ぶ。',
      explain: (m) => `指示語「${m}」を丸で囲みます。必ず直前の文脈に立ち返って、具体的に何を指しているか確定させてから先へ進みましょう。`,
    },
  ],
  classical_jp: [
    {
      re: /たまふ|給ふ|たまひ|給ひ|たまへ|給へ|おほし|思し|御覧|仰せ|のたまふ/,
      kind: 'wavy_underline',
      color: 'plum',
      category: 'grammar',
      label: '尊敬→主語↑',
      tag: '敬語から主語特定',
      rule: '尊敬語を見たら波線を引き、「動作主＝身分の高い人物」と即座に主語を確定する。',
      explain: (m) => `尊敬語「${m}」に波線！動作の主語は身分の高い人物です。省略された主語を見失わないための最大のヒントになります。`,
    },
    {
      re: /奉り|たてまつり|申し|聞え|聞こえ|まゐり|参り|侍り|候ふ/,
      kind: 'wavy_underline',
      color: 'cobalt',
      category: 'grammar',
      label: '謙譲・丁寧',
      tag: '敬意の方向',
      rule: '謙譲語は「受け手（目的語）への敬意」なので、主語と対象の上下関係が一発で分かる。',
      explain: (m) => `謙譲・丁寧表現「${m}」をチェック！敬意の矢印の向きから、誰から誰への動作・会話なのかを正確に押さえましょう。`,
    },
    {
      re: /けれど|ども|ものを|ながら|ばこそ|なむ|こそ/,
      kind: 'box',
      color: 'emerald',
      category: 'grammar',
      label: '接続・係り結び',
      tag: '古文文法マーカー',
      rule: '接続助詞「を・に・ば・ど」や係り結びは、主語交代や強調の合図。',
      explain: (m) => `古文の重要ポイント「${m}」を四角で囲みます。主語が切り替わる境目や文の強調点を意識して読み進めましょう。`,
    },
  ],
  kanbun: [
    {
      re: /豈|何ぞ|安んぞ|敢へて|不亦|況んや|無乃/,
      kind: 'box',
      color: 'amber',
      category: 'grammar',
      label: '反語・疑問句形',
      tag: '重要句形',
      rule: '反語句形は「〜だろうか、いや〜ない」と筆者の強い主張を反転強調する。',
      explain: (m) => `重要句形「${m}」を発見！四角で囲んで、単なる疑問か強い主張の反語かを文脈と結び文字から見極めましょう。`,
    },
    {
      re: /曰く?|謂ふ|告げて|答へて/,
      kind: 'callout',
      color: 'plum',
      category: 'reference',
      label: '会話・話者確認',
      tag: '話者補完',
      rule: '「曰」の前後では必ず話し手と聞き手を確認し、会話の範囲をくくる。',
      explain: (m) => `会話導入の「${m}」をチェック！誰が誰に向かって語っているのか主語を補いながら読むのが漢文攻略の鉄則です。`,
    },
    {
      re: /故に?|是以|乃ち|則ち|雖も?|然れども|而して/,
      kind: 'box',
      color: 'emerald',
      category: 'logic',
      label: '論理・結論',
      tag: '漢文論理語',
      rule: '「故・是以」の後ろに寓話の教訓や筆者の結論が置かれる。',
      explain: (m) => `漢文の展開語「${m}」をマーク！因果や逆接の切れ目を押さえると、後半の教訓・主題が一気に見通せます。`,
    },
  ],
  english: [
    {
      re: /\b(?:However|Yet|Nevertheless|Nonetheless|In contrast|On the other hand|Instead|Rather)\b/,
      kind: 'box',
      color: 'emerald',
      category: 'contrast',
      label: '逆接・対比',
      tag: 'Discourse Marker',
      rule: 'However / Yet / In contrast の直後に筆者の主張・通説への反論が来る。',
      explain: (m) => `逆接の Discourse Marker "${m}" を四角で囲みます！ここを境に、通説から筆者の本音へと論旨が大きく転換します。`,
    },
    {
      re: /\b(?:Therefore|Thus|Consequently|As a result|In short|Ultimately|Indeed)\b/,
      kind: 'box',
      color: 'crimson',
      category: 'logic',
      label: '結論・強調',
      tag: '結論マーカー',
      rule: 'Therefore / Thus / Ultimately の後ろはパラグラフの主張（Topic/Conclusion）に直結する。',
      explain: (m) => `結論・強調マーカー "${m}" を発見！直後の文は筆者の主張の核心なので、設問の根拠候補としてしっかり注目しましょう。`,
    },
    {
      re: /\b(?:For example|For instance|Such as|Specifically)\b/,
      kind: 'bracket',
      color: 'amber',
      category: 'logic',
      label: '具体例',
      tag: '抽象⇔具体',
      rule: 'For example 以降は具体例。その直前にある抽象文（主張）とイコールで対応づける。',
      explain: (m) => `"${m}" から具体例に入ります！具体例そのものに溺れず、直前の抽象主張をどう裏付けているかを確認しましょう。`,
    },
    {
      re: /\b(?:This|These|Such|Those)\s+[a-z]{3,}/i,
      kind: 'circle',
      color: 'amber',
      category: 'reference',
      label: '指示語',
      tag: '指示語・言い換え',
      rule: 'This / Such + 名詞 は直前内容の言い換え。先行文脈とセットで把握する。',
      explain: (m) => `指示表現 "${m}" を丸で囲みます。直前の内容をどう言い換えて受けているか確認すると、パラグラフの結束が見えます。`,
    },
  ],
};

/**
 * Extracts a clean, meaningful question focus phrase (NEVER chopping mid-word via `.slice(0, 28)`!).
 */
function pickQuestionFocusPhrase(prompt: string): string {
  const clean = prompt.trim();
  if (!clean) return '';

  // 1. Explicit question target markers (筆者の見解 / 理由 / どういうことか / 現代語訳 / 和訳 / 傍線部A etc.)
  const focusPatterns = [
    /筆者の(?:見解|主張|考え|意図|結論)/,
    /どういうことか/,
    /なぜか/,
    /(?:理由|原因|根拠)として/,
    /(?:現代語訳|和訳|書き下し|解釈|文法的説明|意味)/,
    /傍線部[A-ZＡ-Ｚ0-9１-９()（）]+/,
    /下線部[A-ZＡ-Ｚ0-9１-９()（）]+/,
    /\b(?:why did|main conclusion|best expresses|author'?s|outperform|reason|purpose)\b[^?.!]{0,24}/i,
  ];
  for (const pat of focusPatterns) {
    const m = clean.match(pat);
    if (m && m[0] && clean.includes(m[0])) {
      return m[0].trim();
    }
  }

  // 2. Quoted keyword inside prompt
  const quoted = clean.match(/[「『"]([^「『"」』]{2,26})[」』"]/);
  if (quoted && quoted[1] && clean.includes(quoted[1])) {
    return quoted[1];
  }

  // 3. Clean clause boundary (never mid-word)
  const firstClause = clean.split(/[、。,.?!]/)[0]?.trim() ?? clean;
  return firstClause.length >= 4 && firstClause.length <= 36 ? firstClause : clean.slice(0, Math.min(24, clean.length));
}

/**
 * Extracts a complete, syntactically clean claim clause from a paragraph
 * (NEVER chopping mid-word via `.slice(0, 56)` and ONLY returning a sentence when a clear claim cue exists unless forced).
 */
function pickClaimSentence(text: string, subject: Subject, requireClaimCue = false): string {
  const sentences =
    subject === 'english'
      ? text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
      : text.split(/(?<=[。！？])/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length === 0) return '';

  const claimRe =
    subject === 'english'
      ? /\b(?:therefore|thus|rather|however|yet|essential|key|means|argue|protect|demonstrate|suggest|should|must|ultimately)\b/i
      : /ほかならない|重要|必要|べき|こそ|にすぎない|のである|と言え|大切|本質|結論|つまり|すなわち|ゆえに|なり|けり|乎|也/;

  const matched = sentences.find((s) => claimRe.test(s));
  if (!matched && requireClaimCue) return '';

  const preferred = matched ?? sentences[sentences.length - 1];
  const noEnd = preferred.replace(/[。！？.!?]+$/, '').trim();
  if (subject === 'english') {
    if (noEnd.length <= 78) return noEnd;
    const clauses = noEnd.split(/,\s+/).map((c) => c.trim()).filter((c) => c.length >= 16);
    const best = clauses[clauses.length - 1] ?? noEnd;
    return best.length <= 84 ? best : best.split(/\s+/).slice(0, 12).join(' ');
  }

  if (noEnd.length <= 44) return noEnd;
  // Split cleanly on Japanese comma `、` so we NEVER chop mid-word!
  const clauses = noEnd.split('、').map((c) => c.trim()).filter((c) => c.length >= 8);
  if (clauses.length >= 2) {
    // Combine the last 1-2 clauses cleanly up to ~44 chars
    let acc = clauses[clauses.length - 1];
    for (let i = clauses.length - 2; i >= 0; i--) {
      const candidate = `${clauses[i]}、${acc}`;
      if (candidate.length <= 44) {
        acc = candidate;
      } else {
        break;
      }
    }
    if (text.includes(acc)) return acc;
  }
  return noEnd;
}

function buildStepsAndMapFromStructuredExam(params: {
  subject: Subject;
  title: string;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  userFocusNote?: string;
}): { steps: CommentaryStep[]; readingMap: ReadingMap } {
  const { subject, title, blocks, questions, userFocusNote } = params;
  const mainBlocks = blocks.filter((b) => b.label !== '注');
  const activeBlocks = mainBlocks.length > 0 ? mainBlocks : blocks;
  const steps: CommentaryStep[] = [];
  let annSeq = 1;

  // Step 1: Strategy (Question preview — mark ONLY the exact question focus keyword, never arbitrary chars!)
  const firstQ = questions[0];
  if (firstQ) {
    const firstQQuote = pickQuestionFocusPhrase(firstQ.prompt);
    steps.push({
      id: 'step_1',
      stepNumber: 1,
      phase: 'strategy',
      title: '設問先読みで「探すべき根拠」を定める',
      techniqueTag: '設問先読み',
      techniqueRule: '本文を読む前に設問の問い方を確認し、何を探しながら読むかのアンテナを立てよう。',
      monologue: `まずは設問を軽く先読みします。${firstQ.numberLabel}では「${firstQQuote}」が問われていますね。${userFocusNote ? `メモ「${userFocusNote}」も意識しつつ、` : ''}論理の転換点と結論にマークを入れながら本文を読み進めましょう。`,
      relatedQuestionId: firstQ.id,
      annotations: firstQQuote
        ? [
            {
              id: `loc_ann_${annSeq++}`,
              kind: 'box',
              color: 'cobalt',
              category: 'evidence',
              target: { blockId: firstQ.id, quote: firstQQuote },
              label: '設問の焦点',
            },
          ]
        : [],
    });
  }

  // Reading steps: inspect each main paragraph block for real markers & genuine core thesis (never random lines!)
  const patterns = MARKERS_BY_SUBJECT[subject];
  activeBlocks.forEach((block, bIdx) => {
    const stepAnnotations: Annotation[] = [];
    let monologue = '';
    let tag = '段落要点';
    let rule = '各段落の役割（問題提起・展開・結論）を意識しながら中心文に線を引こう。';

    for (const pat of patterns) {
      const m = block.text.match(pat.re);
      if (m && m[0]) {
        stepAnnotations.push({
          id: `loc_ann_${annSeq++}`,
          kind: pat.kind,
          color: pat.color,
          category: pat.category,
          target: { blockId: block.id, quote: m[0] },
          label: pat.label,
        });
        if (!monologue) {
          monologue = pat.explain(m[0]);
          tag = pat.tag;
          rule = pat.rule;
        }
        if (stepAnnotations.length >= 2) break;
      }
    }

    const isLastBlock = bIdx === activeBlocks.length - 1;
    // Only add an underline when this is the final thesis paragraph OR when a genuine claim cue exists (never random lines!)
    const claim = pickClaimSentence(block.text, subject, !isLastBlock);
    if (claim && (isLastBlock || stepAnnotations.length === 0)) {
      stepAnnotations.push({
        id: `loc_ann_${annSeq++}`,
        kind: isLastBlock ? 'double_underline' : 'underline',
        color: 'crimson',
        category: 'logic',
        target: { blockId: block.id, quote: claim },
        label: isLastBlock ? '筆者の主張' : '段落の要点',
      });
      if (!monologue) {
        monologue = isLastBlock
          ? `最終段落の核心文に二重線を引きます。「${claim.slice(0, 26)}…」が文章全体の結論を支える柱です。`
          : `第${bIdx + 1}段落では「${claim.slice(0, 26)}…」が要点になります。次の展開へどうつながるか押さえましょう。`;
      }
    }

    // Skip adding an empty reading step if a middle background paragraph had neither discourse markers nor a claim
    if (stepAnnotations.length === 0) return;

    steps.push({
      id: `step_${steps.length + 1}`,
      stepNumber: steps.length + 1,
      phase: 'reading',
      title: `${block.label ? `段落${block.label}` : `第${bIdx + 1}段落`}の論理構造を押さえる`,
      techniqueTag: tag,
      techniqueRule: rule,
      monologue,
      annotations: stepAnnotations,
    });
  });

  // Solving steps: connect relevant passage block (preferring matching underline block, never 注!) to each question
  const lastMainBlock = activeBlocks[activeBlocks.length - 1] ?? blocks[0];
  const lastMainClaim = lastMainBlock ? pickClaimSentence(lastMainBlock.text, subject, false) : '';

  questions.forEach((q) => {
    const solveAnns: Annotation[] = [];
    const qQuote = pickQuestionFocusPhrase(q.prompt);

    // Match explicit underline mention (e.g., 傍線部A / 下線部(B)) to exact passage block
    let evBlock = lastMainBlock;
    let evQuote = lastMainClaim;
    for (const blk of activeBlocks) {
      const matchedUl = blk.underlines?.find(
        (u) =>
          q.prompt.includes(`傍線部${u.label}`) ||
          q.prompt.includes(`下線部${u.label}`) ||
          q.prompt.includes(`part ${u.label}`) ||
          q.prompt.includes(u.quote.slice(0, 14)),
      );
      if (matchedUl) {
        evBlock = blk;
        evQuote = matchedUl.quote;
        break;
      }
    }

    if (evBlock && evQuote && qQuote) {
      solveAnns.push({
        id: `loc_ann_${annSeq++}`,
        kind: 'arrow',
        color: 'crimson',
        category: 'evidence',
        target: { blockId: evBlock.id, quote: evQuote },
        toTarget: { blockId: q.id, quote: qQuote },
        label: '根拠照合',
        relationSymbol: '根拠',
      });
    }

    if (q.type === 'choice' && q.choices && q.choices.length > 0) {
      const correctId = q.correctChoiceId ?? q.choices[0].id;
      for (const ch of q.choices) {
        if (!ch.text) continue;
        const isCorrect = ch.id === correctId;
        const reason = q.choiceBreakdowns?.find((b) => b.choiceId === ch.id)?.reason;
        const decisiveQuote = pickDecisiveChoicePhrase(ch.text, reason, isCorrect);
        if (!decisiveQuote) continue;
        solveAnns.push({
          id: `loc_ann_${annSeq++}`,
          kind: isCorrect ? 'check' : 'strike',
          color: isCorrect ? 'crimson' : 'slate',
          category: 'evidence',
          target: {
            blockId: ch.id,
            quote: decisiveQuote,
          },
          label: isCorrect ? `○${q.numberLabel}正解` : reason ? `×${reason.slice(0, 14)}` : '×誤り',
        });
      }
    }

    steps.push({
      id: `step_${steps.length + 1}`,
      stepNumber: steps.length + 1,
      phase: 'solving',
      title: `${q.numberLabel}を本文根拠と照合して解く`,
      techniqueTag: q.type === 'choice' ? '根拠照合・消去法' : '記述要素抽出',
      techniqueRule:
        q.type === 'choice'
          ? '選択肢は必ず本文の根拠文と照らし合わせ、言い過ぎ・逆転・未言及を消去しよう。'
          : '記述は本文のキーワードを部品として抜き出し、因果・対比の型に組み立てよう。',
      monologue: `${q.numberLabel}を攻略します。${q.explanationSummary || `本文の根拠箇所「${evQuote.slice(0, 26)}…」と設問条件を矢印で結び、ズレのない答えを確定させましょう。`}`,
      relatedQuestionId: q.id,
      annotations: solveAnns,
    });
  });

  // Final review step
  steps.push({
    id: `step_${steps.length + 1}`,
    stepNumber: steps.length + 1,
    phase: 'review',
    title: '全体の論理マップと本番再現ポイント',
    techniqueTag: '全体俯瞰',
    techniqueRule: '「設問先読み → 接続詞・指示語マーク → 主張に二重線 → 根拠矢印で解答」の順を毎回再現しよう。',
    monologue: `お疲れさまでした！この問題でも、最初に設問を見てから論理マーカーと結論に線を引くことで、迷わず根拠へたどり着けます。気になる箇所があれば右の質問タブでいつでも聞いてくださいね。`,
    annotations: [],
  });

  const readingMap: ReadingMap = {
    mainTheme: title,
    thesisSummary: lastMainClaim,
    structureNodes: activeBlocks.map((b, idx) => ({
      label: b.label ? `段落${b.label}` : `第${idx + 1}段落`,
      role: idx === 0 ? '導入・問題提起' : idx === activeBlocks.length - 1 ? '結論・主張' : '展開・根拠',
      summary: pickClaimSentence(b.text, subject),
    })),
    overallAdvice: '本文の論理マーカーと結論表現を起点に、設問の条件と一対一で根拠を結ぶ習慣をつけましょう。',
  };

  return { steps: ensureAllChoicesMarked(questions, steps), readingMap };
}

/**
 * Builds a complete, problem-grounded ExamSession purely deterministically (zero API key, zero network).
 * Every annotation targets exact verbatim quotes inside the user's actual blocks & questions.
 */
export function buildLocalHeuristicSession(params: {
  subjectHint: Subject | 'auto';
  rawText: string;
  pageImages?: PageImageData[];
  userFocusNote?: string;
  usedModel?: string;
}): ExamSession {
  const subject = detectSubjectFromText(params.rawText, params.subjectHint);
  const parsed = parseRawExamText(params.rawText, subject);
  const { steps, readingMap } = buildStepsAndMapFromStructuredExam({
    subject,
    title: parsed.title,
    blocks: parsed.blocks,
    questions: parsed.questions,
    userFocusNote: params.userFocusNote,
  });

  return {
    id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    source: 'upload',
    subject,
    title: parsed.title,
    subtitle: `${SUBJECT_META[subject].name}（ローカル解析）`,
    writingDirection: SUBJECT_META[subject].defaultDirection,
    pageImages: params.pageImages,
    blocks: parsed.blocks,
    questions: parsed.questions,
    steps,
    readingMap,
    usedModel: params.usedModel ?? 'ローカル構造解析エンジン',
  };
}

export function buildLocalFallbackGrading(params: {
  subject: Subject;
  title: string;
  blocks: PassageBlock[];
  questions: ExamQuestion[];
  userAnswers: Record<string, string>;
}): {
  grades: QuestionGrade[];
  overallDiagnosis: string;
  steps: CommentaryStep[];
  readingMap: ReadingMap;
  usedModel: string;
} {
  const grades: QuestionGrade[] = params.questions.map((q) => {
    const ans = (params.userAnswers[q.id] ?? '').trim();
    if (!ans) {
      return {
        questionId: q.id,
        earnedPoints: 0,
        maxPoints: q.points,
        status: 'unanswered',
        feedback: '未回答です。根拠箇所を本文から確認して再挑戦しましょう。',
        missedRubricPoints: q.scoringRubric?.map((r) => r.point),
      };
    }

    if (q.type === 'choice') {
      const ok = ans === q.correctChoiceId;
      const bd = q.choiceBreakdowns?.find((b) => b.choiceId === ans);
      return {
        questionId: q.id,
        earnedPoints: ok ? q.points : 0,
        maxPoints: q.points,
        status: ok ? 'correct' : 'incorrect',
        feedback: ok
          ? `正解です！${bd?.reason || q.explanationSummary}`
          : `不正解です。正解は${q.modelAnswer}です。${bd?.reason || q.explanationSummary}`,
      };
    }

    const rubric = q.scoringRubric ?? [];
    const matched: string[] = [];
    const missed: string[] = [];
    let earnedW = 0;
    const totalW = rubric.reduce((s, r) => s + r.weight, 0) || 1;
    const normAns = ans.toLowerCase().replace(/[\s、。・「」『』]/g, '');

    for (const item of rubric) {
      const kws = item.point.match(/[一-龥々]{2,}|[ァ-ヶー]{2,}|[a-zA-Z]{3,}/g) ?? [];
      const hits = kws.filter((k) => normAns.includes(k.toLowerCase()));
      if (hits.length >= Math.max(1, Math.ceil(kws.length * 0.3))) {
        matched.push(item.point);
        earnedW += item.weight;
      } else {
        missed.push(item.point);
      }
    }

    const earnedPoints =
      rubric.length > 0
        ? Math.min(q.points, Math.round((earnedW / totalW) * q.points))
        : Math.min(q.points, Math.round(q.points * Math.min(1, ans.length / 40) * 0.7));

    return {
      questionId: q.id,
      earnedPoints,
      maxPoints: q.points,
      status: earnedPoints >= q.points ? 'correct' : earnedPoints > 0 ? 'partial' : 'incorrect',
      feedback:
        missed.length === 0
          ? '採点要素を的確に言語化できています！'
          : `押さえられた要素: ${matched.join('・') || 'なし'}。不足要素「${missed.join('」「')}」を補うと満点になります。`,
      matchedRubricPoints: matched,
      missedRubricPoints: missed,
    };
  });

  const total = grades.reduce((s, g) => s + g.earnedPoints, 0);
  const max = grades.reduce((s, g) => s + g.maxPoints, 0);
  const pct = max > 0 ? Math.round((total / max) * 100) : 0;

  const { steps, readingMap } = buildStepsAndMapFromStructuredExam({
    subject: params.subject,
    title: params.title,
    blocks: params.blocks,
    questions: params.questions,
  });

  return {
    grades,
    overallDiagnosis: `得点 ${total}/${max}点（${pct}%）。実況リプレイで本文の論理マーカーと根拠照合の手順を確認しましょう。`,
    steps,
    readingMap,
    usedModel: 'ローカル採点＆構造解析エンジン',
  };
}

export function buildLocalFallbackExamDraft(params: {
  subject: Subject;
  difficulty: DifficultyLevel;
  format: QuestionFormatPreference;
  topic?: string;
}): GeneratedExamDraft {
  return buildAuthenticExamDraft(params);
}
