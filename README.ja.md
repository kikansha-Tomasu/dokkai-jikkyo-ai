# 読解実況AI — 大学受験 現代文・古文・漢文・英語 ライブ読解スタジオ

> **[GitHub Pages 公開デモはこちら](https://kikansha-tomasu.github.io/dokkai-jikkyo-ai/)**

大学受験対策に特化した **AI読解実況＆オリジナル作問演習Webアプリ** です。

現代文・古文・漢文・英語の入試問題（画像 / 複数ページPDF / Webカメラ撮影 / テキスト）を入力すると、難関大トップ講師の思考順序そのままに、**入試本番と同じ黒鉛筆1色（形の違いで意味を区別する記号体系）**で、本文を前から滑らかに目で追いながら線・二重線・波線・四角囲み・丸囲み・括弧・矢印・消去法×マークをリアルタイムに引いて読解と解答を実況します。

## 主な機能

1. **問題を取り込んで実況（画像・PDF・Webカメラ撮影・テキスト対応）**
   - PNG / JPG / WebP 画像、複数ページ PDF（`pdfjs-dist` で高解像度レンダリング）、さらに **Webカメラでの連続撮影（枠ガイド付き・自動傾き補正＆余白トリミング・書類スキャン／白黒クリア最適化・最大6ページ）** から直接問題を取り込み。アップロード画像にもワンクリックで傾き・コントラスト最適化を適用可能。
   - **入試本番と同じ「本番黒鉛筆」標準表示 ＋ 紙面上部の常設記号凡例（凡例バー）**: 本番の入試は黒鉛筆しか使えないため、既定を **黒鉛筆1色（`□` 接続語・`═` 主張・`〜` 通説/対比・`─` 根拠・`○→` 指示語・`⇔` 対比・`[ ]` 補足・`×/◎` 消去/正解）** に統一し、本文上の冗長な日本語説明テキストを全廃して視認性を最大化しました。必要に応じてヘッダーの「復習カラー」ボタンで色分け表示にもワンクリック切替可能です。
2. **「過程モード」と「結果モード」の切替 ＋ 本文に沿って滑らかに動くAI視線（👁）＆前から描画**
   - **過程モード（実況リプレイ）**: AIの目のマーク（👁）が **実際の本文の行・列に沿って人間平均速度（現代文500字/分・古文380字/分・漢文340字/分・英語180WPM）で滑らかに連続移動** し、「目が見たところまでの情報だけ分かっている」前提で、目が通過した箇所からリアルタイムに前→後ろへ線や記号を引きながら実況します。さらに **縦書き本文を横スクロール／スライドしてもSVG記号が1:1で連動して追従** し、**共通テスト速読（1.3x）**・**難関大精読（0.82x）**・**比較モード（平均 vs 速読の同時表示）** も切り替えられます。
   - **結果モード（完成マーク＆解説一覧）**: すべての記号・矢印が完成したシートを一括表示。レイヤーフィルタ（論理・対比・指示語・文法・根拠）、文章構造マップ、対比表、登場人物整理、全設問の解答＆選択肢別消去理由を一覧できます。
3. **AIオリジナル作問 → アプリ上演習 → 採点＆パーソナライズ実況解説**
   - 科目（現代文 / 古文 / 漢文 / 英語）× 志望校レベル（共通テスト / GMARCH・関関同立 / 早慶・旧帝大 / 東大・京大）× 出題形式（マーク / 記述 / 混合）× テーマを指定してオリジナル入試問題を自動生成。
   - タイマー・選択肢消去法 `×` トグル・文字数カウンター・**自分の本文マーク機能**付きでそのままアプリ上で解答可能。
   - 提出すると採点＆記述ルーブリック添削を行い、そのまま同じ問題用紙上で **あなたの解答を踏まえたAI実況解説（自分のマークとの比較表示付き）** が始まります。
4. **AI講師へのチャット＆リアルタイム双方向音声会話（Gemini 3.8 Live 連携）**
   - 読解実況の途中でも結果画面でも、右パネルの「AI講師に質問・会話」から本文・設問・現在のステップ・自分の解答を踏まえた個別質問が可能。
   - **リアルタイム双方向ライブ通話（`gemini-3.8-live` / `gemini-3.8-live-extended-thinking`）**: サーバー発行の短命エフェメラルトークン（`POST /api/live-token`）を介してブラウザから WebSocket 直接続し、16kHz PCMマイク送信・24kHz PCMギャップレス再生・サーバーVADによる自然な割り込み発話（Barge-in）・リアルタイム文字起こし・非同期関数呼び出し（`jump_to_step` / `switch_view_mode`）による紙面自動連動、さらに **通話中のWebカメラ映像共有（1fps JPEG）＆問題用紙スナップショット送信（`sendRealtimeInput({ video })`）** を実現します。
   - APIキー未設定時でも「体験ライブ通話モード（割り込み対応・紙面連動）」およびテキストチャットで即体験できます。
5. **座標微調整・自分の復習メモ・復習シート印刷／PDF保存**
   - 原稿画像オーバーレイ上の記号は「位置微調整」ONでドラッグ補正＆リセット可能。
   - 結果モードに「自分の復習メモ」を追記でき、「PDF/印刷」ボタンからA4レイアウト最適化済みの復習シートをそのまま印刷・PDF保存できます。
6. **弱点テクニック分析ダッシュボード＆1クリック特訓作問**
   - 「履歴・弱点分析」タブで科目別の平均得点率・最高得点・失点傾向のある読解テクニックを自動集計し、1クリックでその弱点に特化したAI作問演習を起動できます。
7. **Gemini 3.8 TTS（`gemini-3.8-flash-tts`）高音質音声実況連携**
   - AI設定から「ブラウザ標準音声（無料・オフライン）」と「Gemini 3.8 TTS（4種の講師ボイス選択可）」を切り替えられます。

## GitHub Pages（静的デモ）で使う

GitHub Pages は静的ホスティングのため、Express バックエンドが必要な機能（ローカルLLM/OCR/STT、Hugging Face TTS、Gemini TTS、Gemini Live、`/api/live-token`）は動作しません。`VITE_API_BASE_URL` を設定しない Pages 用ビルドでは画面に「デモモード（ブラウザ内のみ）」と明示し、サーバー専用の設定・ライブ通話ボタンを非表示にします。利用できるのは、サンプル問題とデモ作問、ローカル採点、ルールベースのAI講師チャット、ブラウザ標準音声（Web Speech API）、Web Speech マイク入力、画像/PDF の描画、カメラ撮影、localStorage の履歴です。**実際の解析結果ではありません。**

リポジトリのサブパス（既定では `/<repository-name>/`、このリポジトリでは `/dokkai-jikkyo-ai/`）で読み込める静的ビルドは次のとおりです。

```bash
VITE_BASE_PATH=/dokkai-jikkyo-ai/ VITE_STATIC_HOST=true npm run build
```

PowerShell の場合:

```powershell
$env:VITE_BASE_PATH='/dokkai-jikkyo-ai/'
$env:VITE_STATIC_HOST='true'
npm run build
```

`VITE_BASE_PATH` は `vite.config.ts` が `process.env` から読むため、`.env.local` だけでは設定できません。シェル環境変数または CI の `env:` で指定してください。カスタムドメインでルート配信する場合は `/` を指定します。手動 deploy workflow はリポジトリ変数 `PAGES_BASE_PATH` があればそれを優先し、なければリポジトリ名からサブパスを自動生成します（リポジトリ名変更時のハードコード更新は不要です）。

`npm run test:pages-build` は一時ディレクトリへ同じビルドを行い、サブパス付きの asset / favicon URL、未解決の `%BASE_URL%`、`.nojekyll`、静的ビルド用 meta CSP、バンドル内のデモ告知とサーバー呼び出しガード、通常 `dist/` の資産が消えていないこと、さらに一時サーバー経由で `/dokkai-jikkyo-ai/` と各 asset が HTTP 200 で読めることを検証します（通常の `dist/` は上書きしません）。

`npm run test:pages-browser` は同じ静的ビルドを実 Chromium で起動し、サブパス配下でアプリが描画されること、デモ告知（または `connect_api` 時の非デモ表示）、meta CSP と API オリジン許可、localStorage のサーバー設定が demo 用に正規化／API 接続時に保持されること、設定モーダルのサーバー専用項目の表示／非表示、デモ時の `/api/*` リクエスト不在、同一オリジン HTTP エラー／未捕捉例外が出ないこと、axe で WCAG 2.1 AA の serious/critical 違反がないことを検証します。`--url=<公開URL>` または `PAGES_URL` を渡すと、ローカルビルドの代わりに公開済み URL を同じ観点で確認できます（CI の deploy workflow は公開後に `api_mode` に応じた条件でこのモードを実行します）。`PAGES_EXPECT_DEMO=0 npm run test:pages-browser` はローカル模擬 API サーバーを使って `connect_api` モードも検証し、CSP の API origin 許可と `/api/health` の 2xx を確認します。実 API を使う場合は `PAGES_API_BASE_URL` を指定します。`PAGES_DIST_DIR=<dir>` を渡すと再ビルドせず既存ビルドをそのまま検証します（公開前に upload 対象の `dist/` を確認するために使用し、スクリプトはこのディレクトリを削除しません）。`connect_api` で `PAGES_DIST_DIR` を使う場合は `PAGES_API_BASE_URL` または `PAGES_EXPECTED_API_ORIGIN` が必要です。

公開は自動ではありません。管理者が Settings → Pages → Build and deployment → Source を **GitHub Actions** に設定した後、Actions の **Deploy to GitHub Pages (manual)** を `confirm_deploy=DEPLOY` で手動実行したときだけ `https://<owner>.github.io/<repository-name>/` に公開されます。 push / PR では公開されません。入力 `api_mode` の既定は `browser_demo` で、このときリポジトリ変数 `VITE_API_BASE_URL` が設定されていてもビルドから除外され、ブラウザ内デモとして公開されます。

実バックエンドと接続する場合は、API サーバーを別途 HTTPS で公開し、リポジトリ変数 `VITE_API_BASE_URL` に絶対 http(s) URL のオリジンまたは URL プレフィックス（例: `https://api.example.test` / `https://api.example.test/v1`）を設定し、手動ワークフローで `api_mode=connect_api` を選択してください。変数未設定または絶対 URL ではない値のまま `connect_api` を選ぶとビルド前に失敗し、公開されません。接続先サーバーが対応する機能に限り、サーバー専用設定やライブ通話ボタンが表示されます。API 側の `CORS_ORIGINS` には Pages のオリジン（`https://<owner>.github.io`）を含める必要があります。`VITE_API_BASE_URL` はブラウザへバンドルされるため、API キーなどの秘密情報は設定しないでください（キーはサーバー側の環境変数か、利用者自身の localStorage にのみ保存します）。

GitHub Pages では CSP や `X-Frame-Options` などのカスタムレスポンスヘッダーを設定できません。静的ビルドには `VITE_STATIC_HOST=true` のときだけ meta CSP を埋め込みますが、meta CSP では `frame-ancestors` がブラウザに無視されるため、クリックジャッキング対策としての `X-Frame-Options` 相当は Pages 単体では提供できません。必要ならエッジプロキシ等の利用を検討してください。マイク・カメラ機能には HTTPS とブラウザの利用許可が必要です。

## セットアップと起動

Node.js 22.19 以上（または 24 以上）が必要です（PDF.js v6 / Vitest 5 / Lighthouse 13 の要件）。

```bash
npm install
npm run dev
```

起動後、ブラウザで `http://localhost:5173` を開きます（バックエンドAPIは `http://127.0.0.1:3001` で同時起動します）。PDF アップロードは Chrome 119 / Safari 17.4 / Firefox 121 以降が必要です（PDF.js v6 が `Promise.withResolvers` を使用するため）。画像アップロードは PDF.js を読み込まないため、これらの制約を受けません。

### Gemini API キーの設定（任意：未設定でも体験デモモードで動作）

以下のいずれかの方法で設定できます。

- **方法A（アプリUIから設定）**: 画面右上の「AI設定」ボタンから Gemini API キーとモデル（既定: `gemini-4-hydrogen`）を入力。キーはアプリのメモリ内だけで使用し、`localStorage` には保存しません。ページ再読み込み後は再入力が必要です。継続利用するサーバー環境では、サーバー側に `GEMINI_API_KEY` を設定してください。
- **方法B（サーバー環境変数）**: `.env.example` を `.env.local` にコピーして `GEMINI_API_KEY=...` を設定。

サーバーに接続できないときは、実際の問題解析の代わりにサンプル問題が静かに使われることはありません。サンプルで操作を体験したい場合は、AI設定の「デモモード」を明示的にオンにしてください。

## スクリプト一覧

- `npm run dev` — フロントエンド（Vite）＋バックエンド（Express）を同時起動
- `npm run build` — TypeScript型チェック＋本番ビルド
- `npm test` — Vitest 単体テスト＋API 境界テスト（不正 JSON／过大 body／不正 Content-Type／enum・画像・音声バリデーション／health／CORS／レート制限／本番設定）実行
- `npm run test:e2e` — ヘッドレス Chromium でアップロード→解析→再生→履歴復元を操作し、axe で WCAG 2.1 AA も検証（事前に `npm run dev` が必要。既定 URL は `http://127.0.0.1:5173` で `E2E_BASE_URL` で変更可。既定では Playwright Chromium を使用し、`E2E_USE_EDGE=1` のときのみ Windows の Edge 実行ファイルを `EDGE_PATH` から使用）
- `npm run test:e2e:firefox` / `npm run test:e2e:webkit` — 同じシナリオを Firefox / WebKit で実行（`npx playwright-core install firefox webkit` でブラウザを事前インストール。`E2E_BROWSER=firefox|webkit` でも切替可）
- `npm run test:e2e:mobile` — Chromium の 390×844 / coarse pointer（`hasTouch`）viewport で同じシナリオを実行し、横スクロール不在と再生ボタンへの `tap()` 到達を検証。さらに別コンテキストで `isMobile: true` を起動し、`visualViewport.offsetTop` / `offsetLeft` で補正した実 touch 座標から設定ボタンへ到達できることを確認（ヘッドレス環境ではツールバーによる不整合が再現しないことがあり、再現有無は `mismatchReproduced` としてログに出力）。不整合が再現しない環境では補正値が 0 のケースしか検証できず、実カメラ・実タッチ・Safari/iOS は別途手動確認が必要（`E2E_MOBILE=1 npm run test:e2e` でも切替可）
- `npm run preview` — 本番ビルドを CSP 付きで配信（`/api` は 3001 へプロキシ）
- `npm run test:preview` — 本番 preview の CSP ディレクティブを検証し、UI・blob AudioWorklet・data/blob 画像・日本語 Web フォントの実際の読み込み・PDF.js worker を確認。Gemini Live の WSS は `connect-src` 違反が出ないことを確認し、インラインスクリプトだけが実際にブロックされることを検証（`npm run preview` と API 起動が必要。ブラウザは E2E と同じく既定で Playwright Chromium、`E2E_USE_EDGE=1` のときのみ Edge）
- `npm run test:pages-build` — GitHub Pages 用の静的ビルドを OS 一時ディレクトリへ生成し、サブパス URL・favicon・`.nojekyll`・meta CSP・デモ告知・サーバー呼び出しガード・通常 `dist/` の保全・サブパス経由の HTTP 200 を検証（`dist/` は上書きしません）
- `npm run test:pages-browser` — 同じ静的ビルドを実 Chromium で起動し、描画・デモ告知・設定正規化・サーバー呼び出し不在・axe WCAG 2.1 AA を検証（`--url=<公開URL>` で公開済みサイトも検査可）

### ローカルLLMの解析タイムアウト

ローカルLLM（`Qwen2.5-7B-Instruct`）の解析待ち時間（キュー待ちを含む）は `LOCAL_LLM_ANALYZE_TIMEOUT_MS` で変更できます（既定 140000ms。1000 未満は既定値、600000 超は 600000 に丸められます）。GPUが遅い環境でタイムアウトする場合にのみ大きくしてください。時間内に完了しなかった場合や解析に失敗した場合は構造解析のみの簡易結果を返し、画面に警告バナーを表示します（モデル未搭載時も警告します）。ローカルLLMを使う各エンドポイントで待ちジョブが8件を超えた場合は 429 を返します。

```bash
LOCAL_LLM_ANALYZE_TIMEOUT_MS=240000 npm run dev
```

### CI

`.github/workflows/ci.yml` では `verify` job で `npm ci` → 型チェック＋本番ビルド → 単体テスト＋API 境界テスト → `npm audit --audit-level=high` → GitHub Pages 用サブパスビルド検証 → 実 Chromium による Pages サブパス起動 smoke（axe 含む）→ 本番 preview の CSP 検証を、並列の `e2e` job で Chromium / Firefox / WebKit / モバイル viewport（Chromium）の E2E（axe 含む）を push / PR ごとに実行します。モバイル E2E は `hasTouch` の 390×844 に加え、別コンテキストで `isMobile: true` を起動し、`offsetTop` / `offsetLeft` で補正した実 touch 座標から制御要素へ到達できることを検証します（`innerHeight` と `visualViewport.height` の不整合や offset の有無は環境依存で、再現有無をログに記録します）。再生ステップの待機は固定 `waitForTimeout` ではなく、再生状態と `aria-current="step"` の変化を待つため、低速 CI でも安定します。同時 push は `concurrency` で最新 run に絞り、各 job にタイムアウトを設定しています。ブラウザごとの成果物は `e2e-artifacts-<browser>`、失敗時のログは verify job が `verify-logs`、e2e job が `dev-logs-<browser>` にアップロードされます。`.github/workflows/deploy-pages.yml` は `workflow_dispatch` と `confirm_deploy=DEPLOY` を要求する手動公開専用で、push / PR では一切公開しません。upload の直前に同じブラウザ smoke を実行し、失敗した場合は artifacts upload と deploy へ進みません（`browser_demo` は upload 対象の `dist/` をそのまま検証、`connect_api` はローカル模擬 API で再ビルド検証するため実キーや外部 API 呼び出しは不要です）。公開後は同じ workflow の `smoke` job が公開 URL を実ブラウザで確認します。

CSP は本番 preview のレスポンスヘッダーに加え、`VITE_STATIC_HOST=true` の静的ビルドでは `index.html` の meta としても適用します。開発サーバーは Vite HMR とテストスクリプトの注入のため除外しています。meta CSP では `frame-ancestors` が無効なため、Pages のクリックジャッキング対策はレスポンスヘッダーを設定できる環境でのみ完全に機能します。`nosniff` / `X-Frame-Options` / `Referrer-Policy` は dev・preview・API のすべてで共通です。全チャンク共通の警告閾値を 600 kB に引き上げています（PDF 選択時のみ読み込む pdfjs チャンクが 500.15 kB / gzip 149.79 kB と既定値をわずかに超えるため）。

### API のレート制限・監視

`/api/*` の高コストなエンドポイント（解析・問題生成・採点・チャット・TTS・STT・Live トークン、およびモデルの warmup）は、クライアント IP 単位のメモリレート制限を固定窓で適用します（既定の窓は 60000ms、`RATE_LIMIT_WINDOW_MS` で変更。warmup は `RATE_LIMIT_HF_TTS_WARMUP` / `RATE_LIMIT_STT_WARMUP` で既定 10 回）。超過時は `429` と `Retry-After` を返し、通常レスポンスにも `X-RateLimit-Limit` / `X-RateLimit-Remaining` を付与します。上限は `.env.example` の `RATE_LIMIT_*` で変更できます。リバースプロキシ配下では `TRUST_PROXY` にホップ数またはプロキシ IP を設定してください（未設定時は `X-Forwarded-For` を信頼しません。本番扱い、つまり明示的な `development` / `test` 以外の `NODE_ENV`（未設定・空・未知値を含む）で `true` を指定すると、なりすまし可能なため拒否して `false` に戻します）。この制限は単一プロセス内のメモリ実装のため、複数インスタンスで公開する場合は WAF／エッジ側のレート制限も併用してください（production 起動時に警告ログを出します）。障害時の確認手順は `RUNBOOK.md` を参照してください。

すべての API レスポンスに `X-Request-ID` を付与し、エラーは `requestId`・`status`・`path` を含む構造化 JSON ログを出力します（API キー本体はログに出しません）。`/api/health` は liveness と依存コンポーネントの状態（`status` / `degradedDependencies` / `localSttError` / `hfTtsError`）を返し、`/api/ready` は readiness 用の軽量エンドポイントです。公開環境では、ここで出したログとメトリクスを外部のログ集約基盤・アラートに接続してください（アプリ内だけではアラートは発火しません）。

### 本番環境での CORS 設定

`NODE_ENV=production`（大文字・前後空白は正規化）でバックエンドを起動する場合、API を呼び出せるオリジンは `CORS_ORIGINS` で指定します（カンマ区切り、必須。ブラウザが送る形式へ正規化）。未設定または `*` のときは cross-origin リクエストをすべて拒否します。Origin ヘッダーが付かない curl／サーバー間通信は継続しますが、ブラウザの same-origin POST/fetch にも Origin が付くため、UI と API を同一ホストで配信する場合も自ドメインを `CORS_ORIGINS` に含めてください。`NODE_ENV` が未設定・空・未知の値の場合も本番扱い（secure by default）で、開発用 loopback CORS は有効になりません。開発用の permissive な挙動が必要なときだけ `NODE_ENV=development` を明示してください（`npm run dev` は `scripts/dev-api.mjs` が自動で設定するため指定不要です）。`.env.local` の `NODE_ENV` はランタイム値を上書きしません。

```bash
CORS_ORIGINS=https://your-domain.com NODE_ENV=production npm run dev
```
