# ARCHITECTURE.md — 読解実況AI システム設計

## 全体構成

```mermaid
flowchart LR
  User["受験生 (Browser)"] --> UI["React + Vite + Tailwind UI"]
  UI --> PDF["pdfjs-dist Client Renderer (PDF -> PNG)"]
  UI --> Stage["Dual Annotation Stage (ImageOverlay / TextDocument + SVG Pen Layer)"]
  UI --> API["Express Local Proxy (/api/*) + validation / rate limit / request ID"]
  API --> Gemini["Google GenAI SDK (@google/genai Interactions API / gemini-4-*)"]
  API --> Local["Local AI Workers: OCR + llama.cpp LLM + Whisper STT + HF TTS"]
  UI --> Demo["Built-in 4-Subject Demo Engine & Local Rubric Grader"]
```

## レイヤー設計

1. **`shared/` — 共通型・受験テクニック定義・Structured Output スキーマ**
   - `types.ts`: 画像/PDF解析セッション、AI作問ドラフト、思考ステップ、アノテーション（`box_2d` と `blockId+quote` のハイブリッド）、採点結果を単一モデルで統一。
   - `techniques.ts`: 現代文・古文・漢文・英語の記号体系・色パレット・難易度メタデータ。
   - `schema.ts`: Gemini Interactions API (`response_format: { type: "text", mime_type: "application/json", schema }`) 用 JSON Schema。

2. **`server/` — Gemini / ローカルAI プロキシ＋API 防御層**
   - `geminiService.ts`: `@google/genai` >= 3.2.0 の `client.interactions.create`（画像/PDF解析・作問・採点・多ターンチャット・`gemini-3.8-flash-tts` 音声合成）および `client.authTokens.create`（`POST /api/live-token` による `v1beta` 短命エフェメラルトークン発行）を一貫処理。
   - `prompts.ts`: 4科目別の入試読解プロトコル（接続詞・対比・敬語方向・再読文字/反語・SVOC/Paraphrase）および個別指導チューター指針を明文化。
   - `normalizer.ts`: AI出力の座標クランプ（`0..1000`）、反転補正、ID補完、配点上限クランプを保証。
   - `localOcr.ts` / `localLlm.ts` / `localStt.ts` / `hfTts.ts`: API キー不要のローカル経路（OCR・llama.cpp・Whisper・Hugging Face TTS）。GPU 処理は子プロセスワーカーに分離し、待ちキュー上限とタイムアウトで Express を保護。
   - `httpValidation.ts` / `httpErrors.ts` / `rateLimit.ts`: JSON オブジェクト・enum・画像 data URL・音声 base64 の検証、内部文言を漏らさないエラー分類（Gemini 由来の認証／割当エラーだけに固有の案内を付与）、IP 単位の固定窓レート制限。全 `/api/*` に `X-Request-ID` と構造化エラーログを付与。環境判定は `NODE_ENV` を trim + lowercase して共有し、明示的な `development` / `test` 以外はすべて本番扱い（secure by default）とします。`CORS_ORIGINS` の明示許可（ブラウザ形式へ正規化）を必須とし、`NODE_ENV` 未設定・空・未知値でも cross-origin を fail-close（Origin ヘッダー無しのサーバー間通信は継続。ブラウザの same-origin POST/fetch は Origin を送るため許可リストが必要）、`TRUST_PROXY=true` は拒否、メモリレート制限の単一プロセス前提を起動警告で明示。ローカル開発では `scripts/dev-api.mjs` が `NODE_ENV` 未設定時（および `test` 指定時）に development を設定して loopback の任意ポートを許可します。明示的な production / 空 / 未知値は保持され、そのまま本番ガードが働きます。dotenv 読み込み後もランタイムの `NODE_ENV` を復元するため、`.env.local` から開発モードが漏れ出すことはありません。
   - `/api/health` は liveness＋依存状態、`/api/ready` は readiness を公開。アラート発火はデプロイ先の監視基盤側で設定する。

3. **`src/lib/` — ジオメトリ・テキスト区間分割・採点・Live音声ストリーミング・弱点分析エンジン**
   - `spanLayout.ts`: 重複・入れ子になる複数アノテーションを壊さずにDOMへマッピングする区間分割アルゴリズム。
   - `geometry.ts`: 縦書き（右辺）/ 横書き（下辺）に自動適応する実線・二重線・波線・括弧・曲線ベジェ矢印パス生成器、および2D注釈バッジ衝突回避アルゴリズム。
   - `pcmAudio.ts` / `geminiLiveClient.ts`: AudioWorklet による 16kHz PCM マイク入力、24kHz ギャップレス再生＋割り込み即停止（`PcmPlaybackQueue.interrupt()`）、エフェメラルトークン経由の `gemini-3.8-live` / `gemini-3.8-live-extended-thinking` WebSocket接続、通話中カメラ／問題用紙スナップショット送信（`sendRealtimeInput({ video })`）、非同期 `NON_BLOCKING` 関数呼び出し（`jump_to_step`, `switch_view_mode`）。
   - `eyeGaze.ts` / `useEyeGazeTracker.ts`: 科目別の人間平均読解速度（現代文500字/分・古文380字/分・漢文340字/分・英語180 WPM）に基づき、実際の本文行・列トラック（`PixelReadingSegment[]`）に沿って滑らかに連続移動する視線タイムラインと、目を通過した箇所からリアルタイムに前→後ろへ記号を描画する進行度同期（`annotationProgress`）を生成。
   - `AnnotationSvgLayer.tsx` / `SymbolLegendBar.tsx`: 入試本番と同じ「本番黒鉛筆1色（`inkMode = 'exam_black'`）」を既定とし、紙面上の冗長な日本語説明テキストを廃して上部常設の記号凡例バー＋最小限の1文字記号（`⇔`/`＝`/`⇒`）とツールチップで視認性を確保。縦書きスクロール領域（`vertical-exam-flow`）では `rAF` 同期再計測＋SVG `clipPath` によりスライド時にもマークを1:1追従。
   - `sampleExamImage.ts`: 4科目の試験用紙PNGをCanvas描画しながら実測グリフ座標から精密な `box_2d` を生成する体験エンジン。
   - `grading.ts`: オフライン/デモモード向けの選択厳密採点＆記述ルーブリック部分点評価。
   - `demoTutor.ts` / `speech.ts`: 文脈理解チャットチューター、Gemini 3.8 TTSキャッシュ再生＋Web Speech APIフォールバック、マイク音声認識（`SpeechRecognition`）。
   - `weaknessAnalytics.ts`: 履歴と採点結果から科目別習熟度・弱点テクニックを集計し1クリック特訓プリセットを生成。
