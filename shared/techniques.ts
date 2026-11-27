import type {
  AnnotationCategory,
  AnnotationColor,
  DifficultyLevel,
  StepPhase,
  Subject,
} from './types.ts';

export interface SubjectMeta {
  id: Subject;
  name: string;
  shortName: string;
  englishName: string;
  defaultDirection: 'vertical' | 'horizontal';
  accentClass: string;
  badgeClass: string;
  description: string;
  presets: string[];
  techniques: Array<{
    symbol: string;
    name: string;
    color: AnnotationColor;
    category: AnnotationCategory;
    description: string;
  }>;
}

export const SUBJECT_META: Record<Subject, SubjectMeta> = {
  modern_jp: {
    id: 'modern_jp',
    name: '現代文',
    shortName: '現代文',
    englishName: 'Modern Japanese',
    defaultDirection: 'vertical',
    accentClass: 'text-[#B91C1C]',
    badgeClass: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
    description: '接続詞・対比・言い換え・指示語を可視化し、論理構造から根拠を一撃で特定',
    presets: [
      '評論文（AI・テクノロジーと人間性）',
      '評論文（言語・認識・メディア論）',
      '評論文（近代・都市・社会構造）',
      '近代小説（心理描写と象徴表現）',
    ],
    techniques: [
      {
        symbol: '□',
        name: '接続詞・論理マーカー',
        color: 'emerald',
        category: 'logic',
        description: '「しかし」「つまり」「なぜなら」を囲み、論理の転換点と結論を捕捉',
      },
      {
        symbol: '══',
        name: '筆者の主張・結論',
        color: 'crimson',
        category: 'logic',
        description: '段落や文章全体の核心となる主張文に二重線を引き軸を固定',
      },
      {
        symbol: '⇔ / ＝',
        name: '対比構造・言い換え',
        color: 'cobalt',
        category: 'contrast',
        description: '二項対立（A⇔B）や抽象と具体のイコール関係（A＝A’）を線で結ぶ',
      },
      {
        symbol: '○→',
        name: '指示語回収',
        color: 'amber',
        category: 'reference',
        description: '「これ・そうした」を丸で囲み、直前の具体内容へ矢印で接続',
      },
      {
        symbol: '× / ◎',
        name: '設問根拠＆消去法',
        color: 'crimson',
        category: 'evidence',
        description: '本文根拠から設問へ矢印を引き、誤選択肢のズレ箇所に×印を打つ',
      },
    ],
  },
  classical_jp: {
    id: 'classical_jp',
    name: '古文',
    shortName: '古文',
    englishName: 'Classical Japanese',
    defaultDirection: 'vertical',
    accentClass: 'text-[#7E22CE]',
    badgeClass: 'bg-[#FAF5FF] text-[#6B21A8] border-[#E9D5FF]',
    description: '省略された主語の補完・敬語の方向・接続助詞から物語の展開と心情を読み解く',
    presets: [
      '王朝物語（貴族の贈答と心情）',
      '日記文学（旅・宮仕えと回想）',
      '説話文学（教訓・機知と人間観察）',
      '随筆（自然観・美意識の考察）',
    ],
    techniques: [
      {
        symbol: '[主]',
        name: '省略主語の補完',
        color: 'cobalt',
        category: 'reference',
        description: '接続助詞「を・に・ば・ど」で主語交代を警戒し、誰の行動かを明記',
      },
      {
        symbol: '敬→',
        name: '敬語の種別と方向',
        color: 'plum',
        category: 'grammar',
        description: '尊敬（主語↑）・謙譲（目的語↑）・丁寧を判別し、人物上下関係から主語を特定',
      },
      {
        symbol: '◇',
        name: '接続助詞・和歌修辞',
        color: 'emerald',
        category: 'logic',
        description: '「ば・ども・を・に」の順接/逆接と、和歌の掛詞・縁語をマーク',
      },
      {
        symbol: '〜',
        name: '重要古語・助動詞',
        color: 'amber',
        category: 'grammar',
        description: '識別頻出の助動詞（ぬ・なむ・る・らる等）と多義語を文脈固定',
      },
      {
        symbol: '× / ◎',
        name: '設問根拠＆主語ズレ検証',
        color: 'crimson',
        category: 'evidence',
        description: '古文定番の「主語取り違え・助動詞訳ズレ」の罠を×で弾く',
      },
    ],
  },
  kanbun: {
    id: 'kanbun',
    name: '漢文',
    shortName: '漢文',
    englishName: 'Classical Chinese',
    defaultDirection: 'vertical',
    accentClass: 'text-[#047857]',
    badgeClass: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
    description: '句形・再読文字・対句・省略主語を瞬時に見抜き、訓読から筆者の意図を射抜く',
    presets: [
      '思想・諸子百家（治世・人間論）',
      '史伝（名言・知略と人物評）',
      '寓話・故事（比喩と教訓）',
      '漢詩・詩論（対句と情景・心情）',
    ],
    techniques: [
      {
        symbol: '□',
        name: '重要句形・再読文字',
        color: 'amber',
        category: 'grammar',
        description: '反語・使役・受身・抑揚・仮定・再読文字（未・将・須など）を即座に囲む',
      },
      {
        symbol: '⇔',
        name: '対句・対比構造',
        color: 'cobalt',
        category: 'contrast',
        description: '漢文最強のヒント「対句」を結び、対応位置から未知語や省略を補う',
      },
      {
        symbol: '[主]',
        name: '主語・目的語の補完',
        color: 'plum',
        category: 'reference',
        description: '「曰」の前後や会話文の切り替えで主語（誰が誰に言ったか）を注記',
      },
      {
        symbol: '══',
        name: '教訓・結論の核心',
        color: 'crimson',
        category: 'logic',
        description: '寓話のオチ・思想文の主張（「故」「是以」の後）に二重線',
      },
      {
        symbol: '→◎',
        name: '返り点・書き下し検証',
        color: 'crimson',
        category: 'evidence',
        description: '返り点の構造と現代語訳の対応を根拠矢印で確認',
      },
    ],
  },
  english: {
    id: 'english',
    name: '英語',
    shortName: '英語',
    englishName: 'English Reading',
    defaultDirection: 'horizontal',
    accentClass: 'text-[#1D4ED8]',
    badgeClass: 'bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]',
    description: 'SVOC構文・スラッシュ・ディスコースマーカー・パラグラフ要旨で高速精読',
    presets: [
      '論説文（Cognitive Science & AI）',
      '論説文（Environment & Urban Design）',
      '論説文（Language, Culture & Society）',
      '物語・エッセイ（Personal Discovery）',
    ],
    techniques: [
      {
        symbol: '□',
        name: 'Discourse Markers',
        color: 'emerald',
        category: 'logic',
        description: 'However / Yet / Therefore / For example を囲み、パラグラフ展開を予測',
      },
      {
        symbol: '/ ( )',
        name: 'SVOC・チャンク区切り',
        color: 'cobalt',
        category: 'grammar',
        description: '長い主語・関係詞節・分詞構文をスラッシュと括弧で整理し返り読みを防止',
      },
      {
        symbol: '══',
        name: 'Topic Sentence / Claim',
        color: 'crimson',
        category: 'logic',
        description: '各パラグラフの主張文と「通説(Many believe) vs 筆者主張(However)」を二重線',
      },
      {
        symbol: '○→',
        name: 'Pronoun / Reference',
        color: 'amber',
        category: 'reference',
        description: 'it / this / they / such + N を丸囲みし、先行詞へ正確に矢印で接続',
      },
      {
        symbol: '＝→◎',
        name: 'Paraphrase & Elimination',
        color: 'crimson',
        category: 'evidence',
        description: '本文表現と正解選択肢の「言い換え」を結び、極端表現・すり替えを×消去',
      },
    ],
  },
};

export const DIFFICULTY_META: Record<
  DifficultyLevel,
  { label: string; shortLabel: string; description: string; targetMinutes: number }
> = {
  kyotsu: {
    label: '大学入学共通テストレベル',
    shortLabel: '共通テスト',
    description: '情報処理スピードと根拠の正確な照合を重視する標準〜やや難レベル',
    targetMinutes: 20,
  },
  march_kankandoritsu: {
    label: 'GMARCH・関関同立レベル',
    shortLabel: 'MARCH・関関同立',
    description: '論理構造・文法知識・言い換えの精度を問う難関私大標準レベル',
    targetMinutes: 25,
  },
  sokei_kyutei: {
    label: '早慶・旧帝大レベル',
    shortLabel: '早慶・旧帝大',
    description: '抽象度の高い評論文・複雑な構文・精緻な記述/選択を問う最難関レベル',
    targetMinutes: 30,
  },
  todai_kyodai: {
    label: '東大・京大レベル',
    shortLabel: '東大・京大',
    description: '深い構造理解と過不足ない言語化力を試す最高峰の記述・総合レベル',
    targetMinutes: 35,
  },
};

export const PHASE_META: Record<
  StepPhase,
  { label: string; badgeClass: string; dotColor: string }
> = {
  strategy: {
    label: '① 設問先読み・戦略',
    badgeClass: 'bg-[#EEF2FF] text-[#3730A3] border-[#C7D2FE]',
    dotColor: '#4F46E5',
  },
  reading: {
    label: '② 本文読解・マーキング',
    badgeClass: 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]',
    dotColor: '#059669',
  },
  solving: {
    label: '③ 設問解答・根拠検証',
    badgeClass: 'bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]',
    dotColor: '#DC2626',
  },
  review: {
    label: '④ 全体総括・振り返り',
    badgeClass: 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]',
    dotColor: '#D97706',
  },
};

export const COLOR_PALETTE: Record<
  AnnotationColor,
  { stroke: string; fillSoft: string; badgeBg: string; badgeText: string; label: string }
> = {
  crimson: {
    stroke: '#C92A2A',
    fillSoft: 'rgba(201, 42, 42, 0.10)',
    badgeBg: '#FEF2F2',
    badgeText: '#991B1B',
    label: '赤ペン（主張・根拠）',
  },
  cobalt: {
    stroke: '#1D4ED8',
    fillSoft: 'rgba(29, 78, 216, 0.10)',
    badgeBg: '#EFF6FF',
    badgeText: '#1E40AF',
    label: '青ペン（対比・構文・主語）',
  },
  emerald: {
    stroke: '#047857',
    fillSoft: 'rgba(4, 120, 87, 0.11)',
    badgeBg: '#ECFDF5',
    badgeText: '#065F46',
    label: '緑ペン（接続・論理）',
  },
  amber: {
    stroke: '#B45309',
    fillSoft: 'rgba(180, 83, 9, 0.11)',
    badgeBg: '#FFFBEB',
    badgeText: '#92400E',
    label: '橙ペン（指示語・文法・句形）',
  },
  plum: {
    stroke: '#7E22CE',
    fillSoft: 'rgba(126, 34, 206, 0.10)',
    badgeBg: '#FAF5FF',
    badgeText: '#6B21A8',
    label: '紫ペン（敬語・心情・修辞）',
  },
  slate: {
    stroke: '#475569',
    fillSoft: 'rgba(71, 85, 105, 0.10)',
    badgeBg: '#F1F5F9',
    badgeText: '#334155',
    label: '墨ペン（消去・補足）',
  },
};

export const CATEGORY_LABELS: Record<AnnotationCategory, string> = {
  logic: '論理・主張',
  contrast: '対比・言い換え',
  reference: '指示語・主語',
  grammar: '文法・句形・構文',
  evidence: '設問根拠・消去',
};
