import kuromoji from 'kuromoji';
import path from 'node:path';

interface KuromojiToken {
  surface_form: string;
  pos: string;
  pos_detail_1: string;
  reading?: string;
  pronunciation?: string;
}

interface KuromojiTokenizer {
  tokenize(text: string): KuromojiToken[];
}

const KANJI_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3005]/;
const DIC_PATH = path.resolve(process.cwd(), 'node_modules/kuromoji/dict');

let tokenizerPromise: Promise<KuromojiTokenizer> | null = null;

export function getJapaneseTokenizer(): Promise<KuromojiTokenizer> {
  if (!tokenizerPromise) {
    tokenizerPromise = new Promise<KuromojiTokenizer>((resolve, reject) => {
      kuromoji.builder({ dicPath: DIC_PATH }).build((err: Error | null, tokenizer: KuromojiTokenizer) => {
        if (err) {
          tokenizerPromise = null;
          reject(err);
          return;
        }
        resolve(tokenizer);
      });
    });
  }
  return tokenizerPromise;
}

function katakanaToHiragana(str: string): string {
  return str.replace(/[\u30A1-\u30F6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60),
  );
}

/**
 * Curated priority reading dictionary for university entrance exam terms,
 * classical Japanese (古文), Kanbun (漢文), and homographs that general
 * modern dictionaries or end-to-end neural TTS frequently misread.
 * Ordered longest-first so compound phrases always win over substrings.
 */
const PRIORITY_READINGS: Array<[string, string]> = [
  // --- Kanbun white-text & kundoku phrases (漢文白文・書き下し) ---
  ['王問於良医曰（王→良医）', 'おう、りょういに、といて、いわく、おうから、りょうい'],
  ['医対曰（良医→王）', 'い、こたえて、いわく、りょういから、おう'],
  ['以名高為賢（名の高きを以て賢と為す）', 'なのたかきをもって、けんとなす'],
  ['豈（あに）', 'あに'],
  ['乎（や）', 'や'],
  ['豈可徒以名高為賢乎', 'あに、いたずらに、なのたかきをもって、けんと、なすべけんや'],
  ['未ダ形有ラザルニ之ヲ除ク', 'いまだ、かたちあらざるに、これをのぞく'],
  ['未有形而除之', 'いまだ、かたちあらざるに、これをのぞく'],
  ['王問於良医曰', 'おう、りょういに、といて、いわく'],
  ['医対曰', 'い、こたえて、いわく'],
  ['故名不出於家', 'ゆえに、なはいえより、いでず'],
  ['名不出於家', 'なは、いえより、いでず'],
  ['故名聞於諸侯', 'ゆえに、なはしょこうに、きこゆ'],
  ['名聞於諸侯', 'なは、しょこうに、きこゆ'],
  ['治未病者上也', 'いまだやまざるを、ちするものは、じょうなり'],
  ['治已病者下也', 'すでにやめるを、ちするものは、げなり'],
  ['孰与兄賢', 'あにと、いずれか、まさる'],
  ['既病之者', 'すでにやめるもの'],
  ['以名高為賢', 'なのたかきをもって、けんとなす'],
  ['以A為B', 'エーをもって、ビーとなす'],
  ['故に名は家より出でず', 'ゆえに、なはいえより、いでず'],
  ['名は諸侯に聞こゆ', 'なは、しょこうに、きこゆ'],
  ['家を出ず', 'いえをいでず'],
  ['既に病める者', 'すでに、やめるもの'],
  ['血脈に針を打ち', 'けつみゃくに、はりをうち、'],
  ['毒薬を投じて', 'どくやくを、とうじて、'],
  ['反語句形', 'はんごくけい'],
  ['再読文字「未」', 'さいどくもじ、いまだ'],
  ['再読文字', 'さいどくもじ'],
  ['書き下し文', 'かきくだしぶん'],
  ['返り点', 'かえりてん'],
  ['送り仮名', 'おくりがな'],
  ['訓読', 'くんどく'],
  ['長兄', 'ちょうけい'],
  ['良医', 'りょうい'],
  ['諸侯', 'しょこう'],
  ['未病', 'みびょう'],
  ['既病', 'きびょう'],
  ['已病', 'いびょう'],
  ['対句', 'ついく'],
  ['反語', 'はんご'],
  ['句形', 'くけい'],
  ['白文', 'はくぶん'],
  ['「未」', 'いまだ'],
  ['「豈」', 'あに'],
  ['「乎」', 'や'],
  ['「臣（私）」', 'しん、つまり、わたし'],
  ['「臣」', 'しん'],

  // --- Classical Japanese & historical kana (古文・歴史的仮名遣い) ---
  ['吹き澄ましたまふに', 'ふきすまし、たまうに'],
  ['承りし御父君の御音色に露違はず', 'うけたまわりし、おんちちぎみの、おんねいろに、つゆたがわず'],
  ['御父君の御音色に露違はず', 'おんちちぎみの、おんねいろに、つゆたがわず'],
  ['若き日に仕へまつりしこと', 'わかきひにつかえまつりしこと'],
  ['絶えぬ人の情けは残るものなり', 'たえぬひとのなさけは、のこるものなり'],
  ['涙を押し拭ひて', 'なみだをおしぬぐいて'],
  ['涙を押し拭って', 'なみだをおしぬぐって'],
  ['涙を拭って', 'なみだをぬぐって'],
  ['申し上げければ', 'もうしあげければ'],
  ['仕へまつりし', 'つかえまつりし'],
  ['仕へまつる', 'つかえまつる'],
  ['お仕えしていた', 'おつかえしていた'],
  ['御父君', 'おんちちぎみ'],
  ['お父上', 'おちちうえ'],
  ['父上', 'ちちうえ'],
  ['父君', 'ちちぎみ'],
  ['御音色', 'おんねいろ'],
  ['音色', 'ねいろ'],
  ['露違はず', 'つゆたがわず'],
  ['朝露', 'あさつゆ'],
  ['露〜ず', 'つゆ、ず'],
  ['「露」', 'つゆ'],
  ['承りし', 'うけたまわりし'],
  ['承る', 'うけたまわる'],
  ['若き中将', 'わかきちゅうじょう'],
  ['中将', 'ちゅうじょう'],
  ['老僧', 'ろうそう'],
  ['山寺', 'やまでら'],
  ['軒端', 'のきば'],
  ['横笛', 'よこぶえ'],
  ['宮中', 'きゅうちゅう'],
  ['詣でたまひけり', 'もうでたまいけり'],
  ['似たまへる', 'にたまえる'],
  ['問ひたまふ', 'といたまう'],
  ['帰りたまひぬ', 'かえりたまいぬ'],
  ['聞きゐたる', 'ききいたる'],
  ['おはしけるか', 'おわしけるか'],
  ['さる御縁', 'さるごえん'],
  ['儚く', 'はかなく'],
  ['谷の風', 'たにのかぜ'],
  ['止んだ', 'やんだ'],
  ['止みぬ', 'やみぬ'],
  ['昔語り', 'むかしがたり'],
  ['落とし合ひけり', 'おとしあいけり'],
  ['補助動詞', 'ほじょどうし'],
  ['接続助詞', 'せつぞくじょし'],
  ['格助詞', 'かくじょし'],
  ['係助詞', 'かかりじょし'],
  ['連体形', 'れんたいけい'],
  ['連用形', 'れんようけい'],
  ['未然形', 'みぜんけい'],
  ['已然形', 'いぜんけい'],
  ['終止形', 'しゅうしけい'],
  ['命令形', 'めいれいけい'],
  ['尊敬語', 'そんけいご'],
  ['謙譲語', 'けんじょうご'],
  ['丁寧語', 'ていねいご'],
  ['敬意', 'けいい'],
  ['順接', 'じゅんせつ'],
  ['逆接', 'ぎゃくせつ'],
  ['打消', 'うちけし'],
  ['陳述副詞', 'ちんじゅつふくし'],
  ['呼応', 'こおう'],
  ['主語取り違え', 'しゅご、とりちがえ'],
  ['主語交代', 'しゅご、こうたい'],
  ['場面転換', 'ばめんてんかん'],
  ['地の文', 'じのぶん'],

  // --- Modern Japanese & English exam commentary terms (現代文・英語・共通) ---
  ['対比矢印⇔', 'たいひやじるし'],
  ['対比（⇔）', 'たいひ'],
  ['イコール（＝）', 'イコール'],
  ['傍線部A', 'ぼうせんぶエー'],
  ['傍線部B', 'ぼうせんぶビー'],
  ['傍線部C', 'ぼうせんぶシー'],
  ['下線部(A)', 'かせんぶエー'],
  ['下線部(B)', 'かせんぶビー'],
  ['下線部（A）', 'かせんぶエー'],
  ['下線部（B）', 'かせんぶビー'],
  ['傍線部', 'ぼうせんぶ'],
  ['下線部', 'かせんぶ'],
  ['優れた医者の証', 'すぐれたいしゃのあかし'],
  ['証とすべき', 'あかしとすべき'],
  ['どっちが上か', 'どっちがうえか'],
  ['お兄さん', 'おにいさん'],
  ['君の医術', 'きみのいじゅつ'],
  ['中に', 'なかに'],
  ['その後', 'そのあと'],
  ['正確な訳', 'せいかくなやく'],
  ['完全訳', 'かんぜんやく'],
  ['創作訳', 'そうさくやく'],
  ['文字通り訳', 'もじどおりやく'],
  ['現代語訳', 'げんだいごやく'],
  ['和訳', 'わやく'],
  ['誤訳', 'ごやく'],
  ['直訳', 'ちょくやく'],
  ['訳したら', 'やくしたら'],
  ['訳せば', 'やくせば'],
  ['訳す', 'やくす'],
  ['訳で', 'やくで'],
  ['訳は', 'やくは'],
  ['訳と', 'やくと'],
  ['訳が', 'やくが'],
  ['一般通説', 'いっぱんつうせつ'],
  ['通説', 'つうせつ'],
  ['筆者の見解', 'ひっしゃのけんかい'],
  ['既成の枠組み', 'きせいのわくぐみ'],
  ['枠組み', 'わくぐみ'],
  ['枠取り', 'わくとり'],
  ['揺さぶられる', 'ゆさぶられる'],
  ['回り道', 'まわりみち'],
  ['強いられる', 'しいられる'],
  ['滑らかな回答', 'なめらかなかいとう'],
  ['滑らかな検索', 'なめらかなけんさく'],
  ['滑らかな', 'なめらかな'],
  ['問い直す', 'といなおす'],
  ['問いそのもの', 'といそのもの'],
  ['組み替える', 'くみかえる'],
  ['踏みとどまり', 'ふみとどまり'],
  ['違和感', 'いわかん'],
  ['持久力', 'じきゅうりょく'],
  ['契機', 'けいき'],
  ['極致', 'きょくち'],
  ['切実', 'せつじつ'],
  ['洗練', 'せんれん'],
  ['効率礼賛', 'こうりつらいさん'],
  ['見取り図', 'みとりず'],
  ['王道中の王道', 'おうどうちゅうのおうどう'],
  ['王道', 'おうどう'],
  ['未言及', 'みげんきゅう'],
  ['極端表現', 'きょくたんひょうげん'],
  ['極端語', 'きょくたんご'],
  ['言い過ぎ', 'いいすぎ'],
  ['言い換え', 'いいかえ'],
  ['先読み', 'さきよみ'],
  ['次文', 'つぎのぶん'],
  ['直前文', 'ちょくぜんのぶん'],
  ['最終文', 'さいしゅうぶん'],
  ['冒頭', 'ぼうとう'],
  ['文末', 'ぶんまつ'],
  ['指示語', 'しじご'],
  ['先行詞', 'せんこうし'],
  ['代名詞', 'だいめいし'],
  ['過去分詞', 'かこぶんし'],
  ['後置修飾', 'こうちしゅうしょく'],
  ['関係詞節', 'かんけいしせつ'],
  ['並列構造', 'へいれつこうぞう'],
  ['並列', 'へいれつ'],
  ['二重線', 'にじゅうせん'],
  ['波線', 'なみせん'],
  ['実線', 'じっせん'],
  ['下線', 'かせん'],
  ['四角囲み', 'しかくがこみ'],
  ['四角で囲む', 'しかくでかこむ'],
  ['丸で囲む', 'まるでかこむ'],
  ['丸囲み', 'まるがこみ'],
  ['括弧', 'かっこ'],
  ['矢印', 'やじるし'],
  ['消去法', 'しょうきょほう'],
  ['誤選択肢', 'ごせんたくし'],
  ['選択肢', 'せんたくし'],
  ['記述根拠', 'きじゅつこんきょ'],
  ['根拠矢印', 'こんきょやじるし'],
  ['根拠', 'こんきょ'],
  ['満点記述', 'まんてんきじゅつ'],
  ['満点', 'まんてん'],
  ['記述', 'きじゅつ'],
  ['設問', 'せつもん'],
  ['読解', 'どっかい'],
  ['精読', 'せいどく'],
  ['速読', 'そくどく'],
  ['主語S', 'しゅごエス'],
  ['動詞V', 'どうしブイ'],
  ['低刺激', 'ていしげき'],
  ['高刺激', 'こうしげき'],
  ['絶え間ない', 'たえまない'],
  ['余白', 'よはく'],
  ['認知神経科学者', 'にんちしんけいかがくしゃ'],
  ['独創的', 'どくそうてき'],
  ['断片的な', 'だんぺんてきな'],
  ['裏付け', 'うらづけ'],
  ['因果', 'いんが'],
  ['併用すべき', 'へいようすべき'],
  ['同じ割合', 'おなじわりあい'],
  ['すべて避けるべき', 'すべてさけるべき'],
  ['不可欠な', 'ふかけつな'],
  ['排除してしまう', 'はいじょしてしまう'],
  ['到達できる', 'とうたつできる'],
  ['最短距離', 'さいたんきょり'],
  ['非効率', 'ひこうりつ'],
  ['書架', 'しょか'],
  ['百科事典', 'ひゃっかじてん'],
  ['紙面', 'しめん'],
  ['お疲れさま', 'おつかれさま'],
  ['キターー', 'きたあ'],
  ['真っ向から', 'まっこうから'],
  ['名声', 'めいせい'],
  ['教訓', 'きょうくん'],
  ['構図', 'こうず'],
  ['対比', 'たいひ'],
  ['主張', 'しゅちょう'],
  ['結論', 'けつろん'],
  ['定義', 'ていぎ'],
  ['提言', 'ていげん'],
  ['摩擦', 'まさつ'],
  ['迷う力', 'まようちから'],
  ['回復させる', 'かいふくさせる'],
  ['試み', 'こころみ'],
  ['意図的に', 'いとてきに'],
  ['手掛かり', 'てがかり'],
  ['手がかり', 'てがかり'],
  ['見抜ける', 'みぬける'],
  ['押さえる', 'おさえる'],
  ['掴む', 'つかむ'],
  ['繋ぐ', 'つなぐ'],
  ['囲む', 'かこむ'],
  ['引く', 'ひく'],
  ['結ぶ', 'むすぶ'],
];

// Sort longest-first while preserving original tie-break priority so compound words always beat substrings
const SORTED_PRIORITY_READINGS: Array<[string, string]> = [...PRIORITY_READINGS].sort(
  (a, b) => b[0].length - a[0].length,
);

const NUM_JA: Record<string, string> = {
  '0': 'ぜろ',
  '1': 'いち',
  '2': 'に',
  '3': 'さん',
  '4': 'よん',
  '5': 'ご',
  '6': 'ろく',
  '7': 'なな',
  '8': 'はち',
  '9': 'きゅう',
  '10': 'じゅう',
};

function smallNumberToJapanese(n: number): string {
  if (n <= 10) return NUM_JA[String(n)] ?? String(n);
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    const tStr = tens === 1 ? 'じゅう' : `${NUM_JA[String(tens)]}じゅう`;
    return ones === 0 ? tStr : `${tStr}${NUM_JA[String(ones)]}`;
  }
  if (n === 100) return 'ひゃく';
  return String(n);
}

/**
 * Bracket- and symbol-sensitive classical/Kanbun/exam readings that must run BEFORE
 * quotation marks (`「」`) and parentheses (`（）`) are stripped in `normalizeTextForSpeech`.
 */
const BRACKET_SENSITIVE_READINGS: Array<[string, string]> = [
  ['王問於良医曰（王→良医）', 'おう、りょういに、といて、いわく、おうから、りょうい'],
  ['医対曰（良医→王）', 'い、こたえて、いわく、りょういから、おう'],
  ['以名高為賢（名の高きを以て賢と為す）', 'なのたかきをもって、けんとなす'],
  ['対比矢印⇔', 'たいひやじるし'],
  ['対比（⇔）', 'たいひ'],
  ['イコール（＝）', 'イコール'],
  ['豈（あに）', 'あに'],
  ['乎（や）', 'や'],
  ['「臣（私）」', 'しん、つまり、わたし'],
  ['再読文字「未」', 'さいどくもじ、いまだ'],
  ['「未」', 'いまだ'],
  ['「豈」', 'あに'],
  ['「乎」', 'や'],
  ['「露」', 'つゆ'],
  ['「臣」', 'しん'],
];

export function applyBracketSensitiveJapaneseReadings(raw: string): string {
  let s = raw;
  for (const [term, reading] of BRACKET_SENSITIVE_READINGS) {
    if (s.includes(term)) {
      s = s.split(term).join(reading);
    }
  }
  return s;
}

/**
 * Converts classical Japanese historical kana orthography (歴史的仮名遣い) into modern
 * spoken pronunciation (現代仮名遣い) so TTS reads classical passages naturally
 * (e.g., たまふ -> たまう, 仕へ -> つかえ, 違はず -> たがわず, ゐ -> い, ゑ -> え).
 * Strictly avoids 1-mora hiragana stems so modern particles (`とは`, `思いは`, etc.) are never corrupted.
 */
export function convertHistoricalKanaToModern(text: string): string {
  let s = text;

  const verbStems: Array<[RegExp, string]> = [
    // Auxiliary & classical ha-gyo tenko (ハ行転呼) — Kanji stems or 2+ mora safe stems
    [/(たま|給|賜)は/g, 'たまわ'],
    [/(たま|給|賜)ひ/g, 'たまい'],
    [/(たま|給|賜)ふ/g, 'たまう'],
    [/(たま|給|賜)へ/g, 'たまえ'],
    [/(つか|仕)は/g, 'つかわ'],
    [/(つか|仕)ひ/g, 'つかい'],
    [/(つか|仕)ふ/g, 'つかう'],
    [/(つか|仕)へ/g, 'つかえ'],
    [/(思|念)は/g, 'おもわ'],
    [/おもは(?=[ずぬれむんば])/g, 'おもわ'],
    [/(おも|思|念)ひ/g, 'おもい'],
    [/(おも|思|念)ふ/g, 'おもう'],
    [/(思|念)へ/g, 'おもえ'],
    [/おもへ(?=[ばどるり])/g, 'おもえ'],
    [/(言|云|謂)は/g, 'いわ'],
    [/(言|云|謂)ひ/g, 'いい'],
    [/(言|云|謂)ふ/g, 'いう'],
    [/(言|云|謂)へ/g, 'いえ'],
    [/曰はく/g, 'いわく'],
    [/いはく/g, 'いわく'],
    [/いはゆる/g, 'いわゆる'],
    [/いへ(?=[ばど])/g, 'いえ'],
    [/問は/g, 'とわ'],
    [/問ひ/g, 'とい'],
    [/問ふ/g, 'とう'],
    [/問へ/g, 'とえ'],
    [/(たが|違)は/g, 'たがわ'],
    [/(たが|違)ひ/g, 'たがい'],
    [/(たが|違)ふ/g, 'たがう'],
    [/(たが|違)へ/g, 'たがえ'],
    [/(ぬぐ|拭)は/g, 'ぬぐわ'],
    [/(ぬぐ|拭)ひ/g, 'ぬぐい'],
    [/(ぬぐ|拭)ふ/g, 'ぬぐう'],
    [/(ぬぐ|拭)へ/g, 'ぬぐえ'],
    [/(こた|答|対)へ/g, 'こたえ'],
    [/(こた|答|対)ふ/g, 'こたう'],
    [/(すく|救)は/g, 'すくわ'],
    [/(すく|救)ひ/g, 'すくい'],
    [/(すく|救)ふ/g, 'すくう'],
    [/(すく|救)へ/g, 'すくえ'],
    [/(わら|笑)は/g, 'わらわ'],
    [/(わら|笑)ひ/g, 'わらい'],
    [/(わら|笑)ふ/g, 'わらう'],
    [/(わら|笑)へ/g, 'わらえ'],
    [/(かな|叶|適)は/g, 'かなわ'],
    [/(かな|叶|適)ひ/g, 'かない'],
    [/(かな|叶|適)ふ/g, 'かなう'],
    [/(うしな|失)は/g, 'うしなわ'],
    [/(うしな|失)ひ/g, 'うしない'],
    [/(うしな|失)ふ/g, 'うしなう'],
    [/(むか|向|迎)は/g, 'むかわ'],
    [/(むか|向|迎)ひ/g, 'むかい'],
    [/(むか|向|迎)ふ/g, 'むかう'],
    [/(むか|向|迎)へ/g, 'むかえ'],
    [/(ねが|願)は/g, 'ねがわ'],
    [/(ねが|願)ひ/g, 'ねがい'],
    [/(ねが|願)ふ/g, 'ねがう'],
    [/(うたが|疑)は/g, 'うたがわ'],
    [/(うたが|疑)ひ/g, 'うたがい'],
    [/(うたが|疑)ふ/g, 'うたがう'],
    [/合は/g, 'あわ'],
    [/合ひ/g, 'あい'],
    [/合ふ/g, 'あう'],
    [/合へ/g, 'あえ'],
    [/まう(す|し|せ|で)/g, 'もう$1'],
    [/まゐ(ら|り|る|れ)/g, 'まい$1'],
    [/おは(し|す|せ)/g, 'おわ$1'],
    [/あはれ/g, 'あわれ'],
    [/さうらふ/g, 'そうろう'],
    [/さぶらふ/g, 'さぶろう'],
    [/きのふ/g, 'きのう'],
    [/けふ/g, 'きょう'],
    [/てふ/g, 'ちょう'],
    [/ゆゑ/g, 'ゆえ'],
    [/なほ/g, 'なお'],
    [/あまつさへ/g, 'あまつさえ'],
    [/かやう/g, 'かよう'],
    [/さやう/g, 'さよう'],
    [/やう(に|な|だ|で|も|を)/g, 'よう$1'],
    [/とほ(く|し|き|けれ)/g, 'とお$1'],
    [/おほ(く|し|き|けれ|い)/g, 'おお$1'],
    [/わづらひ/g, 'わずらい'],
    [/わづらふ/g, 'わずらう'],
    [/ゐ/g, 'い'],
    [/ゑ/g, 'え'],
    [/ヰ/g, 'イ'],
    [/ヱ/g, 'エ'],
  ];

  for (const [pattern, repl] of verbStems) {
    s = s.replace(pattern, repl);
  }

  return s;
}

/**
 * Applies curated dictionary + counters + historical kana rules BEFORE kuromoji morphological analysis.
 */
export function preprocessJapaneseForReading(raw: string): string {
  let s = raw;

  // Priority dictionary first (longest phrases win!)
  for (const [term, reading] of SORTED_PRIORITY_READINGS) {
    if (s.includes(term)) {
      s = s.split(term).join(reading);
    }
  }

  // Historical kana orthography -> modern spoken kana
  s = convertHistoricalKanaToModern(s);

  // Spoken numbers / counters / exam labels
  s = s
    .replace(/問\s*(\d+)/g, (_, d) => `とい${smallNumberToJapanese(Number(d))}`)
    .replace(/第\s*(\d+)\s*段落/g, (_, d) => `だい${smallNumberToJapanese(Number(d))}だんらく`)
    .replace(/第\s*(\d+)\s*文/g, (_, d) => `だい${smallNumberToJapanese(Number(d))}ぶん`)
    .replace(/(?:STEP|ステップ)\s*(\d+)/gi, (_, d) => `ステップ${smallNumberToJapanese(Number(d))}`)
    .replace(/(?<![A-Za-z])Q\s*(\d+)/g, (_, d) => `キュー${smallNumberToJapanese(Number(d))}`)
    .replace(/(\d+)\s*番/g, (_, d) => `${smallNumberToJapanese(Number(d))}ばん`)
    .replace(/(\d+)\s*%/g, (_, d) => `${smallNumberToJapanese(Number(d))}パーセント`)
    .replace(/(\d+)\s*字以内/g, (_, d) => `${smallNumberToJapanese(Number(d))}じいない`)
    .replace(/(\d+)\s*字/g, (_, d) => `${smallNumberToJapanese(Number(d))}じ`)
    .replace(/(\d+)\s*秒/g, (_, d) => `${smallNumberToJapanese(Number(d))}びょう`)
    .replace(/(\d+)\s*分/g, (_, d) => `${smallNumberToJapanese(Number(d))}ふん`)
    .replace(/(\d+)\s*択/g, (_, d) => `${Number(d) === 1 ? 'いっ' : smallNumberToJapanese(Number(d))}たく`)
    .replace(/1つ/g, 'ひとつ')
    .replace(/2つ/g, 'ふたつ')
    .replace(/3つ/g, 'みっつ')
    .replace(/4つ/g, 'よっつ')
    .replace(/2人/g, 'ふたり')
    .replace(/1人/g, 'ひとり')
    .replace(/1文/g, 'いちぶん')
    .replace(/2文/g, 'にぶん')
    .replace(/3文/g, 'さんぶん')
    .replace(/2箇所/g, 'にかしょ')
    .replace(/2大根拠/g, 'にだいこんきょ')
    .replace(/3大ミス/g, 'さんだいミス')
    .replace(/(?<![A-Za-z])SNS(?![A-Za-z])/g, 'エスエヌエス')
    .replace(/(?<![A-Za-z])AI(?![A-Za-z])/g, 'エーアイ')
    .replace(/(?<![A-Za-z])PDF(?![A-Za-z])/g, 'ピーディーエフ')
    .replace(/(?<![A-Za-z])WPM(?![A-Za-z])/g, 'ダブリューピーエム')
    .replace(/(?<![A-Za-z])DMN(?![A-Za-z])/g, 'ディーエムエヌ')
    .replace(/(?<![A-Za-z])SVOC(?![A-Za-z])/g, 'エスブイオーシー');

  return s;
}

/**
 * Selective Kanji-preserving reading normalizer specifically for Style-Bert-VITS2
 * (which uses OpenJTalk + DeBERTa-v2-large BERT):
 * - Keeps standard modern Kanji INTACT so DeBERTa extracts rich, natural Japanese prosody
 *   and pitch accents (zero monotony / 脱・棒読み!).
 * - Selectively fixes ONLY Kanbun white-text/kundoku, classical Japanese/historical kana,
 *   exam symbols/labels, and known OpenJTalk homograph misreads (e.g., 波線, 連体形, 血脈,
 *   関係詞節, 既病, 正確な訳, 次文, 御父君).
 */
const SBV2_SELECTIVE_READINGS: Array<[string, string]> = [
  // Kanbun white-text & kundoku
  ['王問於良医曰（王→良医）', 'おう、りょういに、といて、いわく、おうから、りょうい'],
  ['医対曰（良医→王）', 'い、こたえて、いわく、りょういから、おう'],
  ['以名高為賢（名の高きを以て賢と為す）', '名の高きをもって、けんとなす'],
  ['豈可徒以名高為賢乎', 'あに、いたずらに、名の高きをもって、けんと、なすべけんや'],
  ['未ダ形有ラザルニ之ヲ除ク', 'いまだ、かたちあらざるに、これを除く'],
  ['未有形而除之', 'いまだ、かたちあらざるに、これを除く'],
  ['王問於良医曰', 'おう、りょういに、といて、いわく'],
  ['医対曰', 'い、こたえて、いわく'],
  ['故名不出於家', 'ゆえに、なは家より出でず'],
  ['名不出於家', 'なは、家より出でず'],
  ['故名聞於諸侯', 'ゆえに、なは諸侯に聞こゆ'],
  ['名聞於諸侯', 'なは、諸侯に聞こゆ'],
  ['故に名は家より出でず', 'ゆえに、なは家より出でず'],
  ['名は諸侯に聞こゆ', 'なは、諸侯に聞こゆ'],
  ['毒薬を投じて', '毒薬をとうじて'],
  ['治未病者上也', 'いまだやまざるを、ちするものは、じょうなり'],
  ['治已病者下也', 'すでにやめるを、ちするものは、げなり'],
  ['孰与兄賢', '兄と、いずれか、まさる'],
  ['既病之者', 'すでにやめるもの'],
  ['以名高為賢', '名の高きをもって、けんとなす'],
  ['以A為B', 'エーをもって、ビーとなす'],
  ['家を出ず', '家をいでず'],
  ['血脈', 'けつみゃく'],
  ['反語句形', 'はんごくけい'],
  ['既病', 'きびょう'],
  ['未病', 'みびょう'],
  ['已病', 'いびょう'],
  // Classical Japanese & historical kana
  ['吹き澄ましたまふに', '吹き澄まし、たまうに'],
  ['承りし御父君の御音色に露違はず', '承りし、おんちちぎみの、おんねいろに、つゆたがわず'],
  ['御父君の御音色に露違はず', 'おんちちぎみの、おんねいろに、つゆたがわず'],
  ['若き日に仕へまつりしこと', '若き日につかえまつりしこと'],
  ['仕へまつりし', 'つかえまつりし'],
  ['仕へまつる', 'つかえまつる'],
  ['御父君', 'おんちちぎみ'],
  ['御音色', 'おんねいろ'],
  ['露違はず', 'つゆ、たがわず'],
  ['露〜ず', 'つゆ、ず'],
  // Known OpenJTalk homograph / exam-term fixes
  ['正確な訳', '正確なやく'],
  ['完全訳', '完全やく'],
  ['創作訳', '創作やく'],
  ['文字通り訳', '文字通りやく'],
  ['和訳', '和訳'],
  ['誤訳', '誤訳'],
  ['直訳', '直訳'],
  ['訳で', 'やくで'],
  ['波線', 'なみせん'],
  ['次文', 'つぎのぶん'],
  ['直前文', 'ちょくぜんのぶん'],
  ['連体形', 'れんたいけい'],
  ['連用形', 'れんようけい'],
  ['未然形', 'みぜんけい'],
  ['已然形', 'いぜんけい'],
  ['終止形', 'しゅうしけい'],
  ['命令形', 'めいれいけい'],
  ['関係詞節', 'かんけいしせつ'],
  ['の下の', 'のしたの'],
  ['その後', 'そのあと'],
  ['傍線部A', '傍線部A'],
  ['傍線部B', '傍線部B'],
  ['傍線部C', '傍線部C'],
  ['下線部(A)', '下線部A'],
  ['下線部(B)', '下線部B'],
  ['下線部（A）', '下線部A'],
  ['下線部（B）', '下線部B'],
  ['主語S', '主語S'],
  ['動詞V', '動詞V'],
  ['キターー', 'きたー'],
];

const SORTED_SBV2_SELECTIVE: Array<[string, string]> = [...SBV2_SELECTIVE_READINGS].sort(
  (a, b) => b[0].length - a[0].length,
);

export function prepareJapaneseForStyleBertVits2(jaText: string): string {
  let s = jaText;
  for (const [term, repl] of SORTED_SBV2_SELECTIVE) {
    if (s.includes(term)) {
      s = s.split(term).join(repl);
    }
  }
  s = convertHistoricalKanaToModern(s);
  s = s
    .replace(/(?<![A-Za-z])Q\s*(\d+)/g, (_, d) => `キュー${smallNumberToJapanese(Number(d))}`)
    .replace(/(?:STEP|ステップ)\s*(\d+)/gi, (_, d) => `ステップ${smallNumberToJapanese(Number(d))}`)
    .replace(/(\d+)\s*%/g, (_, d) => `${smallNumberToJapanese(Number(d))}パーセント`)
    .replace(/(?<![A-Za-z])SNS(?![A-Za-z])/g, 'エスエヌエス')
    .replace(/(?<![A-Za-z])AI(?![A-Za-z])/g, 'エーアイ')
    .replace(/(?<![A-Za-z])PDF(?![A-Za-z])/g, 'ピーディーエフ')
    .replace(/(?<![A-Za-z])WPM(?![A-Za-z])/g, 'ダブリューピーエム')
    .replace(/(?<![A-Za-z])DMN(?![A-Za-z])/g, 'ディーエムエヌ')
    .replace(/(?<![A-Za-z])SVOC(?![A-Za-z])/g, 'エスブイオーシー')
    // Clean excess commas while keeping natural rhythm and ! / ? intonation intact
    .replace(/\s+/g, '')
    .replace(/、{2,}/g, '、')
    .replace(/、([。！？!?])/g, '$1')
    .replace(/([。！？!?])、/g, '$1')
    .replace(/^[、。]+/, '')
    .trim();
  return s;
}

/**
 * Converts a Japanese speech chunk into accurate hiragana/katakana reading using:
 * 1. Curated university-exam / classical-JP / Kanbun reading dictionary
 * 2. Historical kana -> modern kana conversion (歴史的仮名遣い対応)
 * 3. `kuromoji` IPAdic morphological analysis for all remaining Kanji (zero Kanji misreads!)
 *
 * Particles (`は`, `へ`, `を`) and Katakana loanwords are kept natural for Supertonic-3 `<ja>`.
 */
export async function convertJapaneseChunkToAccurateReading(jaText: string): Promise<string> {
  const pre = preprocessJapaneseForReading(jaText);
  if (!KANJI_RE.test(pre)) {
    return pre;
  }

  try {
    const tokenizer = await getJapaneseTokenizer();
    const tokens = tokenizer.tokenize(pre);
    let out = '';

    for (const tok of tokens) {
      const surface = tok.surface_form;
      if (!KANJI_RE.test(surface)) {
        out += surface;
        continue;
      }

      // Use IPAdic reading for any token containing Kanji so the neural TTS never guesses Kanji readings
      const reading = tok.reading && tok.reading !== '*' ? tok.reading : undefined;
      if (reading) {
        out += katakanaToHiragana(reading);
      } else {
        out += surface;
      }
    }

    // Re-run historical kana pass on the output just in case a classical reading slipped through
    return convertHistoricalKanaToModern(out);
  } catch {
    return pre;
  }
}
