import type { DifficultyLevel, QuestionFormatPreference, Subject } from './types.ts';

export interface ExamBlueprint {
  subject: Subject;
  difficulty: DifficultyLevel;
  /** Target number of main passage paragraphs */
  paragraphCount: number;
  /** Human-readable target passage length guidance */
  totalLengthGuide: string;
  /** Per-paragraph target length guidance */
  perParagraphGuide: string;
  /** Minimum character count (JP/Classical/Kanbun) or word count (English) for real-exam authenticity */
  minLengthUnits: number;
  lengthUnit: 'chars' | 'words';
  /** Realistic university entrance exam solving time in minutes */
  targetMinutes: number;
  /** Total questions to generate in standard mixed/choice mode */
  questionCount: number;
  /** Number of choice vs descriptive questions when format === 'mixed' */
  mixedSplit: { choice: number; descriptive: number };
  /** Descriptive answer target char range */
  descriptiveMaxChars: number;
  /** Rubric criteria count per descriptive question */
  rubricCount: number;
  /** Whether classical/kanbun notes (【注】) should be included */
  includeNotes: boolean;
  /** Detailed real-exam prose, vocabulary, syntax, and rhetorical instructions */
  passageProfile: string;
  /** Detailed real-exam question style, distractor design, and depth instructions */
  questionProfile: string;
}

export const EXAM_BLUEPRINTS: Record<Subject, Record<DifficultyLevel, ExamBlueprint>> = {
  modern_jp: {
    kyotsu: {
      subject: 'modern_jp',
      difficulty: 'kyotsu',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計1,400〜1,750字（各段落280〜350字）',
      perParagraphGuide: '各段落280〜350字',
      minLengthUnits: 1200,
      lengthUnit: 'chars',
      targetMinutes: 20,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 60,
      rubricCount: 2,
      includeNotes: false,
      passageProfile:
        '【共通テスト現代文スタイル】身近な社会・文化・科学の具体例から問題提起し、「通説→逆接（しかし）→具体例・比較→留保（もちろん）→筆者の結論（つまり）」の明快な論理展開で書く。専門用語には文中で平易な言い換えを添え、読みやすさと情報照合の的確さを問える構成にする。',
      questionProfile:
        '【共通テスト設問スタイル】①傍線部Aの理由・言い換え、②具体例の役割と段落間の論理展開、③本文全体の内容合致（紛らわしい「本文未言及の一般論」「因果の取り違え」を選択肢に混ぜる）、④記述問題（50〜60字で要点を簡潔にまとめる形式）。',
    },
    march_kankandoritsu: {
      subject: 'modern_jp',
      difficulty: 'march_kankandoritsu',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計1,650〜2,050字（各段落320〜410字）',
      perParagraphGuide: '各段落320〜410字',
      minLengthUnits: 1450,
      lengthUnit: 'chars',
      targetMinutes: 25,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 80,
      rubricCount: 3,
      includeNotes: false,
      passageProfile:
        '【MARCH・関関同立 現代文スタイル】近代論・言語論・メディア論・都市論などやや抽象度の高い硬質な評論。接続語・指示語（「こうした」「それゆえ」）・二項対立（A⇔B）と言い換え（抽象＝具体）を緻密に張り巡らせ、段落をまたぐ論理のつながりを問える文章にする。',
      questionProfile:
        '【MARCH・関関同立 設問スタイル】①指示語・接続構造の正確な把握、②傍線部Aの精密な言い換え（選択肢は長めで前半は正しいが後半で微妙にすり替える罠を作る）、③傍線部Bの理由・対比構造、④70〜80字の理由・内容説明記述。',
    },
    sokei_kyutei: {
      subject: 'modern_jp',
      difficulty: 'sokei_kyutei',
      paragraphCount: 6,
      totalLengthGuide: '6段落・計1,950〜2,400字（各段落320〜410字）',
      perParagraphGuide: '各段落320〜410字',
      minLengthUnits: 1700,
      lengthUnit: 'chars',
      targetMinutes: 30,
      questionCount: 4,
      mixedSplit: { choice: 2, descriptive: 2 },
      descriptiveMaxChars: 100,
      rubricCount: 3,
      includeNotes: false,
      passageProfile:
        '【早慶・旧帝大 現代文スタイル】哲学・認識論・科学社会学・芸術論レベルの高度な評論。単純な二項対立にとどまらず、「通説→反論→さらにその限界を指摘する再転回（止揚）」や比喩的・逆説的表現を含み、深い精読を要求する重厚な文章を書く。',
      questionProfile:
        '【早慶・旧帝大 設問スタイル】①比喩や逆説を含む難解な傍線部Aの換言（早慶型の極めて紛らわしい4択）、②本文全体の構造・論旨一致、③複数段落の論理を統合する理由・換言記述（80〜95字）、④対比と止揚の両面を過不足なく言語化する本格記述問題（90〜100字）。',
    },
    todai_kyodai: {
      subject: 'modern_jp',
      difficulty: 'todai_kyodai',
      paragraphCount: 6,
      totalLengthGuide: '6段落・計2,200〜2,700字（各段落360〜460字）',
      perParagraphGuide: '各段落360〜460字',
      minLengthUnits: 1950,
      lengthUnit: 'chars',
      targetMinutes: 35,
      questionCount: 4,
      mixedSplit: { choice: 1, descriptive: 3 },
      descriptiveMaxChars: 120,
      rubricCount: 4,
      includeNotes: false,
      passageProfile:
        '【東大・京大 現代文スタイル】最難関国公立二次本番に匹敵する重層的な評論文。一見矛盾する二つの概念の関係性を掘り下げ、微妙なニュアンスの差異や歴史的・認識論的背景を精緻に論じる。読解に高度な抽象化と文脈統合を求める格調高い文体で書く。',
      questionProfile:
        '【東大・京大 設問スタイル】東大型「傍線部Aはどういうことか（80〜90字）」「傍線部Bとなるのはなぜか（85〜95字）」「文章全体の趣旨を100〜120字で説明せよ」や京大型の深い概念言語化を中心とする。採点基準は3〜4要素に細分化し、選択問題も微妙な論理の飛躍を突く最高難度にする。',
    },
  },

  classical_jp: {
    kyotsu: {
      subject: 'classical_jp',
      difficulty: 'kyotsu',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計750〜950字（各段落150〜195字）＋丁寧な語注',
      perParagraphGuide: '各段落150〜195字',
      minLengthUnits: 680,
      lengthUnit: 'chars',
      targetMinutes: 18,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 55,
      rubricCount: 2,
      includeNotes: true,
      passageProfile:
        '【共通テスト古文スタイル】今昔物語集・宇治拾遺物語・十訓抄風の自然な説話古文。登場人物は2〜3名で主語と敬語（尊敬「たまふ」・謙譲「たてまつる／申す」・丁寧「侍り」）の関係が追いやすく、会話文・場面転換・明確な教訓と心情変化を含む構成にする。',
      questionProfile:
        '【共通テスト古文 設問スタイル】①重要古語・助動詞の意味（例：ぬ・けり・べし・む）、②敬語の方向と主語を押さえた傍線部Aの現代語訳、③登場人物の心情・行動理由と全体内容合致、④50〜55字での理由説明または要約記述。',
    },
    march_kankandoritsu: {
      subject: 'classical_jp',
      difficulty: 'march_kankandoritsu',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計850〜1,080字（各段落170〜220字）＋語注',
      perParagraphGuide: '各段落170〜220字',
      minLengthUnits: 780,
      lengthUnit: 'chars',
      targetMinutes: 22,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 75,
      rubricCount: 3,
      includeNotes: true,
      passageProfile:
        '【MARCH・関関同立 古文スタイル】軍記物語・歴史物語・日記文学レベルの本格古文。接続助詞「を・に・ば・ども」での主語交代、助動詞の識別ポイント（「なむ」「ぬ」「る・らる」「なり」等）、二重敬語、和歌1首を自然に織り込む。',
      questionProfile:
        '【MARCH・関関同立 古文 設問スタイル】①助動詞・敬語の文法的識別、②主語補完を要する傍線部Aの正確な現代語訳、③和歌・会話文の心情解釈と全体内容合致、④65〜75字の理由・心情説明記述。',
    },
    sokei_kyutei: {
      subject: 'classical_jp',
      difficulty: 'sokei_kyutei',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計950〜1,200字（各段落190〜245字）＋簡潔な語注',
      perParagraphGuide: '各段落190〜245字',
      minLengthUnits: 860,
      lengthUnit: 'chars',
      targetMinutes: 28,
      questionCount: 4,
      mixedSplit: { choice: 2, descriptive: 2 },
      descriptiveMaxChars: 90,
      rubricCount: 3,
      includeNotes: true,
      passageProfile:
        '【早慶・旧帝大 古文スタイル】源氏物語・大鏡・狭衣物語級の格調高い王朝物語。複数の登場人物間で頻繁に主語が省略・交代し、敬語の方向から身分関係を正確に読み解く必要がある。掛詞・縁語を含む和歌の贈答や繊細な心理描写を組み込む。',
      questionProfile:
        '【早慶・旧帝大 古文 設問スタイル】①高度文法・敬語識別と文脈解釈、②掛詞・縁語を踏まえた和歌の解釈、③省略された主語・目的語を補う傍線部現代語訳、④人物の複雑な心情・背景を75〜90字で論じる記述問題。',
    },
    todai_kyodai: {
      subject: 'classical_jp',
      difficulty: 'todai_kyodai',
      paragraphCount: 6,
      totalLengthGuide: '6段落・計1,080〜1,350字（各段落180〜230字）＋最小限の語注',
      perParagraphGuide: '各段落180〜230字',
      minLengthUnits: 980,
      lengthUnit: 'chars',
      targetMinutes: 35,
      questionCount: 4,
      mixedSplit: { choice: 1, descriptive: 3 },
      descriptiveMaxChars: 110,
      rubricCount: 4,
      includeNotes: true,
      passageProfile:
        '【東大・京大 古文スタイル】難関国公立二次本番に匹敵する重厚な王朝随筆・歌論・古典評論。語注は最小限にとどめ、文脈補完・重層的敬語・助動詞の繊細なニュアンス・贈答歌や古典的美意識・無常観の機微を深く読み解かせる文章にする。',
      questionProfile:
        '【東大・京大 古文 設問スタイル】省略語を的確に補い古語・助動詞を忠実に訳出する精密現代語訳、和歌と筆者の美意識・人間観の機微を説明する85〜110字記述を中心に構成し、採点基準は「主語補完・敬語訳・助動詞訳・文脈要素」の3〜4項目を明示する。',
    },
  },

  kanbun: {
    kyotsu: {
      subject: 'kanbun',
      difficulty: 'kyotsu',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計210〜270字の漢文白文（各段落42〜58字）＋語注',
      perParagraphGuide: '各段落42〜58字の漢字本文',
      minLengthUnits: 185,
      lengthUnit: 'chars',
      targetMinutes: 18,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 55,
      rubricCount: 2,
      includeNotes: true,
      passageProfile:
        '【共通テスト漢文スタイル】韓非子・戦国策・呂氏春秋・世説新語風の明快な寓話・史伝。基本句形（否定・疑問・反語「豈非〜乎」・使役「使〜」・仮定「若〜」・比喩「猶〜也」）と明確なオチ・教訓を含み、訓読しやすい自然な漢文（白文）で書く。',
      questionProfile:
        '【共通テスト漢文 設問スタイル】①重要漢字の意味・句形訳、②基本句形（傍線部A）の書き下し文と現代語訳、③比喩・会話の趣旨と全体内容合致、④教訓・対比を50〜55字で説明する記述。',
    },
    march_kankandoritsu: {
      subject: 'kanbun',
      difficulty: 'march_kankandoritsu',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計250〜320字の漢文白文（各段落50〜68字）＋語注',
      perParagraphGuide: '各段落50〜68字の漢字本文',
      minLengthUnits: 220,
      lengthUnit: 'chars',
      targetMinutes: 22,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 75,
      rubricCount: 3,
      includeNotes: true,
      passageProfile:
        '【MARCH・関関同立 漢文スタイル】史記・戦国策・十八史略風の本格史伝。再読文字（未・将・須・当）、抑揚（況〜乎）、使役（使〜）、比較（不如〜）、対句構造を織り込み、構文対応から人物の知略と道理を読み解かせる漢文を書く。',
      questionProfile:
        '【MARCH・関関同立 漢文 設問スタイル】①再読文字・重要句形の正確な書き下しと解釈、②対句構造を用いた語句・内容解釈、③登場人物の行動理由と全体内容合致、④文章の主張・人物評を65〜75字で論じる記述。',
    },
    sokei_kyutei: {
      subject: 'kanbun',
      difficulty: 'sokei_kyutei',
      paragraphCount: 5,
      totalLengthGuide: '5段落・計300〜370字の漢文白文（各段落60〜78字）＋語注',
      perParagraphGuide: '各段落60〜78字の漢字本文',
      minLengthUnits: 265,
      lengthUnit: 'chars',
      targetMinutes: 28,
      questionCount: 4,
      mixedSplit: { choice: 2, descriptive: 2 },
      descriptiveMaxChars: 90,
      rubricCount: 3,
      includeNotes: true,
      passageProfile:
        '【早慶・旧帝大 漢文スタイル】唐宋八大家・韓非子・史論レベルの思想論・政治論。複数の句形（限定「唯〜耳」・累加「不唯〜亦〜」・反語・再読文字「未嘗〜」）が複合した長文、精緻な対句と逆説的論理、省略主語の切り替えを含む高密度な漢文を書く。',
      questionProfile:
        '【早慶・旧帝大 漢文 設問スタイル】①複合句形の正確な書き下し・口語訳、②比喩と対比を踏まえた思想的立場、③対句を生かした精密現代語訳記述、④筆者の主張・皮肉の本質を80〜90字で説明する記述問題。',
    },
    todai_kyodai: {
      subject: 'kanbun',
      difficulty: 'todai_kyodai',
      paragraphCount: 6,
      totalLengthGuide: '6段落・計340〜420字の漢文白文（各段落55〜75字）＋最小限の語注',
      perParagraphGuide: '各段落55〜75字の漢字本文',
      minLengthUnits: 300,
      lengthUnit: 'chars',
      targetMinutes: 35,
      questionCount: 4,
      mixedSplit: { choice: 1, descriptive: 3 },
      descriptiveMaxChars: 110,
      rubricCount: 4,
      includeNotes: true,
      passageProfile:
        '【東大・京大 漢文スタイル】東大国語第四問級の含蓄に富む老荘・宋代史論・随筆。語注は最小限とし、省略された主語・目的語の連続、複雑な対比と皮肉・逆説（「無用之用」等）、文末の断定・反語によって深い人間観・治世論を展開する漢文を書く。',
      questionProfile:
        '【東大・京大 漢文 設問スタイル】句形・返り点だけでなく文脈の省略を補う精密現代語訳、逆説的比喩の意味説明、筆者が批判・主張する核心を90〜110字で論じる記述を中心に構成し、採点基準は3〜4項目を明示する。',
    },
  },

  english: {
    kyotsu: {
      subject: 'english',
      difficulty: 'kyotsu',
      paragraphCount: 5,
      totalLengthGuide: '5パラグラフ・計520〜640 words（各パラグラフ100〜130 words）',
      perParagraphGuide: 'each paragraph 100-130 words',
      minLengthUnits: 460,
      lengthUnit: 'words',
      targetMinutes: 20,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 60,
      rubricCount: 2,
      includeNotes: false,
      passageProfile:
        '【共通テスト英語長文スタイル】教育・環境・生活・科学の身近で興味深いテーマ。CEFR B1〜B2標準語彙を用い、各パラグラフ冒頭に明確なTopic Sentenceと具体的な調査・実験データを置く。However / For example / Therefore などの論理標識を明快に配置する。',
      questionProfile:
        '【共通テスト英語 設問スタイル】①具体例・実験データの事実照合、②下線部(A)の適切な言い換え（paraphrase）、③文章全体の主題・筆者の主張に合う選択肢、④50〜60字の日本語要点説明記述。',
    },
    march_kankandoritsu: {
      subject: 'english',
      difficulty: 'march_kankandoritsu',
      paragraphCount: 6,
      totalLengthGuide: '6パラグラフ・計600〜740 words（各パラグラフ100〜128 words）',
      perParagraphGuide: 'each paragraph 100-128 words',
      minLengthUnits: 540,
      lengthUnit: 'words',
      targetMinutes: 25,
      questionCount: 4,
      mixedSplit: { choice: 3, descriptive: 1 },
      descriptiveMaxChars: 80,
      rubricCount: 3,
      includeNotes: false,
      passageProfile:
        '【MARCH・関関同立 英語長文スタイル】都市設計・心理学・メディア・文化比較などの標準〜やや難の論説文。関係詞の非制限用法・分詞構文・比較表現・対比構造（While / In contrast / Nevertheless）を盛り込み、語彙・構文・パラフレーズ力をバランスよく測る。',
      questionProfile:
        '【MARCH・関関同立 英語 設問スタイル】①文脈上の難語・表現の言い換え、②下線部(A)の内容一致（部分的に本文と矛盾する巧妙な誤選択肢を含む）、③パラグラフ展開・推論問題、④構文と代名詞を的確に処理する下線部(B)の日本語訳または理由説明（70〜80字）。',
    },
    sokei_kyutei: {
      subject: 'english',
      difficulty: 'sokei_kyutei',
      paragraphCount: 6,
      totalLengthGuide: '6パラグラフ・計700〜850 words（各パラグラフ115〜145 words）',
      perParagraphGuide: 'each paragraph 115-145 words',
      minLengthUnits: 620,
      lengthUnit: 'words',
      targetMinutes: 30,
      questionCount: 4,
      mixedSplit: { choice: 2, descriptive: 2 },
      descriptiveMaxChars: 100,
      rubricCount: 3,
      includeNotes: false,
      passageProfile:
        '【早慶・旧帝大 英語長文スタイル】認知科学・経済思想・科学哲学・歴史論などの高度なアカデミック論説文。CEFR C1レベルの洗練された語彙、挿入句・倒置・譲歩構文・無生物主語・複層的な「通説→反論→実証→留保と統合」の議論構造を備えた本格長文。',
      questionProfile:
        '【早慶・旧帝大 英語 設問スタイル】①抽象表現や比喩を含む下線部(A)の精密な言い換え・推論（infer）、②本文の論理を精査させる難関内容一致、③複雑構文と指示語具体化を問う下線部(B)和訳、④複数パラグラフの対比を踏まえた80〜100字日本語説明記述。',
    },
    todai_kyodai: {
      subject: 'english',
      difficulty: 'todai_kyodai',
      paragraphCount: 6,
      totalLengthGuide: '6パラグラフ・計780〜940 words（各パラグラフ130〜160 words）',
      perParagraphGuide: 'each paragraph 130-160 words',
      minLengthUnits: 700,
      lengthUnit: 'words',
      targetMinutes: 35,
      questionCount: 4,
      mixedSplit: { choice: 1, descriptive: 3 },
      descriptiveMaxChars: 120,
      rubricCount: 4,
      includeNotes: false,
      passageProfile:
        '【東大・京大 英語長文スタイル】東大・京大二次本番級の密度の高い文明批評・認識論・言語哲学エッセイ。長大な修飾節、無生物主語、省略・倒置、含蓄のある比喩、一見逆説的な命題の展開を含み、単語の直訳だけでは通じない深い文脈解釈を求める。',
      questionProfile:
        '【東大・京大 英語 設問スタイル】東大1A型の全体日本語要約（90〜110字）、京大型の構文・文脈・比喩を自然な日本語へ落とし込む下線部和訳、筆者の逆説的意図を説明する日本語記述（90〜120字）を中心とし、採点基準は3〜4要素に精密化する。',
    },
  },
};

export function getExamBlueprint(subject: Subject, difficulty: DifficultyLevel): ExamBlueprint {
  return EXAM_BLUEPRINTS[subject][difficulty];
}

export function resolveQuestionTypesForFormat(
  blueprint: ExamBlueprint,
  format: QuestionFormatPreference,
): Array<'choice' | 'descriptive'> {
  if (format === 'choice') {
    return Array.from({ length: blueprint.questionCount }, () => 'choice');
  }
  if (format === 'descriptive') {
    const descCount = Math.min(3, blueprint.questionCount);
    return Array.from({ length: descCount }, () => 'descriptive');
  }
  return [
    ...Array.from({ length: blueprint.mixedSplit.choice }, () => 'choice' as const),
    ...Array.from({ length: blueprint.mixedSplit.descriptive }, () => 'descriptive' as const),
  ];
}
