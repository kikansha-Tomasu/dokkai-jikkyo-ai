# 運用 Runbook

このアプリはローカル実行を主目的としており、本番公開・アラート設定はデプロイ先の責任で行います。以下は障害時に最初に確認する手順です。

## ヘルス確認

```bash
curl -sS http://127.0.0.1:3001/api/health
curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/ready
```

- `/api/health`: liveness と依存状態（`status` / `degradedDependencies` / `localSttError` / `hfTtsError`）。
- `/api/ready`: 依存状態を問わない readiness（プロセスが応答するかだけを確認）。

## よくある症状と初期対応

| 症状 | 確認 | 対応 |
| --- | --- | --- |
| 429 が急増 | レスポンスの `X-RateLimit-Remaining` / `Retry-After` とアクセスログ | 正規の再利用か確認。`TRUST_PROXY` の誤設定で全ユーザーが同一 IP になっていないか確認。必要なら `RATE_LIMIT_*` を一時的に緩和し、恒久的にはエッジ側レート制限を併用。 |
| 401 / 「Gemini API キーを確認」 | `GEMINI_API_KEY` の有効期限・権限・課金状態 | キーを更新し再起動。キー本体はログに出さない。 |
| 5xx が継続 | エラーログの `requestId` / `status` / `path` / `timestamp` | `X-Request-ID` をユーザーから受け取り、該当ログを特定。直近の正常 commit に `git revert` して切り戻す。 |
| `/api/health` が degraded | `degradedDependencies` と `localSttError` / `hfTtsError` | ローカル STT / HF TTS のモデル・GPU 状態を確認。 degraded でも基本機能は継続する。 |
| CSP 違反／画面が空白 | `npm run build && npm run preview && npm run test:preview` | 本番 CSP は preview のみ適用。新しい外部リソースを追加した場合は CSP ディレクティブと `connect-src` を更新。 |
| カメラ／マイクが起動しない | ブラウザ権限、他アプリの排他利用、`/api/health` | 権限を許可し再読み込み。Gemini Live は実キーが必要（`GEMINI_API_KEY`）。 |

## ログと相関 ID

すべての API レスポンスに `X-Request-ID` を付与しています。エラーログは JSON で `timestamp` / `requestId` / `status` / `path` / `originalUrl` を含みます。API キーや音声・画像データはログに出力しません。問い合わせ対応では `X-Request-ID` を控えてもらうと原因特定が速くなります。

## 設定の注意点

- `TRUST_PROXY`: リバースプロキシ配下で `X-Forwarded-For` を信頼する場合のみ、ホップ数（例 `1`）またはプロキシ IP を設定。不正値は無視されます。本番扱い（明示的な `development` / `test` 以外の `NODE_ENV`。未設定・空・未知値を含む）で `true` を指定すると、クライアントが偽装できるため拒否して `false` に戻します。誤設定は 429 の誤爆またはレート制限回避につながります。
- `CORS_ORIGINS`: `NODE_ENV=production`（前後空白・大文字は正規化）では許可オリジンを明示（カンマ区切り、必須。ブラウザが送る形式へ正規化）。未設定・空・`*` のときは cross-origin をすべて拒否します（fail-close）。Origin ヘッダー無しのサーバー間通信は通りますが、ブラウザの same-origin POST/fetch も Origin を送るため、同一ホスト配信時も自ドメインを指定してください。`NODE_ENV` 未設定・空・未知値も本番扱いで、開発用 loopback 許可は働きません（403 になったら `CORS_ORIGINS` と `NODE_ENV` を確認）。開発時は `npm run dev` が `NODE_ENV=development` を設定して loopback の任意ポートを許可します（`.env.local` の `NODE_ENV` はランタイム値を上書きしません）。wildcard は使用しません。
- `DISABLE_API_RATE_LIMIT`: 開発検証専用。本番では設定しないでください。

## 既知の限界

- レート制限は単一プロセスのメモリ実装です。production 起動時に警告ログを出します。複数インスタンス・マルチリージョンでは共有ストアまたは WAF／エッジ側の制限が必要です。
- アプリ内ではアラートを発火しません。ログ集約と閾値アラートはデプロイ先で設定してください。目安は `5xx 率 > 1% / 5分`、`/api/health が 2 回連続 degraded`、`429 率 > 5% / 5分` です。
- `npm run test:e2e:mobile` は Chromium の 390×844 / coarse pointer エミュレーションです。再生ボタンへの `tap()` と横スクロール不在に加え、別コンテキストで `isMobile:true` を起動し、`offsetTop` / `offsetLeft` で補正した実 touch 座標から設定ボタンへ到達できることを確認します。`innerHeight` と `visualViewport.height` の不整合や offset の有無はヘッドレス環境では再現しないことがあり、再現有無は `mismatchReproduced` としてログに出します（再現しない場合は補正値 0 のケースのみ）。Playwright の座標変換問題を回避した検証であり、Safari / iOS 実機、実モバイルのカメラ・タッチ操作、長時間ソークは未検証です。
