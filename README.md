# Dokkai Jikkyo AI — Live Reading Studio for Japanese University Entrance Exams (Modern Japanese, Classical Japanese, Classical Chinese, and English)

> **[日本語はこちら](README.ja.md)**

> **Live demo: [Open Dokkai Jikkyo AI on GitHub Pages](https://kikansha-tomasu.github.io/dokkai-jikkyo-ai/)**

An **AI-powered live reading and original-question practice web app** designed for Japanese university entrance exam preparation.

Enter an entrance-exam passage in modern Japanese, classical Japanese, classical Chinese, or English as an image, a multi-page PDF, a webcam capture, or text. The app narrates its reading and answers using the same reasoning order as top instructors for highly selective university entrance exams, smoothly following the text from beginning to end and marking it in real time with underlines, double underlines, wavy lines, boxes, circles, brackets, arrows, and elimination crosses. It uses **the same single black-pencil color as an actual exam, with meaning distinguished by symbol shape**.

## Key Features

1. **Import an exam and follow the live reading (images, PDFs, webcam captures, and text)**
   - Import PNG, JPG, and WebP images; multi-page PDFs rendered at high resolution with `pdfjs-dist`; or capture up to six pages with the webcam. Webcam capture includes framing guides, automatic perspective correction and margin cropping, and document-scan optimization for clear black-and-white pages. Uploaded images can also be deskewed and contrast-optimized with one click.
   - **Exam-style black-pencil display by default, with a persistent symbol legend at the top of the page:** Because actual exams allow only black pencil, the default uses one color and distinct symbols: `□` for connectors, `═` for claims, `〜` for common views or contrast, `─` for evidence, `○→` for referents, `⇔` for contrasts, `[ ]` for supplementary information, and `×/◎` for eliminated/correct answers. Redundant Japanese explanatory text over the passage has been removed for readability. Switch to color-coded display at any time with the “Review Colors” button in the header.
2. **Switch between Process and Results modes, with a smoothly moving AI eye (👁) and progressive marking**
   - **Process mode (live-reading replay):** The AI eye (👁) moves continuously along the actual lines and columns of the text at average human reading speeds: 500 Japanese characters per minute for modern Japanese, 380 for classical Japanese, 340 for classical Chinese, and 180 WPM for English. The narration uses only information the eye has reached, marking and explaining the text in real time from beginning to end. SVG annotations stay precisely aligned with vertically written text while it is horizontally scrolled or swiped. Choose Common Test speed reading (1.3x), selective-university close reading (0.82x), or a comparison view showing average and speed-reading modes together.
   - **Results mode (completed annotations and explanations):** View the completed sheet with all symbols and arrows at once. Browse layer filters (logic, contrast, referents, grammar, and evidence), a text-structure map, contrast tables, character notes, answers to all questions, and the elimination rationale for each answer choice.
3. **Generate original questions with AI, practice in the app, and get personalized grading and live explanations**
   - Generate original entrance-exam questions by choosing a subject (modern Japanese, classical Japanese, classical Chinese, or English), target-school level (Common Test, GMARCH/Kan-Kan-Dōritsu, Waseda/Keio or former Imperial Universities, or University of Tokyo/Kyoto), question format (multiple-choice, written, or mixed), and topic.
   - Answer directly in the app with a timer, an elimination `×` toggle, a character counter, and **your own passage-marking tools**.
   - On submission, the app grades your answers and evaluates written responses with a rubric. It then starts an **AI live-reading explanation tailored to your answers**, displayed on the same exam sheet with a comparison to your own annotations.
4. **Chat and have real-time two-way voice conversations with the AI instructor (Gemini 3.8 Live)**
   - During a live reading or on the results screen, ask personalized questions from the “Ask or Talk to the AI Instructor” panel, with the passage, questions, current step, and your answers as context.
   - **Real-time, two-way voice conversations (`gemini-3.8-live` / `gemini-3.8-live-extended-thinking`):** The browser connects directly over WebSocket using a short-lived ephemeral token issued by the server (`POST /api/live-token`). Audio uses 16 kHz PCM microphone input and gapless 24 kHz PCM playback, with server-side VAD for natural barge-in, live transcription, and asynchronous function calls (`jump_to_step` / `switch_view_mode`) that control the exam sheet. During a call, you can also share webcam video (1 fps JPEG) and send exam-sheet snapshots (`sendRealtimeInput({ video })`).
   - Try the interactive live-call mode—with interruption support and exam-sheet controls—or text chat even without an API key.
5. **Fine-tune annotation positions, add personal review notes, and print or save review sheets as PDFs**
   - Turn on “Adjust Positions” to drag annotations on the original-image overlay and reset them as needed.
   - Add your own review notes in Results mode, then use “PDF/Print” to print or save an A4-optimized review sheet as a PDF.
6. **Analyze weak reading techniques and generate targeted practice in one click**
   - The “History & Weakness Analysis” tab automatically summarizes average score percentages, highest scores, and reading techniques associated with lost points for each subject. Start AI-generated practice focused on a weakness with one click.
7. **High-quality narrated reading with Gemini 3.8 TTS (`gemini-3.8-flash-tts`)**
   - In AI settings, switch between the browser's built-in voice (free and offline) and Gemini 3.8 TTS, which offers four instructor voices.

## Using GitHub Pages (Static Demo)

GitHub Pages is static hosting, so features that require the Express backend—local LLM/OCR/STT, Hugging Face TTS, Gemini TTS, Gemini Live, and `/api/live-token`—are unavailable. Pages builds without `VITE_API_BASE_URL` are clearly labeled “Demo mode (browser only)” and hide server-only settings and live-call buttons. Available features are sample questions and demo question generation, local grading, a rule-based AI instructor chat, built-in browser speech (Web Speech API), Web Speech microphone input, image/PDF rendering, camera capture, and history stored in `localStorage`. **Results are not from actual analysis.**

To serve a static build from a repository subpath (by default `/<repository-name>/`, and `/dokkai-jikkyo-ai/` for this repository), set `VITE_BASE_PATH` and enable static hosting. For this repository, use:

```bash
VITE_BASE_PATH=/dokkai-jikkyo-ai/ VITE_STATIC_HOST=true npm run build
```

For PowerShell:

```powershell
$env:VITE_BASE_PATH='/dokkai-jikkyo-ai/'
$env:VITE_STATIC_HOST='true'
npm run build
```

`VITE_BASE_PATH` is read from `process.env` by `vite.config.ts`, so setting it in `.env.local` alone will not work. Set it in the shell environment or in the CI `env:` block. Use `/` to serve from the root of a custom domain. The manual deploy workflow uses the repository variable `PAGES_BASE_PATH` when available; otherwise it generates the subpath from the repository name, so renaming the repository does not require updating a hard-coded path.

`npm run test:pages-build` builds into a temporary directory and checks subpath-aware asset and favicon URLs, unresolved `%BASE_URL%` tokens, `.nojekyll`, the static-build meta CSP, the demo notice and server-call guards in the bundle, preservation of assets in the regular `dist/` directory, and HTTP 200 responses for `/dokkai-jikkyo-ai/` and its assets through a temporary server. It does not overwrite the regular `dist/`.

`npm run test:pages-browser` launches the same static build in real Chromium and checks that the app renders under the subpath; the demo notice (or its absence with `connect_api`); meta CSP and API-origin permissions; normalization of server settings in `localStorage` for demo mode and their retention when connected to an API; visibility of server-only settings in the settings modal; absence of `/api/*` requests in demo mode; absence of same-origin HTTP errors or uncaught exceptions; and the absence of serious or critical WCAG 2.1 AA violations with axe. Pass `--url=<published URL>` or set `PAGES_URL` to check a published site using the same criteria instead of a local build; the CI deploy workflow runs this mode after deployment with conditions based on `api_mode`. `PAGES_EXPECT_DEMO=0 npm run test:pages-browser` also tests `connect_api` mode with a local mock API server, including API-origin CSP permission and a 2xx response from `/api/health`. Set `PAGES_API_BASE_URL` to use a real API. Setting `PAGES_DIST_DIR=<dir>` checks an existing build without rebuilding; this is intended for verifying the `dist/` directory to be uploaded before publishing, and the script does not delete that directory. With `connect_api` and `PAGES_DIST_DIR`, `PAGES_API_BASE_URL` or `PAGES_EXPECTED_API_ORIGIN` is required.

Deployment is not automatic. An administrator must set Settings → Pages → Build and deployment → Source to **GitHub Actions**. The site is published to `https://<owner>.github.io/<repository-name>/` only when **Deploy to GitHub Pages (manual)** is run manually from Actions with `confirm_deploy=DEPLOY`. Pushes and pull requests do not publish the site. The `api_mode` input defaults to `browser_demo`; in that mode, `VITE_API_BASE_URL` is excluded from the build even if the repository variable is set, and the site is published as a browser-only demo.

To connect a real backend, publish the API server separately over HTTPS, set the repository variable `VITE_API_BASE_URL` to an absolute HTTP(S) origin or URL prefix (for example, `https://api.example.test` or `https://api.example.test/v1`), and select `api_mode=connect_api` in the manual workflow. If the variable is missing or is not an absolute URL, the build fails before deployment. Server-only settings and live-call buttons appear only for features supported by the connected server. Include the Pages origin (`https://<owner>.github.io`) in the API's `CORS_ORIGINS`. `VITE_API_BASE_URL` is bundled into the browser, so do not put API keys or other secrets in it; keys are stored only in server-side environment variables or in the individual user's `localStorage`.

GitHub Pages does not support custom response headers such as CSP or `X-Frame-Options`. Static builds include a meta CSP only when `VITE_STATIC_HOST=true`, but browsers ignore `frame-ancestors` in a meta CSP, so Pages alone cannot provide the equivalent of `X-Frame-Options` as clickjacking protection. Consider an edge proxy if this is needed. Microphone and camera features require HTTPS and browser permission.

## Setup and Launch

Requires Node.js 22.19 or later (or version 24 or later), as required by PDF.js v6, Vitest 5, and Lighthouse 13.

```bash
npm install
npm run dev
```


After startup, open `http://localhost:5173` in your browser. The backend API starts alongside it at `http://127.0.0.1:3001`. PDF uploads require Chrome 119, Safari 17.4, Firefox 121, or later because PDF.js v6 uses `Promise.withResolvers`. Image uploads do not load PDF.js and are not subject to this requirement.

### Setting a Gemini API Key (Optional; Demo Mode Works Without One)

Choose either of these setup methods:

- **Method A (in the app):** Click “AI Settings” in the upper-right corner and enter a Gemini API key and model (default: `gemini-4-hydrogen`). The key is kept in app memory only and is never saved to `localStorage`; re-enter it after reloading the page. For a persistent deployment, configure `GEMINI_API_KEY` on the server instead.
- **Method B (server environment variable):** Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY=...`.

If the server cannot be reached, the app does not silently substitute a sample question for actual problem analysis. To try the app with sample content, explicitly turn on “Demo Mode” in AI Settings.

## Available Scripts

- `npm run dev` — Start the Vite frontend and Express backend together.
- `npm run build` — Type-check with TypeScript and create a production build.
- `npm test` — Run Vitest unit tests and API boundary tests for invalid JSON, oversized bodies, invalid `Content-Type`, enum/image/audio validation, health, CORS, rate limits, and production configuration.
- `npm run test:e2e` — Use headless Chromium to test upload → analysis → playback → history restoration, and check WCAG 2.1 AA with axe. Run `npm run dev` first. The default URL is `http://127.0.0.1:5173` and can be changed with `E2E_BASE_URL`. Playwright Chromium is used by default; the Windows Edge executable at `EDGE_PATH` is used only when `E2E_USE_EDGE=1`.
- `npm run test:e2e:firefox` / `npm run test:e2e:webkit` — Run the same scenario in Firefox or WebKit. Install browsers first with `npx playwright-core install firefox webkit`; you can also switch browsers with `E2E_BROWSER=firefox|webkit`.
- `npm run test:e2e:mobile` — Run the same scenario in Chromium with a 390×844 viewport and coarse pointer (`hasTouch`), checking for no horizontal scrolling and that the playback button can be reached with `tap()`. A separate context with `isMobile: true` also checks that the settings button is reachable using real touch coordinates corrected with `visualViewport.offsetTop` / `offsetLeft`. Headless environments may not reproduce toolbar-related mismatches; the result is logged as `mismatchReproduced`. If no mismatch is reproduced, only the zero-correction case can be tested. Real cameras, physical touch, and Safari/iOS need separate manual checks. This mode can also be selected with `E2E_MOBILE=1 npm run test:e2e`.
- `npm run preview` — Serve the production build with CSP; proxy `/api` to port 3001.
- `npm run test:preview` — Check production preview CSP directives, including actual loading of the UI, blob AudioWorklet, data/blob images, Japanese web fonts, and the PDF.js worker. Confirm Gemini Live WSS does not violate `connect-src` and that only inline scripts are actually blocked. Requires `npm run preview` and the API to be running. As with E2E, Playwright Chromium is used by default; Edge is used only when `E2E_USE_EDGE=1`.
- `npm run test:pages-build` — Build GitHub Pages assets in an OS temporary directory and check subpath URLs, favicon, `.nojekyll`, meta CSP, demo notice, server-call guards, preservation of the regular `dist/`, and HTTP 200 responses through the subpath. Does not overwrite `dist/`.
- `npm run test:pages-browser` — Launch the same static build in real Chromium and check rendering, demo notice, settings normalization, absence of server calls, and WCAG 2.1 AA with axe. Pass `--url=<published URL>` to check a published site.

### Local LLM Analysis Timeout

Set `LOCAL_LLM_ANALYZE_TIMEOUT_MS` to change how long analysis waits for the local LLM (`Qwen2.5-7B-Instruct`), including queue time. The default is 140000 ms; values below 1000 use the default, and values above 600000 are capped at 600000. Increase it only if analysis times out on a slow GPU. If analysis does not finish in time or fails, the app returns a simplified result with structural analysis only and displays a warning banner; it also displays a warning if the model is missing. Each endpoint using the local LLM returns 429 when more than eight jobs are waiting.

```bash
LOCAL_LLM_ANALYZE_TIMEOUT_MS=240000 npm run dev
```

### CI

On every push and pull request, `.github/workflows/ci.yml` runs a `verify` job that performs `npm ci`, TypeScript type-checking and a production build, unit and API boundary tests, `npm audit --audit-level=high`, GitHub Pages subpath build validation, a real-Chromium smoke test of Pages under the subpath (including axe), and production preview CSP checks. A parallel `e2e` job runs E2E tests in Chromium, Firefox, WebKit, and a Chromium mobile viewport (including axe). The mobile E2E also checks access to controls using real touch coordinates corrected with `offsetTop` / `offsetLeft` in a separate `isMobile: true` context, in addition to the 390×844 `hasTouch` test. Differences between `innerHeight` and `visualViewport.height`, and whether offsets are present, depend on the environment; the reproduction result is logged. Playback steps wait for playback state and `aria-current="step"` to change instead of using a fixed `waitForTimeout`, improving reliability on slower CI. `concurrency` keeps only the latest simultaneous push run, and each job has a timeout. Browser artifacts are uploaded as `e2e-artifacts-<browser>`; failure logs are uploaded as `verify-logs` for the verify job and `dev-logs-<browser>` for E2E jobs. `.github/workflows/deploy-pages.yml` is only for manual deployment: it requires `workflow_dispatch` and `confirm_deploy=DEPLOY`, and never deploys on a push or pull request. The same browser smoke test runs immediately before upload; if it fails, neither artifact upload nor deployment proceeds. `browser_demo` checks the exact `dist/` being uploaded; `connect_api` rebuilds and checks with a local mock API, so no real keys or external API calls are needed. After publication, the workflow's `smoke` job checks the published URL in a real browser.

CSP is applied as a response header in production preview and, for static builds with `VITE_STATIC_HOST=true`, as a meta tag in `index.html`. The development server is excluded to support Vite HMR and test-script injection. Because browsers ignore `frame-ancestors` in a meta CSP, Pages can provide complete clickjacking protection only in an environment that can set response headers. `nosniff`, `X-Frame-Options`, and `Referrer-Policy` are shared by dev, preview, and API. The warning threshold for all chunks is 600 kB because the pdfjs chunk—loaded only when a PDF is selected—is 500.15 kB (149.79 kB gzipped), slightly above the default.

### API Rate Limits and Monitoring

High-cost `/api/*` endpoints (analysis, question generation, grading, chat, TTS, STT, Live tokens, and model warmup) use a fixed-window, in-memory rate limit per client IP. The default window is 60000 ms and can be changed with `RATE_LIMIT_WINDOW_MS`; warmup limits default to 10 requests and can be set with `RATE_LIMIT_HF_TTS_WARMUP` / `RATE_LIMIT_STT_WARMUP`. Requests over the limit receive `429` and `Retry-After`; normal responses also include `X-RateLimit-Limit` and `X-RateLimit-Remaining`. Set limits with the `RATE_LIMIT_*` variables in `.env.example`. Behind a reverse proxy, configure `TRUST_PROXY` with the hop count or proxy IP; `X-Forwarded-For` is not trusted when it is unset. In production mode—any `NODE_ENV` other than explicit `development` or `test`, including unset, empty, or unknown values—setting it to `true` is rejected as spoofable and reset to `false`. Since this limit is held in a single process's memory, also use WAF or edge rate limiting when deploying multiple instances; a warning is logged at production startup. See `RUNBOOK.md` for troubleshooting procedures.

Every API response includes `X-Request-ID`. Errors are written as structured JSON logs containing `requestId`, `status`, and `path`; API key values are never logged. `/api/health` reports liveness and dependency state (`status` / `degradedDependencies` / `localSttError` / `hfTtsError`), while `/api/ready` is a lightweight readiness endpoint. In a public deployment, connect these logs and metrics to an external log aggregation and alerting service; the app does not trigger alerts on its own.

### Production CORS Configuration

When starting the backend with `NODE_ENV=production` (case and surrounding whitespace are normalized), specify allowed API origins in `CORS_ORIGINS` as a comma-separated list; values are normalized to the format browsers send. This setting is required. If it is unset or `*`, all cross-origin requests are rejected. `curl` and server-to-server requests without an `Origin` header continue to work. However, browsers also send `Origin` on same-origin POST/fetch requests, so include your own domain in `CORS_ORIGINS` even when serving the UI and API from the same host. An unset, empty, or unknown `NODE_ENV` is also treated as production (secure by default); development loopback CORS is not enabled. Explicitly set `NODE_ENV=development` only when permissive development behavior is needed; `npm run dev` sets it automatically through `scripts/dev-api.mjs`. `NODE_ENV` in `.env.local` does not override the runtime value.

```bash
CORS_ORIGINS=https://your-domain.com NODE_ENV=production npm run dev
```
