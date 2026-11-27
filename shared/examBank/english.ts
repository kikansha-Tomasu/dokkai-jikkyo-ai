import type { DifficultyLevel } from '../types.ts';
import type { AuthenticExamSpec } from './types.ts';

/**
 * 英語：4難易度それぞれ完全に独立したトピック・CEFR語彙・構文複雑度・大学入試本番スケールの長文
 * - 共通テスト: 5段落・約550 words (CEFR B1-B2, Education & Everyday Learning)
 * - MARCH・関関同立: 6段落・約650 words (CEFR B2, Urban Design & Walkable Cities)
 * - 早慶・旧帝大: 6段落・約750 words (CEFR C1, Cognitive Science, Friction & Civic Judgment)
 * - 東大・京大: 6段落・約840 words (CEFR C1-C2, Philosophy of Language, Translation & Ambiguity)
 */
export function buildEnglishExamSpec(
  difficulty: DifficultyLevel,
  topic: string,
): AuthenticExamSpec {
  const themeNote = topic.trim();

  if (difficulty === 'kyotsu') {
    const titleSuffix = themeNote ? ` (${themeNote})` : '';
    return {
      title: `Why Stepping Back Helps Us Think More Clearly${titleSuffix}`,
      blocks: [
        {
          id: 'p1',
          label: 'P1',
          text: `In everyday life, digital tools make it remarkably easy to obtain quick answers to almost any question. Whether high school students are checking historical dates, translating unfamiliar English expressions, or comparing everyday consumer products, instant search engines and automated summaries save a considerable amount of time. Many classrooms and workplaces now reward rapid responses as a clear sign of efficiency. Because these tools remove so much effort from gathering information, a growing number of people naturally assume that faster access automatically leads to deeper understanding and wiser decisions.`,
          readingAid:
            '日常生活において、デジタルツールはほとんどあらゆる疑問に素早い答えを得ることを驚くほど容易にしている。高校生が歴史の年号を調べたり、見慣れない英語表現を訳したり、身近な商品を比較したりする際、即時検索エンジンや自動要約は相当な時間を節約してくれる。多くの教室や職場では今や、素早い応答が効率性の明確な証しとして評価されている。情報収集からこれほど多くの労力を取り除いてくれるため、アクセスの速さが自動的に深い理解と賢明な判断につながると自然に思い込む人が増えている。',
        },
        {
          id: 'p2',
          label: 'P2',
          text: `However, psychologists who study human learning have repeatedly discovered that ease and speed do not always produce lasting understanding. When readers glance through a neatly packaged summary without struggling to connect ideas on their own, the information feels smooth, familiar, and completely clear in the moment. Yet a week or two later, those same learners frequently forget crucial details or fail to apply the core principle to a slightly different problem. By contrast, investing a modest amount of mental effort—such as testing one's own memory, comparing contrasting viewpoints, or rewriting an explanation in plain words—creates much stronger and more flexible recall.`,
          readingAid:
            'しかし、人間の学習を研究する心理学者は、容易さと速さが必ずしも持続的な理解を生まないことを繰り返し発見してきた。読者が自分で考え同士をつなぐ苦労をせずにきれいにまとめられた要約にさっと目を通すと、その瞬間は情報が滑らかで身近で完全に明快に感じられる。だが一〜二週間後には、同じ学習者が重要な細部を忘れたり、核心の原理を少し異なる問題に応用できなかったりすることが多い。対照的に、自分の記憶を確かめたり、対立する視点を比較したり、平易な言葉で説明を書き直したりする適度な思考の労力を投じる方が、はるかに強く柔軟な記憶定着を生む。',
          underlines: [
            {
              label: '(A)',
              quote: 'ease and speed do not always produce lasting understanding',
            },
          ],
        },
        {
          id: 'p3',
          label: 'P3',
          text: `A recent classroom experiment involving two hundred high school students illustrates this difference clearly. Researchers divided the participants into two equal groups and asked them to study a detailed article about public transportation and traffic congestion. The first group received a short, pre-made bullet list highlighting all the main conclusions, while the second group read the complete passage carefully and wrote a three-sentence summary in their own words. On a factual quiz given immediately after the lesson, both groups achieved nearly identical scores. Two weeks later, however, both groups were asked to evaluate a brand-new urban planning proposal for a neighboring town. On that transfer task, the students who had written their own summaries scored nearly thirty percent higher than the bullet-list group.`,
          readingAid:
            '200人の高校生を対象とした最近の授業実験はこの違いを明快に示している。研究者は参加者を等しく二群に分け、公共交通と交通渋滞に関する詳しい記事を学ぶよう求めた。第1群は主要な結論をすべて強調した既製の短い箇条書きを受け取り、第2群は本文全体を注意深く読んで自分の言葉で3文の要約を書いた。授業直後に行われた事実確認テストでは両群ともほぼ同じ得点を挙げた。しかし2週間後、両群は隣町のまったく新しい都市計画案を評価する課題を与えられた。その応用課題では、自分で要約を書いた生徒が箇条書き群より約30%高い得点を挙げたのである。',
        },
        {
          id: 'p4',
          label: 'P4',
          text: `Of course, this finding does not mean that digital search engines or automated summaries should be banned from schools or daily life. In fact, such tools are extraordinarily helpful for confirming basic background facts, organizing large tables of data, and saving valuable time on routine administrative work. The decisive factor is not whether we use technology, but how and when we bring it into our thinking process. If we immediately turn to automated answers before forming any questions of our own, we lose the opportunity to notice hidden contradictions or gaps in an argument. Conversely, if we use them after thinking independently, they become valuable partners for verifying and expanding our ideas.`,
          readingAid:
            'もちろん、この発見はデジタル検索エンジンや自動要約を学校や日常生活から禁止すべきだという意味ではない。実際、そうしたツールは基本的な背景事実の確認、大規模なデータ表の整理、定型的な事務作業の時間節約に極めて有用である。決定的な要因は技術を使うかどうかではなく、思考の過程のいつどのように取り入れるかだ。自分で問いを立てる前にすぐ自動回答に頼れば、議論の中の隠れた矛盾や欠落に気づく機会を失う。逆に、主体的に考えた後でそれらを使えば、自分たちの考えを検証し広げる貴重な相棒となる。',
          underlines: [
            {
              label: '(B)',
              quote:
                'if we use them after thinking independently, they become valuable partners for verifying and expanding our ideas',
            },
          ],
        },
        {
          id: 'p5',
          label: 'P5',
          text: `In conclusion, developing reliable judgment in a fast-paced digital world requires more than instantaneous access to facts. Teachers, parents, and students alike need to protect small pockets of slow, active engagement—reading full arguments from beginning to end, pausing to ask follow-up questions, and explaining complex concepts aloud without looking at a screen. By balancing convenient digital aids with deliberate mental effort, we can ensure that modern technology genuinely strengthens human thinking rather than quietly replacing it.`,
          readingAid:
            '結論として、変化の速いデジタル社会で確かな判断力を育むには、事実への即時アクセス以上のものが必要である。教師も保護者も生徒も同様に、議論全体を最初から最後まで読み、立ち止まって追加の問いを立て、画面を見ずに複雑な概念を声に出して説明するような、ゆっくりした能動的な取り組みの小さな時間を守る必要がある。便利なデジタル補助と意図的な思考の労力のバランスをとることで、現代の技術が人間の思考を静かに置き換えるのではなく真に強化するようにできるのだ。',
        },
      ],
      choicePool: [
        {
          type: 'choice',
          prompt: 'What does the author imply by underlined part (A)? Choose the best option.',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Reading convenient summaries quickly may feel effortless at first, yet often fails to build durable, transferable knowledge.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Digital search engines usually provide inaccurate historical dates and flawed translations.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Students who study slowly are unable to pass immediate factual quizzes in school.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'True understanding can only be achieved if schools remove all computers and smartphones permanently.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 2 contrasts immediate smooth familiarity ("feels smooth, familiar") with durable, flexible recall after one or two weeks.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Accurately paraphrases the contrast in Paragraph 2.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Not mentioned; the passage never questions factual accuracy of dates.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Paragraph 3 shows both groups scored nearly identically on the immediate quiz.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Directly contradicted by Paragraph 4 ("does not mean... should be banned").' },
          ],
        },
        {
          type: 'choice',
          prompt: 'According to the classroom experiment in Paragraph 3, which statement is TRUE?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Both groups performed similarly right after the lesson, but the summary-writing group scored significantly higher on the delayed transfer task.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'The bullet-list group outperformed the other group on both the immediate quiz and the urban planning evaluation.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Students who read the complete passage scored thirty percent lower on the immediate factual quiz.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'The researchers asked all two hundred students to design a new search engine for public transport.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 3 explicitly contrasts "nearly identical scores" on the immediate quiz with "nearly thirty percent higher" on the two-week delayed transfer task.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Matches both test outcomes in Paragraph 3 accurately.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Reverses the delayed-test winner.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Misreads the thirty percent difference and timing.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Unmentioned distortion of the task.' },
          ],
        },
        {
          type: 'choice',
          prompt: 'What is the main point of Paragraph 4?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Digital tools are valuable when used after independent reflection rather than replacing the initial act of thinking.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Schools should prohibit automated summaries because they serve no useful purpose even for routine work.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Turning to instant answers first is the best way to notice subtle contradictions in an argument.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'Technology has no effect on human thinking regardless of when or how people use it.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 4 opens with concession ("Of course...") and centers on "how and when we bring it into our thinking process."',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Captures the central timing/role distinction in Paragraph 4.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Contradicts "extraordinarily helpful... routine administrative work".' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Opposite of "we lose the opportunity to notice hidden contradictions".' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Contradicts "The decisive factor is how and when".' },
          ],
        },
        {
          type: 'choice',
          prompt: 'Which title best expresses the main idea of the entire passage?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Balancing Instant Digital Tools with Slow, Active Thinking for Lasting Understanding',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Why Public Transportation Experiments Prove Schools Must Abandon Technology',
            },
            {
              id: 'c3',
              label: '③',
              text: 'How Bullet Lists Can Double Students’ Scores on Immediate Classroom Quizzes',
            },
            {
              id: 'c4',
              label: '④',
              text: 'A History of Search Engines and Workplace Efficiency Since the 1990s',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary: 'Synthesizes Paragraphs 1–5 without overstating or narrowing to one example.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Directly mirrors the balanced thesis of Paragraphs 4 and 5.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Overstates and contradicts Paragraph 4.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Factually false and opposite of Paragraph 3.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Not a historical survey.' },
          ],
        },
      ],
      descriptivePool: [
        {
          type: 'descriptive',
          prompt:
            '下線部(B)の代名詞 them / they が指す内容を明らかにしながら、文脈に即して自然な日本語に訳せ（60字以内）。',
          maxChars: 60,
          modelAnswer:
            '主体的に考えた後で検索や要約ツールを使えば、それらは考えを検証し広げる貴重な相棒となる。（44字）',
          scoringRubric: [
            { point: 'them / they ＝デジタル検索・要約ツールを明示または明確に受ける', weight: 15 },
            { point: 'after thinking independently ＋ verifying and expanding our ideas の的確な訳', weight: 15 },
          ],
          explanationSummary: '代名詞の指示先を補い、条件節と主節の対応を自然な日本語に整えます。',
        },
        {
          type: 'descriptive',
          prompt:
            '最終段落で筆者が提言している「デジタルツールとの望ましい向き合い方」を、日本語で60字以内で説明せよ。',
          maxChars: 60,
          modelAnswer:
            '便利なデジタル補助と、議論を通読し問いを立てて説明する能動的な思考の労力との均衡を保つ向き合い方。（50字）',
          scoringRubric: [
            { point: '便利なデジタルツールと意図的な思考労力のバランス', weight: 15 },
            { point: '議論全体を読む・問いを立てる・自分の言葉で説明する能動的取り組み', weight: 15 },
          ],
          explanationSummary: 'Paragraph 5 の "balancing convenient digital aids with deliberate mental effort" を核にまとめます。',
        },
        {
          type: 'descriptive',
          prompt:
            '第3段落の実験で、2週間後の課題において自分で要約を書いた群が高得点を取った背景を、第2段落の議論から60字以内で説明せよ。',
          maxChars: 60,
          modelAnswer:
            '自分の言葉で考えを結び付け直す適度な思考の労力をかけたことで、未知の課題へ応用できる柔軟な記憶が定着したから。（57字）',
          scoringRubric: [
            { point: '自分の言葉でまとめる適度な思考の労力（mental effort）', weight: 15 },
            { point: '未知の課題へ応用できる強固で柔軟な記憶定着', weight: 15 },
          ],
          explanationSummary: 'Paragraph 2 の原理と Paragraph 3 の実証結果を因果で結びます。',
        },
      ],
    };
  }

  if (difficulty === 'march_kankandoritsu') {
    const titleSuffix = themeNote ? ` (${themeNote})` : '';
    return {
      title: `The Quiet Architecture of Walkable Cities${titleSuffix}`,
      blocks: [
        {
          id: 'p1',
          label: 'P1',
          text: `For much of the twentieth century, urban planners across the industrialized world treated cities primarily as machines for moving vehicles as swiftly as possible. Wide avenues, multi-lane highways, and sprawling suburban shopping centers were celebrated as unmistakable symbols of modern prosperity, while narrow neighborhood streets came to be dismissed as outdated obstacles to economic growth. Under this automobile-centered vision, the success of a district was measured almost exclusively by traffic throughput—how many cars could cross an intersection per hour without delay, and how effortlessly motorists could find parking right beside their destinations. Pedestrians, though still present, were gradually pushed to the narrow margins of urban design and treated as an afterthought.`,
          readingAid:
            '20世紀の大半を通じて、先進各国の都市計画家は都市を主として車両を可能な限り速く移動させる機械として扱ってきた。広い大通り、複数車線の高速道路、郊外に広がるショッピングセンターは近代的繁栄の紛れもない象徴として称賛され、狭い地域の通りは経済成長を阻む時代遅れの障害物とみなされるようになった。この自動車中心の構想のもとでは、地区の成功はほぼ専ら交通処理量——1時間に何台の車が遅延なく交差点を通過できるか、運転手が目的地のすぐ脇にどれほど容易に駐車できるか——によって測られた。歩行者はなお存在していたものの、都市設計の狭い周縁へと徐々に追いやられ、後回しに扱われたのである。',
        },
        {
          id: 'p2',
          label: 'P2',
          text: `In recent decades, however, architects, public-health researchers, and municipal economists have begun questioning that legacy, pointing out that cities optimized solely for speed often sacrifice vitality. A street lined with blank concrete parking structures and wide turning lanes may allow motorists to commute five minutes faster, yet it gives people almost no reason to linger, converse, or even notice their neighbors. By contrast, walkable districts characterized by mixed-use buildings, shaded sidewalks, ground-floor cafés, and small storefront windows generate what sociologists call "casual public trust"—the quiet, durable sense of safety and belonging that emerges when residents repeatedly cross paths in everyday routines.`,
          readingAid:
            'しかしここ数十年で、建築家や公衆衛生研究者、都市経済学者はその遺産に疑問を呈し始め、速度のみに最適化された都市はしばしば活力を犠牲にしていると指摘している。無機質なコンクリートの駐車場や広い右左折車線が並ぶ通りは運転手の通勤を5分縮めるかもしれないが、人々が立ち止まり、語らい、隣人に気づくことさえする理由をほとんど与えない。対照的に、複合用途の建物、木陰のある歩道、一階の喫茶店、小さな商店の窓を特徴とする歩きやすい地区は、社会学者が「何気ない公共的信頼」と呼ぶもの——住民が日常の習慣の中で繰り返しすれ違うことで生まれる静かで持続的な安心感と帰属意識——を生み出すのである。',
          underlines: [
            {
              label: '(A)',
              quote: 'cities optimized solely for speed often sacrifice vitality',
            },
          ],
        },
        {
          id: 'p3',
          label: 'P3',
          text: `Evidence from several mid-sized European and Japanese cities reinforces this observation in unexpected economic ways. When city councils in Pontevedra, Spain, and parts of Toyama, Japan, restricted private cars in historic cores and invested heavily in frequent streetcars, accessible tram stops, and tree-lined walkways, local merchants initially feared a sharp and permanent drop in customers. Yet within three years, independent shops along pedestrianized corridors reported steady increases in both foot traffic and retail sales, consistently outperforming comparable car-dependent strips on the outskirts. Because people walking at five kilometers per hour naturally pause to browse displays, greet familiar clerks, and enter cafés spontaneously, slower movement translated directly into richer commercial exchange.`,
          readingAid:
            '欧州や日本の中規模都市からの実証データは、この観察を予想外の経済的側面からも裏づけている。スペインのポンテベドラや日本の富山市の一部で、市議会が歴史的中心部への自家用車乗り入れを制限し、高頻度の路面電車や使いやすい電停、並木のある歩道へ大きく投資した当初、地元商店主は客足の急減と恒久的な落ち込みを恐れた。だが3年以内に、歩行者優先回廊沿いの独立商店は通行量と小売売上の双方で着実な増加を報告し、郊外の車依存型商業地区を一貫して上回った。時速5キロで歩く人々は自然と陳列を眺めて立ち止まり、顔見知りの店員に挨拶し、ふらりと喫茶店へ入るため、遅い移動の方が豊かな商業交流へと直結したのである。',
        },
        {
          id: 'p4',
          label: 'P4',
          text: `Beyond commerce, the physical texture of a neighborhood shapes psychological well-being in ways that rarely appear on conventional balance sheets. Behavioral studies indicate that residents living in visually varied, pedestrian-friendly quarters experience lower rates of chronic loneliness and report stronger attachment to their communities than peers residing in isolated cul-de-sacs. Walking daily past familiar bakeries, benches, and pocket parks provides low-pressure social contact—small nods and brief exchanges that demand no formal appointment yet anchor individuals within a shared civic world.`,
          readingAid:
            '商業以上に、地域の物理的な手触りは従来の貸借対照表にはめったに現れないかたちで心理的な幸福感を左右する。行動研究によれば、視覚的変化に富んだ歩行者重視の街区に住む住民は、孤立した袋小路の住宅地に住む同世代に比べ、慢性的な孤独感の割合が低く地域への愛着も強いと報告している。見慣れたパン屋やベンチ、小さな公園の前を毎日歩くことは、気負わない社会的接触——正式な約束を必要とせず、それでいて個人を共有された市民世界につなぎ止める小さな会釈や短い会話——をもたらすのである。',
        },
        {
          id: 'p5',
          label: 'P5',
          text: `Nevertheless, transforming car-oriented cities into human-scale environments is neither simple nor universally welcomed. Critics rightly warn that hastily removing parking spaces without first expanding affordable public transit can place unfair burdens on elderly residents, families with young children, and delivery workers whose livelihoods depend on reliable road access. Furthermore, whenever neighborhoods become more attractive and livable, rising rents can unintentionally displace the very low-income residents and small shopkeepers who gave those streets their character in the first place.`,
          readingAid:
            'とはいえ、車中心の都市を人間尺度の環境へ転換することは容易でもなければ一律に歓迎されるわけでもない。批判者たちは、手頃な公共交通を先に拡充せず性急に駐車場を撤去すれば、高齢者や乳幼児連れの家庭、安定した道路アクセスに生計を依存する配送業者へ不当な負担を強いると正当に警告している。さらに、街区が魅力的で住みやすくなるたびに、家賃の高騰がそもそもその通りに個性を与えていた低所得住民や小規模商店主自身を意図せず追い出してしまうこともある。',
          underlines: [
            {
              label: '(B)',
              quote:
                'rising rents can unintentionally displace the very low-income residents and small shopkeepers who gave those streets their character in the first place',
            },
          ],
        },
        {
          id: 'p6',
          label: 'P6',
          text: `Designing truly walkable cities therefore demands more than widening sidewalks or planting trees; it requires coordinating transportation equity, housing affordability, and small-business protection alongside street geometry. Rather than imagining an absolute war between automobiles and pedestrians, forward-looking planners increasingly focus on matching speed to context—allowing rapid transit where distance matters, while preserving calm, porous streets where daily life unfolds. In doing so, cities reclaim their oldest purpose: serving not merely as corridors to pass through, but as shared places worth inhabiting.`,
          readingAid:
            'したがって真に歩きやすい都市を設計するには、歩道を広げたり木を植えたりするだけでは不十分であり、街路の幾何学設計と並行して交通の公平性、住宅の手頃さ、小規模事業者の保護を連携させることが求められる。自動車と歩行者の全面戦争を想定するのではなく、先見的な計画家は文脈に応じた速度の適合へますます焦点を当てている——距離が重要な場では高速輸送を活かしつつ、日常が営まれる場では穏やかで開かれた通りを守るのである。そうすることで都市は最も古い本来の目的、すなわち単なる通過回廊ではなく住まうに値する共有の場としての役割を取り戻すのだ。',
        },
      ],
      choicePool: [
        {
          type: 'choice',
          prompt: 'Which statement best paraphrases what the author means by underlined part (A)?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Urban environments engineered exclusively for rapid vehicle flow tend to erode the everyday human interaction and street life that make communities thrive.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Cities with multi-lane highways always suffer from worse traffic congestion than historic pedestrian zones.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Commuters who save five minutes by driving prefer blank concrete garages over shaded sidewalks.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'Modern economic growth is impossible unless every private vehicle is removed from metropolitan areas.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 2 explains (A) immediately afterward: blank garages cut commute times slightly yet eliminate reasons to linger, converse, and build casual public trust.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Captures the contrast between traffic speed and street vitality/public trust.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Paragraph 2 concedes driving can be five minutes faster; congestion is not the argument here.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Misattributes preference not stated in the passage.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Extreme claim contradicted by Paragraph 6.' },
          ],
        },
        {
          type: 'choice',
          prompt:
            'What unexpected outcome occurred after Pontevedra and parts of Toyama restricted private cars in their city centers (Paragraph 3)?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Despite merchants’ initial anxiety, independent shops along pedestrian corridors saw higher foot traffic and sales than comparable car-dependent areas.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Most local shopkeepers went bankrupt within three years and relocated to suburban shopping strips.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Pedestrians moved faster than five kilometers per hour, leaving cafés and retail displays untouched.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'City councils reversed the car restrictions because streetcar investments failed to attract riders.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 3 contrasts merchants’ initial fear with the actual three-year rise in foot traffic and sales along pedestrianized corridors.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Matches Paragraph 3 evidence precisely.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Opposite of the reported steady increases.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Distorts walking speed and commercial effect.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Not mentioned in the text.' },
          ],
        },
        {
          type: 'choice',
          prompt: 'Which of the following can be inferred from Paragraphs 5 and 6?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Physical street redesign alone can backfire socially unless paired with accessible public transit and policies that keep housing and retail affordable.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Elderly residents and delivery workers are universally opposed to every form of public transportation.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Forward-looking urban planners aim to eliminate rapid long-distance transit altogether in favor of narrow alleys.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'Chronic loneliness can be cured solely by widening sidewalks regardless of rent levels.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 5 highlights transit access and rent displacement risks; Paragraph 6 concludes that geometry must be coordinated with equity and affordability.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Synthesizes the warning in P5 and the policy conclusion in P6.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'They object to removing parking *without* expanding affordable transit.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Paragraph 6 explicitly endorses rapid transit where distance matters.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Contradicts "demands more than widening sidewalks".' },
          ],
        },
        {
          type: 'choice',
          prompt: 'In Paragraph 4, what role do "small nods and brief exchanges" play in walkable neighborhoods?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'They offer informal, low-pressure social ties that reduce isolation and anchor residents in a shared community.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'They replace the need for conventional municipal balance sheets and economic statistics.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'They require formal neighborhood appointments scheduled through local bakeries.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'They occur mainly in suburban cul-de-sacs where traffic noise is absent.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 4 explicitly defines them as "low-pressure social contact... that demand no formal appointment yet anchor individuals within a shared civic world."',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Faithfully paraphrases Paragraph 4.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Misreads the balance-sheet metaphor.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Opposite of "demand no formal appointment".' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Cul-de-sacs are contrasted as isolated.' },
          ],
        },
      ],
      descriptivePool: [
        {
          type: 'descriptive',
          prompt:
            '下線部(B) "rising rents can unintentionally displace the very low-income residents and small shopkeepers who gave those streets their character in the first place" を自然な日本語に訳せ（80字以内）。',
          maxChars: 80,
          modelAnswer:
            '家賃の高騰が、そもそもその通りに個性を与えていたまさに当の低所得住民や小規模商店主を意図せず追い出してしまうことがある。（61字）',
          scoringRubric: [
            { point: 'rising rents can unintentionally displace（家賃高騰が意図せず追い出すことがある）', weight: 11 },
            { point: '強調の the very（まさに当の〜）のニュアンス', weight: 10 },
            { point: '関係代名詞節 who gave those streets their character in the first place（そもそも通りに個性を与えていた）', weight: 14 },
          ],
          explanationSummary:
            '強調表現 "the very ..." と "in the first place"（そもそも）、関係代名詞節の修飾構造を自然な日本語へ落とし込みます。',
        },
        {
          type: 'descriptive',
          prompt:
            '第5・第6段落を踏まえ、真に歩きやすい都市を実現するために歩道拡幅や植樹以外に何が必要だと筆者は述べているか、日本語で80字以内で説明せよ。',
          maxChars: 80,
          modelAnswer:
            '手頃な公共交通の拡充による交通の公平性、家賃高騰への住宅対策、小規模事業者の保護を連携させ、場所の文脈に応じて速度を使い分ける設計。（68字）',
          scoringRubric: [
            { point: '交通の公平性（手頃な公共交通の拡充）', weight: 11 },
            { point: '住宅の手頃さ・小規模事業者の保護', weight: 12 },
            { point: '文脈に応じた速度の使い分け（高速輸送と穏やかな通りの両立）', weight: 12 },
          ],
          explanationSummary: 'Paragraph 6 の協調施策3点と "matching speed to context" を漏れなくまとめます。',
        },
        {
          type: 'descriptive',
          prompt:
            '第3段落のポンテベドラや富山市の事例で、歩行者優先化がむしろ商業売上を伸ばした理由を日本語で70字以内で説明せよ。',
          maxChars: 70,
          modelAnswer:
            '時速5キロで歩く人々は自然と店頭の陳列を眺めて立ち止まり喫茶店などへ立ち寄るため、遅い移動の方が豊かな商業交流を生んだから。（64字）',
          scoringRubric: [
            { point: '歩行速度（時速5キロ）ゆえに陳列を眺め立ち止まる行動', weight: 15 },
            { point: '遅い移動が豊かな商業交流・店舗利用に結びついたこと', weight: 15 },
          ],
          explanationSummary: 'Paragraph 3 最終文の因果（Because...）を的確に整理します。',
        },
      ],
    };
  }

  if (difficulty === 'sokei_kyutei') {
    const titleSuffix = themeNote ? ` (${themeNote})` : '';
    return {
      title: `Beyond Instant Answers: Friction, Memory, and Civic Judgment${titleSuffix}`,
      blocks: [
        {
          id: 'p1',
          label: 'P1',
          text: `Across contemporary institutions, technological systems have been engineered to minimize latency between a question and its resolution. Automated recommendations, predictive summaries, and instant translations promise to liberate human beings from cognitive drudgery so that greater energy may be devoted to creative deliberation and strategic foresight. In policy circles, corporate boardrooms, and university laboratories alike, speed of synthesis is frequently equated with intellectual rigor, while hesitation is interpreted as a symptom of inefficiency that smarter software ought to cure. Even educational dashboards now monitor how rapidly learners click through readings and reach approved conclusions, rewarding brisk completion over sustained perplexity. Rarely does an organization pause to ask whether eliminating every obstacle in the path of comprehension quietly alters the very quality of the comprehension itself.`,
          readingAid:
            '現代のさまざまな制度において、技術システムは疑問から解決までの遅延を最小化するよう設計されてきた。自動推薦、予測要約、即時翻訳は、人間を認知的な単純作業から解放し、創造的な熟慮と戦略的見通しにより多くのエネルギーを割けるようにすると約束している。政策の場でも企業の役員室でも大学の研究室でも、総合の速さはしばしば知的厳密さと同一視され、ためらいはより賢いソフトウェアで治すべき非効率の症状と解釈されている。教育用ダッシュボードでさえ学習者がどれほど素早く資料を読み終え承認済みの結論へ達するかを計測し、持続的な熟考より手早い完了を称えるようになった。理解の途上にあるあらゆる障害を取り除くことが、理解そのものの質を静かに変えてしまうのではないかと立ち止まって問う組織はほとんどない。',
        },
        {
          id: 'p2',
          label: 'P2',
          text: `Yet cognitive psychologists studying how durable expertise develops point to a stubborn paradox that defies everyday intuition. When learners encounter controlled resistance—having to reconstruct an argument from memory, reconcile conflicting datasets, or wrestle through an ambiguous primary text without external hints—the brain invests greater metabolic effort in forging dense relational networks across concepts. Researchers term this mechanism "desirable difficulty," noting that slight cognitive friction acts as a biological signal telling memory systems that the underlying structure is worth consolidating. By contrast, seamless summaries that pre-digest every nuance produce a comforting fluency that rarely survives once the scaffolding is removed. What feels like effortless mastery during passive consumption frequently masks fragile retention that collapses the moment an unfamiliar variable is introduced.`,
          readingAid:
            'しかし、持続的な専門性がどのように発達するかを研究する認知心理学者は、日常的直感に反する根強い逆説を指摘する。学習者が適度な抵抗に直面するとき——外部のヒントなしに記憶から議論を再構成し、矛盾するデータ群を突き合わせ、曖昧な一次資料と格闘するとき——脳は概念間の緻密な関係ネットワークを築くためにより大きな代謝エネルギーを投じる。研究者はこの仕組みを「望ましい困難」と呼び、適度な認知的摩擦が記憶システムに対して背後の構造を定着させる価値があると伝える生物学的信号として働くと指摘している。対照的に、あらゆるニュアンスをあらかじめ消化してしまう滑らかな要約は、心地よい流暢さを生み出すものの、その足場が外れるとほとんど維持されない。受動的な消費の最中に楽な習熟と感じられるものは、未知の変数が導入された瞬間に崩れ去る脆い定着を覆い隠していることが多いのである。',
          underlines: [
            {
              label: '(A)',
              quote:
                'seamless summaries that pre-digest every nuance produce a comforting fluency that rarely survives once the scaffolding is removed',
            },
          ],
        },
        {
          id: 'p3',
          label: 'P3',
          text: `A longitudinal field study conducted across three public universities illustrates how subtly this dynamic operates beyond controlled laboratory settings. Graduate students assigned to evaluate complex environmental impact reports were divided into two comparable cohorts: one received algorithmically condensed briefs highlighting key findings prior to seminar discussion, whereas the other had to annotate raw primary documents and draft short analytical outlines independently. Although the first cohort answered factual recall items slightly faster on the day of the seminar and reported higher confidence in their grasp of the material, the second cohort dramatically outperformed them three weeks later when asked to critique an unfamiliar policy proposal containing subtle methodological flaws.`,
          readingAid:
            '3つの公立大学で行われた縦断的フィールド研究は、この力学が統制された実験室の外でいかに繊細に働くかを示している。複雑な環境影響報告書を評価する課題を与えられた大学院生は同質の2群に分けられた。一方の群はゼミ討論の前に主要知見を強調するアルゴリズム圧縮要約を受け取り、もう一方の群は一次資料に直接注釈を付け独自に短い分析アウトラインを作成した。第1群は討論当日の事実再生問題でわずかに速く答え内容把握への自信も高く報告したものの、3週間後に微妙な方法論的欠陥を含む未知の政策案を批評する課題では、第2群が大きく上回ったのである。',
        },
        {
          id: 'p4',
          label: 'P4',
          text: `The divergence extended beyond academic performance to the tone of collective debate. Observers who transcribed the seminar sessions noticed that students primed with identical condensed briefs tended to converge rapidly around a single framing of the issue, echoing the vocabulary of the summary and treating omitted uncertainties as settled facts. Those who had struggled independently with the raw reports, on the other hand, arrived with noticeably different interpretations of where the evidence was weakest. Not only did their discussions last longer, but they also uncovered hidden assumptions that neither the original authors nor the automated brief had explicitly flagged.`,
          readingAid:
            'この差は学業成績にとどまらず、集団討論の質にも及んでいた。ゼミ討論を書き起こした観察者たちは、同一の圧縮要約をあらかじめ読んだ学生ほど、要約の語彙を反復しながら単一の問題設定へ急速に収束し、省略された不確実性を既決の事実として扱う傾向があることに気づいた。一方、一次報告書と独自に格闘した学生たちは、証拠のどこが最も弱いかについて目立って異なる解釈を携えて臨んだ。彼らの議論は長く続いただけでなく、原著者も自動要約も明示していなかった隠れた前提を掘り起こすことにもなったのである。',
        },
        {
          id: 'p5',
          label: 'P5',
          text: `Still, it would be shortsighted to romanticize inefficiency or reject analytical software altogether. Rapid retrieval systems excel at locating peripheral references across sprawling archives, flagging subtle statistical anomalies across thousands of clinical or fiscal records, and freeing researchers from purely mechanical transcription that adds little conceptual insight. What matters is not whether automation enters the intellectual workflow, but at which precise stage it intervenes. When algorithms replace the initial act of framing a question, they quietly narrow the horizon of inquiry by deciding in advance which details count as signal and which as noise; when they are summoned after a human mind has already wrestled with primary ambiguity, they serve as powerful amplifiers rather than substitutes.`,
          readingAid:
            'それでも、非効率を美化し分析ソフトウェアを全面拒絶するのは近視眼的であろう。高速検索システムは広大なアーカイブから周辺文献を特定し、数千件の臨床・財政記録にまたがる微細な統計的異常を検出し、概念的洞察をほとんど生まない純粋に機械的な書き起こしから研究者を解放する点で優れている。重要なのは自動化が知的作業工程に入るかどうかではなく、どの正確な段階で介入するかである。アルゴリズムが問いを立てる最初の行為を代替すると、どの細部を信号としどれを雑音とみなすかを事前に決定することで、探究の地平を静かに狭めてしまう。人間の頭脳がまず一次的な曖昧さと格闘した後に呼び出されるとき、それは代替物ではなく強力な増幅装置として機能する。',
          underlines: [
            {
              label: '(B)',
              quote:
                'When algorithms replace the initial act of framing a question, they quietly narrow the horizon of inquiry',
            },
          ],
        },
        {
          id: 'p6',
          label: 'P6',
          text: `Ultimately, safeguarding critical judgment in an era of ubiquitous acceleration requires deliberate institutional design rather than nostalgic appeals to individual willpower. Universities, newsrooms, and civic assemblies must resist treating frictionless convenience as an unqualified virtue and instead preserve protected intervals for slow reading, skeptical questioning, and unhurried debate. Only by keeping a modest degree of productive resistance alive within public workflows can a democratic society ensure that the speed of its instruments does not outpace the maturity of its citizens' understanding.`,
          readingAid:
            '最終的に、至る所で加速が進む時代に批判的判断力を守るには、個人の意志力への懐古的な訴えかけではなく意図的な制度設計が不可欠である。大学、報道機関、市民の議論の場は、摩擦のない利便性を無条件の美徳とみなす誘惑に抗い、遅い読書、懐疑的な問い直し、急かされない討論のための守られた時間を確保せねばならない。公共の業務工程の中に適度な生産的抵抗を生かし続けて初めて、民主社会は道具の速度が市民の理解の成熟を追い越さないようにできるのである。',
        },
      ],
      choicePool: [
        {
          type: 'choice',
          prompt:
            'What paradox is captured by underlined part (A) and the longitudinal study in Paragraphs 2–3?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Pre-digested summaries induce an immediate illusion of fluency and high confidence, yet fail to build the transferable critical judgment needed when external prompts are gone.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Learners who annotate raw primary documents perform poorly on delayed evaluations because metabolic effort exhausts their long-term memory.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Algorithmically condensed briefs consistently help students detect subtle methodological flaws three weeks after reading.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'Higher self-reported confidence immediately after a seminar reliably predicts superior performance on unfamiliar policy critiques.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraphs 2 and 3 align "comforting fluency / higher confidence" with fragile retention, contrasted against desirable difficulty and delayed transfer performance.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Integrates Paragraph 2 paradox with Paragraph 3 confidence vs delayed-performance gap.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Reverses the actual metabolic-effort mechanism and delayed outcome.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Opposite of the field-study results.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'The study proves immediate confidence can be misleading.' },
          ],
        },
        {
          type: 'choice',
          prompt:
            'According to Paragraph 4, how did relying on identical condensed briefs affect seminar discussions?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'It narrowed collective debate toward a single vocabulary and framing, causing omitted uncertainties to be accepted uncritically as settled facts.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'It encouraged students to challenge the original authors’ hidden assumptions more aggressively than the raw-document cohort.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'It lengthened discussions unnecessarily because students could not agree on basic factual details.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'It produced no measurable difference in seminar dialogue compared with reading primary texts.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Paragraph 4 details rapid convergence around one framing, echoing summary vocabulary, and treating omitted uncertainties as settled facts.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Directly reflects Paragraph 4 observations.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Attributes the primary-document cohort’s achievement to the brief cohort.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'It was the raw-document group whose discussions lasted longer.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Contradicts "The divergence extended beyond academic performance".' },
          ],
        },
        {
          type: 'choice',
          prompt: 'Which statement best reflects the author’s conclusion in Paragraphs 5 and 6?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'Institutions should design workflows that deploy software after independent human inquiry while protecting deliberate intervals of productive resistance.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'Individual willpower alone is sufficient to resist ubiquitous acceleration without changing university or newsroom practices.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'Analytical software is incapable of detecting statistical anomalies and should be removed from research workflows.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'Frictionless convenience is an unqualified democratic virtue whenever it speeds up public assemblies.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'Combines Paragraph 5’s stage-of-intervention principle with Paragraph 6’s institutional design for productive resistance.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Accurately unites P5 and P6.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'Paragraph 6 explicitly says "rather than nostalgic appeals to individual willpower".' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Paragraph 5 praises software for flagging statistical anomalies.' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Directly negated in Paragraph 6.' },
          ],
        },
        {
          type: 'choice',
          prompt: 'Why does the author use the inverted sentence "Not only did their discussions last longer..." in Paragraph 4?',
          choices: [
            {
              id: 'c1',
              label: '①',
              text: 'To emphasize that grappling with raw reports yielded substantive analytical depth—uncovering hidden assumptions—not merely longer talk time.',
            },
            {
              id: 'c2',
              label: '②',
              text: 'To criticize the primary-document cohort for wasting valuable seminar hours on minor wording disputes.',
            },
            {
              id: 'c3',
              label: '③',
              text: 'To prove that automated briefs already flagged every assumption the original authors left implicit.',
            },
            {
              id: 'c4',
              label: '④',
              text: 'To contrast laboratory experiments with corporate boardrooms discussed in Paragraph 1.',
            },
          ],
          correctChoiceId: 'c1',
          modelAnswer: '①',
          explanationSummary:
            'The inversion "Not only did... but they also uncovered hidden assumptions..." highlights the qualitative intellectual payoff of independent reading.',
          choiceBreakdowns: [
            { choiceId: 'c1', verdict: 'correct', reason: 'Captures both the grammatical emphasis and rhetorical intent.' },
            { choiceId: 'c2', verdict: 'wrong', reason: 'The tone is strongly positive, not critical.' },
            { choiceId: 'c3', verdict: 'wrong', reason: 'Text says "neither the original authors nor the automated brief had explicitly flagged".' },
            { choiceId: 'c4', verdict: 'wrong', reason: 'Misses the immediate paragraph contrast.' },
          ],
        },
      ],
      descriptivePool: [
        {
          type: 'descriptive',
          prompt:
            '下線部(B) "When algorithms replace the initial act of framing a question, they quietly narrow the horizon of inquiry" を、第4・第5段落の文脈を踏まえて自然な日本語に訳せ（80字以内）。',
          maxChars: 80,
          modelAnswer:
            'アルゴリズムが問いを立てる最初の行為を代替してしまうと、それは探究の地平を静かに狭めてしまう。（47字）',
          scoringRubric: [
            { point: 'replace the initial act of framing a question（問いを立てる最初の行為を代替する）', weight: 12 },
            { point: 'they＝アルゴリズムを明確に受ける', weight: 10 },
            { point: 'quietly narrow the horizon of inquiry（探究の地平・視野を静かに狭める）', weight: 13 },
          ],
          explanationSummary:
            '"framing a question"（問いの枠組みを立てること）と比喩 "narrow the horizon of inquiry" を自然な日本語に整えます。',
        },
        {
          type: 'descriptive',
          prompt:
            '第5・第6段落の議論を踏まえ、アルゴリズムの加速時代に批判的判断力を守るために必要な「技術との関わり方」と「制度設計」を日本語で100字以内で説明せよ。',
          maxChars: 100,
          modelAnswer:
            '技術を全否定せず、人間がまず一次的な曖昧さと格闘して問いを立てた後の増幅装置として活用するとともに、個人の意志頼みでなく組織の工程に遅い読書や懐疑的討論など生産的抵抗の時間を組み込む制度設計。（99字）',
          scoringRubric: [
            { point: '技術の全面拒絶ではなく、人間が曖昧さと格闘した後の増幅装置として介入段階を切り分けること', weight: 12 },
            { point: '個人の意志力任せではなく意図的な制度設計が必要であること', weight: 11 },
            { point: '遅い読書・懐疑的問い直し・生産的抵抗の時間を公共工程に組み込むこと', weight: 12 },
          ],
          explanationSummary:
            'Paragraph 5（介入段階の切り分け・増幅装置）と Paragraph 6（個人の意志力ではなく制度設計・生産的抵抗の保持）を統合します。',
        },
        {
          type: 'descriptive',
          prompt:
            '第4段落で、圧縮要約を読んだ群と一次資料に注釈を付けた群のゼミ討論にどのような質的違いが生じたか、日本語で90字以内で説明せよ。',
          maxChars: 90,
          modelAnswer:
            '要約群は単一の枠組みへ急速に収束し省略された不確実性を既決事実とみなしたのに対し、一次資料群は多様な解釈を持ち寄り原著者も要約も示さなかった隠れた前提を掘り起こした。（86字）',
          scoringRubric: [
            { point: '要約群：単一の枠組みへ収束し省略された不確実性を既決事実扱い', weight: 12 },
            { point: '一次資料群：証拠の弱点について多様な解釈を持ち寄った', weight: 11 },
            { point: '原著者も要約も明示しなかった隠れた前提を発見した', weight: 12 },
          ],
          explanationSummary: 'Paragraph 4 の二群の討論の質的対比を過不足なく整理します。',
        },
      ],
    };
  }

  // todai_kyodai: 6 paragraphs, ~835 words, CEFR C1-C2 Philosophy of Language & Epistemology
  const titleSuffix = themeNote ? ` (${themeNote})` : '';
  return {
    title: `The Unfinished Map: Translation, Ambiguity, and Human Understanding${titleSuffix}`,
    blocks: [
      {
        id: 'p1',
        label: 'P1',
        text: `To translate a sentence from one language into another is often imagined, by those who have never lingered over a stubborn idiom, as an exercise in transparent substitution—finding the exact lexical coin in the target currency that matches the face value of the original. Modern engineering has lent fresh prestige to this assumption: neural translation models now render technical manuals, legal briefs, and diplomatic statements across dozens of tongues in milliseconds, producing prose so grammatically smooth that the seams between languages appear to vanish. Yet anyone who has attempted to carry a poem, a joke, or a philosophical treatise across linguistic borders knows that smoothness can be the most seductive form of betrayal. What disappears first in an effortless rendering is rarely the literal proposition; it is the subtle friction of a culture's history echoing beneath its words.`,
        readingAid:
          'ある言語の文を別の言語へ翻訳することは、手強い慣用表現の前で立ち止まったことのない人々には、しばしば透明な置換作業——原文の額面価値と一致する厳密な語彙硬貨を目標言語の通貨に見つける作業——のように想像されている。現代の工学はこの前提に新たな威信を与えた。ニューラル翻訳モデルは今や技術文書、法律趣意書、外交声明を数十の言語間で瞬時に変換し、言語間の継ぎ目が消え去ったかのように見えるほど文法的に滑らかな散文を生み出す。しかし詩や冗談、哲学論文を言語の境界を越えて運ぼうとしたことのある者なら誰でも、滑らかさこそが最も魅惑的な裏切りの形態になり得ることを知っている。苦労のない訳文で最初に消え去るのは文字どおりの命題ではない。語の下に響くある文化の歴史の繊細な摩擦なのである。',
      },
      {
        id: 'p2',
        label: 'P2',
        text: `Consider why a single word seldom maps cleanly onto its supposed twin elsewhere. Languages do not merely attach interchangeable labels to a pre-sorted inventory of universal objects; rather, each language carves continuous human experience along historically contingent lines, bundling shades of emotion, social obligation, bodily sensation, and collective memory in ways no other tongue reproduces identically. Where one language draws a sharp conceptual boundary between voluntary solitude and involuntary isolation, another may fold both into a single term quietly colored by seasonal nostalgia or moral restraint. Even grammatical tense and honorific verbs compel speakers to attend to distinct dimensions of responsibility and hierarchy before a sentence is even completed. Consequently, the translator works less like a clerk exchanging identical bills than like a cartographer projecting a curved globe onto a flat sheet of paper: every projection preserves certain proportions only by inevitably distorting others.`,
        readingAid:
          '一つの単語が別の言語の対応語とされる語に滅多にきれいに重ならない理由を考えてみよう。言語はあらかじめ分類された普遍的対象の目録へ交換可能なラベルを貼っているだけではない。むしろそれぞれの言語は、連続的な人間の経験を歴史的に偶然な線に沿って切り分け、他のいかなる言語も同一には再現しない仕方で感情や社会的義務、身体感覚、集合的記憶の陰影を束ねている。ある言語が自発的な孤独と不本意な孤立のあいだに鋭い概念的境界を引くところで、別の言語は双方を季節的な郷愁や道徳的節制を帯びた一語へ静かに折り畳むかもしれない。文法上の時制や敬語動詞でさえ、文が完成する前から話者に責任や上下関係の異なる側面へ注意を向けさせる。それゆえ翻訳者は同一の紙幣を両替する窓口係というより、丸い地球を平面の紙へ投影する地図製作者のように働く。あらゆる投影法は一定の比率を保つ代わりに、必然的に別の比率を歪めることによってのみ成り立つのである。',
        underlines: [
          {
            label: '(A)',
            quote:
              'every projection preserves certain proportions only by inevitably distorting others',
          },
        ],
      },
      {
        id: 'p3',
        label: 'P3',
        text: `From an efficiency-driven standpoint, this unavoidable residue of untranslatability looks like a regrettable flaw—noise in the channel awaiting better algorithms or a single standardized global vernacular. Philosopher Barbara Cassin and generations of comparative philologists, however, have proposed a strikingly opposite interpretation. Far from blocking mutual comprehension, the points where a translation stalls—where a footnote becomes necessary or a borrowed word resists domesticating polish—are precisely the crevices through which speakers glimpse the limits of their own conceptual habits. When a foreign text reads as though it had originally been composed in our native idiom, it flatters us into believing that the rest of the world already thinks just as we do.`,
        readingAid:
          '効率主導の立場から見れば、この避けられない翻訳不可能性の残余は、より優れたアルゴリズムや単一の標準化された世界共通語を待つ通信路の雑音、すなわち遺憾な欠陥のように見える。しかし哲学者バルバラ・カッサンや幾世代もの比較文献学者たちは、驚くほど正反対の解釈を提示してきた。相互理解を阻むどころか、翻訳が行き詰まる地点——脚注が必要になったり借用語が自国語風の洗練に抵抗したりする地点——こそが、話者が自らの概念的習慣の限界を垣間見る裂け目なのである。外国語のテクストがまるで最初から自分たちの母語で書かれたかのように読めるとき、それは世界の他の人々もすでに自分たちと同じように考えているのだという心地よい錯覚へ私たちを誘い込む。',
        underlines: [
          {
            label: '(B)',
            quote:
              'When a foreign text reads as though it had originally been composed in our native idiom, it flatters us into believing that the rest of the world already thinks just as we do',
          },
        ],
      },
      {
        id: 'p4',
        label: 'P4',
        text: `Nor is this phenomenon confined to crossing national languages; the same quiet negotiation unfolds whenever two people sharing the very same dictionary attempt to understand one another across differences of generation, vocation, or private grief. Because identical words accumulate divergent personal histories inside each speaker—the word "home," for instance, summoning warmth for one listener and displacement for another—all genuine dialogue is already an act of imperfect translation. To assume that one has instantaneously grasped another person's meaning simply because every syllable sounded familiar is to confuse lexical recognition with lived comprehension. True listening begins not when conversation flows without effort, but at the moment we register a faint dissonance—a humbling realization that the other speaker's internal map does not quite align with our own.`,
        readingAid:
          'しかもこの現象は国語を越える場面に限られない。まったく同じ辞書を共有する二人の人間が、世代や職業、個人的な悲嘆の差異を越えて互いに理解し合おうとするときにも、同じ静かな交渉が繰り広げられている。同一の語がそれぞれの話者の内部で異なる個人的履歴を蓄積するため——たとえば「家（ホーム）」という一語がある聞き手には温もりを、別の聞き手には喪失感を呼び起こすように——あらゆる真の対話はすでに不完全な翻訳行為なのである。すべての音節が聞き慣れていたというだけの理由で相手の意図を瞬時に把握したと思い込むことは、語彙の認識を生きられた理解と取り違えることに等しい。真の傾聴は会話が苦労なく流れるときではなく、かすかな不協和——相手の内的地図が自分の地図と完全には重ならないという謙虚な気づき——を感じ取った瞬間に始まるのだ。',
      },
      {
        id: 'p5',
        label: 'P5',
        text: `None of this implies that clarity should be abandoned or that instant translation technologies lack genuine value. In emergency medicine, international trade, and disaster relief, reducing linguistic friction saves lives and opens practical doors that would otherwise remain sealed. What warrants skepticism is the quieter cultural drift that treats frictionless equivalence as the sole benchmark of communication, stripping away the pauses, glosses, and hesitations that remind us we are encountering an irreducible other rather than an echo of ourselves. A map that hides its own distortions behind a glossy finish is far more treacherous than one that openly prints its scale and projection errors in the margin.`,
        readingAid:
          'これらのいずれも、明晰さを放棄すべきだとか即時翻訳技術に真の価値がないとかいうことを意味しない。救急医療、国際貿易、災害救援において言語的摩擦を減らすことは人命を救い、さもなければ閉ざされたままの実務的な扉を開く。懐疑の目を向けるべきなのは、摩擦のない等価性をコミュニケーションの唯一の基準とみなし、私たちが自己の反響ではなく還元不可能な他者に出会っているのだと思い出させてくれる間合いや注釈やためらいを剥ぎ取ってしまう、より静かな文化的傾斜である。光沢のある仕上げの背後に自らの歪みを隠す地図は、縮尺と投影誤差を余白に公然と記した地図よりもはるかに危険なのである。',
        underlines: [
          {
            label: '(C)',
            quote:
              'A map that hides its own distortions behind a glossy finish is far more treacherous than one that openly prints its scale and projection errors in the margin',
          },
        ],
      },
      {
        id: 'p6',
        label: 'P6',
        text: `If human understanding must always remain an unfinished map, its incompleteness is not a failure to be engineered out of existence but the very space in which imagination and humility take root. By refusing to mistake effortless fluency for complete transparency—whether reading across languages or conversing across a kitchen table—we keep alive the curiosity required to revise our assumptions. Understanding another mind is never a finished transaction; it is an ongoing practice of attending to what still resists translation, and of letting that resistance enlarge the borders of our own language.`,
        readingAid:
          'もし人間の理解がつねに未完成の地図にとどまらざるを得ないのだとすれば、その不完全さは工学的に消し去るべき失敗ではなく、想像力と謙虚さが根を下ろすまさにその空間なのである。異言語をまたいで読むときも食卓を挟んで語り合うときも、苦労のない流暢さを完全な透明性と取り違えることを拒むことで、私たちは自らの前提を修正するのに必要な好奇心を生かし続ける。他者の心を理解することは完了する取引ではない。それはなお翻訳に抵抗し続けるものに耳を澄まし、その抵抗によって自分自身の言語の境界を押し広げさせる不断の実践なのである。',
      },
    ],
    choicePool: [
      {
        type: 'choice',
        prompt:
          'Which statement most accurately reflects the argument developed across the entire passage?',
        choices: [
          {
            id: 'c1',
            label: '①',
            text: 'Because languages and individual experiences never map onto one another without distortion, recognizing the points where effortless translation stalls is essential to encountering genuine otherness and expanding our own conceptual boundaries.',
          },
          {
            id: 'c2',
            label: '②',
            text: 'Neural translation software should be banned from medical and diplomatic settings because its grammatical smoothness permanently destroys literal propositional accuracy.',
          },
          {
            id: 'c3',
            label: '③',
            text: 'While translation between foreign nations inevitably involves distortion, speakers who share the same national dictionary achieve complete transparency whenever they speak clearly.',
          },
          {
            id: 'c4',
            label: '④',
            text: 'Untranslatable idioms and footnotes are regrettable flaws that will vanish once humanity adopts a single standardized global vernacular.',
          },
        ],
        correctChoiceId: 'c1',
        modelAnswer: '①',
        explanationSummary:
          'Integrates P2 (projection distortion), P3 (stalling reveals conceptual limits), P4 (same-language dialogue as imperfect translation), and P6 (resistance enlarges our own language).',
        choiceBreakdowns: [
          { choiceId: 'c1', verdict: 'correct', reason: 'Faithfully captures the philosophical arc across all 6 paragraphs.' },
          { choiceId: 'c2', verdict: 'wrong', reason: 'Contradicts P1 ("rarely the literal proposition") and P5 (praises medical/relief uses).' },
          { choiceId: 'c3', verdict: 'wrong', reason: 'Directly refuted by Paragraph 4.' },
          { choiceId: 'c4', verdict: 'wrong', reason: 'Represents the efficiency-driven view that the author explicitly challenges in P3.' },
        ],
      },
      {
        type: 'choice',
        prompt:
          'In Paragraph 2, why does the author compare a translator to a cartographer rather than a currency-exchange clerk?',
        choices: [
          {
            id: 'c1',
            label: '①',
            text: 'Because every language segments human experience differently, any rendering preserves some nuances only at the cost of inevitably distorting others.',
          },
          {
            id: 'c2',
            label: '②',
            text: 'Because cartographers rely on automated software whereas currency clerks must work entirely by hand.',
          },
          {
            id: 'c3',
            label: '③',
            text: 'Because geographical terms are harder to translate than financial or legal vocabulary.',
          },
          {
            id: 'c4',
            label: '④',
            text: 'Because a perfect flat map can eventually represent a curved globe with zero proportional error.',
          },
        ],
        correctChoiceId: 'c1',
        modelAnswer: '①',
        explanationSummary:
          'Directly tied to underlined part (A) and the preceding explanation of how each language carves continuous experience differently.',
        choiceBreakdowns: [
          { choiceId: 'c1', verdict: 'correct', reason: 'Matches the exact conceptual analogy in Paragraph 2.' },
          { choiceId: 'c2', verdict: 'wrong', reason: 'Irrelevant fabrication.' },
          { choiceId: 'c3', verdict: 'wrong', reason: 'Misreads the metaphor literally.' },
          { choiceId: 'c4', verdict: 'wrong', reason: 'Opposite of "inevitably distorting others".' },
        ],
      },
    ],
    descriptivePool: [
      {
        type: 'descriptive',
        prompt:
          '下線部(B) "When a foreign text reads as though it had originally been composed in our native idiom, it flatters us into believing that the rest of the world already thinks just as we do" を自然な日本語に訳せ（90字以内）。',
        maxChars: 90,
        modelAnswer:
          '外国語のテクストがまるで最初から自分たちの母語で書かれたかのように読めるとき、それは世界の他の人々もすでに自分たちと同じように考えているのだという心地よい錯覚へ私たちを誘い込む。（88字）',
        scoringRubric: [
          { point: 'reads as though + 仮定法過去完了（まるで最初から母語で書かれたかのように読める）', weight: 9 },
          { point: '無生物主語 it flatters us into believing（私たちをうぬぼれさせて〜と信じ込ませる／心地よい錯覚へ誘う）', weight: 9 },
          { point: 'the rest of the world already thinks just as we do（世界の他の人々もすでに我々と同じように考えている）', weight: 8 },
          { point: '日本語として不自然な直訳を避けたこなれた表現', weight: 7 },
        ],
        explanationSummary:
          '仮定法過去完了（as though it had been composed）と無生物主語＋"flatter O into ~ing"（Oをいい気にさせて〜させる）の処理が京大・東大型和訳の核心です。',
      },
      {
        type: 'descriptive',
        prompt:
          '下線部(C)の地図の比喩が、翻訳やコミュニケーションにおけるどのような危険性を指摘しているのか。第3・第5段落の趣旨を踏まえて100字以内で日本語で説明せよ。',
        maxChars: 100,
        modelAnswer:
          '歪みや翻訳不可能性を脚注やためらいとして可視化する表現より、滑らかな仕上がりでズレを覆い隠す翻訳の方が、還元不可能な他者との差異に気づかせず自己の反響を普遍と思い込ませる点で遥かに危険だという指摘。（99字）',
        scoringRubric: [
          { point: 'glossy finish（光沢仕上げ）＝滑らかで摩擦のない翻訳・等価性', weight: 8 },
          { point: 'scale and projection errors in the margin＝脚注・ためらい等によるズレの可視化との対比', weight: 9 },
          { point: '還元不可能な他者との差異・歪みに気づかなくなる危険', weight: 8 },
          { point: '自己の反響を相手や世界の普遍的思考と錯覚してしまう点', weight: 8 },
        ],
        explanationSummary:
          '比喩の対応要素（光沢仕上げ⇔滑らかな翻訳／余白の誤差表記⇔脚注・間合い・ためらい）を第3・第5段落の本文語句と対応づけて言語化します。',
      },
      {
        type: 'descriptive',
        prompt: '本文全体の趣旨を日本語で100〜120字以内で要約せよ（東大1A型要約）。',
        maxChars: 120,
        modelAnswer:
          '言語や個人経験は歪みなく対応せず、翻訳も日常対話も本来不完全だ。実務上の利便性は認めつつも、滑らかさを透明な理解と錯覚せず、翻訳に抵抗するズレや不協和に向き合い続けることでこそ他者への想像力と自らの言語の境界が広がる。（112字）',
        scoringRubric: [
          { point: '言語・個人経験の非対応ゆえ、異言語翻訳も同一言語内の対話も不完全であること', weight: 9 },
          { point: '実務上の即時翻訳の有用性への留保（全否定ではない）', weight: 8 },
          { point: '滑らかな流暢さを透明な理解と錯覚する危険の回避', weight: 8 },
          { point: '翻訳に抵抗するズレ・不協和に向き合うことで想像力や自己の言語境界が広がる結論', weight: 9 },
        ],
        explanationSummary:
          '第1〜2段落（不完全性の本質）、第4段落（同一言語内対話への拡張）、第5段落（実務価値への留保と滑らかさへの警鐘）、第6段落（抵抗による境界拡張）の4本柱を圧縮します。',
      },
    ],
  };
}
