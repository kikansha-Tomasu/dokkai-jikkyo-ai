import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Boots the built Pages app under its repository subpath in a real browser.
// With --url=<published URL> it checks the deployed origin instead; no build or
// local server is started in that mode.
const urlArg = process.argv.find((arg) => arg.startsWith('--url='))?.slice('--url='.length);
const targetUrl = urlArg || process.env.PAGES_URL;
const requireBrowser = process.env.PAGES_REQUIRE_BROWSER === '1';
// browser_demo publishes no API origin; connect_api publishes one and keeps the
// server-only settings visible. The deploy workflow passes the matching value.
const expectDemo = process.env.PAGES_EXPECT_DEMO !== '0';
function apiOrigin(raw) {
  const value = (raw ?? '').trim();
  if (!/^https?:\/\//i.test(value)) return '';
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return '';
    return url.origin;
  } catch {
    return '';
  }
}
const explicitExpectedApiOrigin = process.env.PAGES_EXPECTED_API_ORIGIN ?? '';
let localApiBaseUrl = process.env.PAGES_API_BASE_URL ?? '';
let expectedApiOrigin = explicitExpectedApiOrigin
  ? apiOrigin(explicitExpectedApiOrigin)
  : apiOrigin(localApiBaseUrl);
const invalidExplicitExpectedApiOrigin = Boolean(explicitExpectedApiOrigin) && !expectedApiOrigin;
const configuredApiPath = (() => {
  const raw = explicitExpectedApiOrigin || localApiBaseUrl;
  if (!raw || apiOrigin(raw) !== expectedApiOrigin) return '';
  try {
    const pathname = new URL(raw).pathname.replace(/\/+$/, '');
    return pathname === '/' ? '' : pathname;
  } catch {
    return '';
  }
})();

// CSP source expressions can permit an origin without being byte-identical to
// it (trailing slash, case, wildcard, 'self'). Compare what the browser allows.
function cspSourceAllowsOrigin(source, origin, pageOrigin = '') {
  const token = source
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .toLowerCase()
    .replace(/\/+$/, '');
  if (!token || token === 'none') return false;
  if (token === '*') return true;
  if (token === 'self') {
    try {
      return new URL(pageOrigin).origin.toLowerCase() === origin.toLowerCase();
    } catch {
      return false;
    }
  }
  let expectedUrl;
  try {
    expectedUrl = new URL(origin);
  } catch {
    return false;
  }
  const expectedScheme = expectedUrl.protocol.slice(0, -1);
  const expectedHost = expectedUrl.hostname.toLowerCase();
  const expectedPort = expectedUrl.port || (expectedScheme === 'https' ? '443' : '80');
  let pageScheme = '';
  try {
    if (pageOrigin) pageScheme = new URL(pageOrigin).protocol.slice(0, -1);
  } catch {
    pageScheme = '';
  }

  if (token === `${expectedScheme}:`) return true;

  const matchesAuthority = (authority) => {
    let hostPattern = authority;
    let portPattern = '';
    const portMatch = authority.match(/^(\[[^\]]+\]|[^:]+):(\*|\d+)$/);
    if (portMatch) {
      hostPattern = portMatch[1];
      portPattern = portMatch[2];
    }
    if (portPattern && portPattern !== '*' && Number(portPattern) !== Number(expectedPort)) {
      return false;
    }
    if (hostPattern === '*') return true;
    if (hostPattern.startsWith('*.')) {
      const suffix = hostPattern.slice(2);
      return expectedHost === suffix || expectedHost.endsWith(`.${suffix}`);
    }
    // CSP only permits '*' as a whole-label prefix/suffix; reject other wildcards.
    if (hostPattern.includes('*')) return false;
    return hostPattern === expectedHost;
  };

  // A path-restricted source is not an origin-wide allowance. The generated
  // Pages CSP only emits origins, so reject path components instead of guessing.
  const withScheme = token.match(/^([a-z][a-z0-9+.-]*):\/\/([^/]+)$/);
  if (withScheme) {
    if (withScheme[1] !== expectedScheme) return false;
    return matchesAuthority(withScheme[2]);
  }
  // Without a scheme, CSP matches the protected document's scheme.
  if (!token.includes('/')) {
    if (!pageScheme || pageScheme !== expectedScheme) return false;
    return matchesAuthority(token);
  }
  return false;
}

function hasApiPathSegment(pathname) {
  return /(^|\/)api(?:\/|$)/.test(pathname);
}

function isConfiguredApiRequest(url, origin, basePath, pageOrigin = '') {
  // A static Pages origin can never serve /api; catch same-origin calls in any
  // mode without treating unrelated third-party assets as API traffic.
  if (pageOrigin && url.origin === pageOrigin && hasApiPathSegment(url.pathname)) return true;
  if (!origin || url.origin !== origin) return false;
  if (basePath) {
    const prefix = `${basePath.replace(/\/+$/, '')}/api`;
    return url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);
  }
  return hasApiPathSegment(url.pathname);
}

const configuredBase = process.env.PAGES_BASE_PATH || '/dokkai-jikkyo-ai/';
const normalizedBase = configuredBase.startsWith('/') ? configuredBase : `/${configuredBase}`;
let pathPrefix = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
// Optional: serve an already-built directory instead of rebuilding. The deploy
// gate uses this to validate the exact bytes it is about to upload. This
// directory is never deleted by the smoke.
const distDir = process.env.PAGES_DIST_DIR?.trim()
  ? path.resolve(process.env.PAGES_DIST_DIR)
  : '';

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

function createServer(outDir) {
  return http.createServer((req, res) => {
    try {
      const requestPath = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
      const relative = requestPath.startsWith(pathPrefix)
        ? requestPath.slice(pathPrefix.length)
        : null;
      if (relative === null) {
        res.writeHead(404).end('Not found');
        return;
      }
      const filePath = path.resolve(outDir, relative || 'index.html');
      if (filePath !== outDir && !filePath.startsWith(`${outDir}${path.sep}`)) {
        res.writeHead(403).end('Forbidden');
        return;
      }
      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentTypes[path.extname(filePath)] ?? 'application/octet-stream',
      });
      res.end(fs.readFileSync(filePath));
    } catch (err) {
      res.writeHead(500).end(String(err));
    }
  });
}

/** Minimal local stand-in so connect_api smoke can run without real credentials. */
function createFakeApiServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'GET' && url.pathname.endsWith('/api/health')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          hasServerApiKey: false,
          defaultModel: 'gemini-4-hydrogen',
          checked: true,
        }),
      );
      return;
    }
    res.writeHead(404).end('Not found');
  });
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server has no TCP port');
  return `http://127.0.0.1:${address.port}`;
}

async function main() {
  let outDir;
  let temporaryOutDir = false;
  let server;
  let apiServer;
  let origin;
  let navigationUrl;

  try {
    if (targetUrl) {
      const parsed = new URL(targetUrl);
      if (!parsed.pathname.endsWith('/')) parsed.pathname = `${parsed.pathname}/`;
      origin = parsed.origin;
      pathPrefix = parsed.pathname;
      process.env.PAGES_BASE_PATH = pathPrefix;
      navigationUrl = parsed.toString();
    } else if (distDir) {
      if (!fs.existsSync(distDir) || !fs.statSync(distDir).isDirectory()) {
        throw new Error(`PAGES_DIST_DIR is not a directory — ${distDir}`);
      }
      if (!expectDemo && !localApiBaseUrl && !explicitExpectedApiOrigin) {
        throw new Error(
          'PAGES_DIST_DIR in connect_api mode needs PAGES_API_BASE_URL or PAGES_EXPECTED_API_ORIGIN; omit PAGES_DIST_DIR to rebuild against a local fake API',
        );
      }
      outDir = distDir;
      server = createServer(outDir);
      origin = await listen(server);
      navigationUrl = `${origin}${pathPrefix}`;
    } else {
      if (!expectDemo && !localApiBaseUrl) {
        apiServer = createFakeApiServer();
        localApiBaseUrl = await listen(apiServer);
        if (!explicitExpectedApiOrigin) expectedApiOrigin = apiOrigin(localApiBaseUrl);
      }
      outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkai-pages-browser-'));
      temporaryOutDir = true;
      server = createServer(outDir);
      const npmCli = [
        process.env.npm_execpath,
        path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
        '/usr/lib/node_modules/npm/bin/npm-cli.js',
        '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
      ].find((candidate) => candidate && fs.existsSync(candidate));
      if (!npmCli) throw new Error('npm-cli.js could not be resolved');
      const result = spawnSync(
        process.execPath,
        [npmCli, 'run', 'build', '--', '--outDir', outDir],
        {
          stdio: 'inherit',
          env: {
            ...process.env,
            VITE_BASE_PATH: pathPrefix,
            VITE_STATIC_HOST: 'true',
            VITE_API_BASE_URL: expectDemo ? '' : localApiBaseUrl,
          },
        },
      );
      if (result.error || result.status !== 0) {
        throw result.error ?? new Error(`Pages build exited ${result.status}`);
      }
      origin = await listen(server);
      navigationUrl = `${origin}${pathPrefix}`;
    }

    const browserPath = chromium.executablePath();
    if (!fs.existsSync(browserPath)) {
      if (requireBrowser) {
        check('Chromium is installed for Pages browser smoke', false, browserPath);
      } else {
        console.log(`SKIP Pages browser smoke — Chromium not installed at ${browserPath}`);
      }
      return;
    }
    console.log(`[pages-browser] browser=${browserPath} url=${navigationUrl}`);

    const browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 900 },
        locale: 'ja-JP',
      });
      // CDP-level init scripts bypass the page CSP, so axe can audit a
      // production build without weakening its meta CSP.
      const axePath = path.resolve('node_modules/axe-core/axe.min.js');
      await context.addInitScript({ content: fs.readFileSync(axePath, 'utf8') });
      await context.addInitScript(() => {
        // Mark one-time migrations as done so the seeded settings are the
        // values under test, not silently rewritten on first load.
        for (const key of [
          'dokkai_jikkyo_hf_tts_migrated_v2',
          'dokkai_jikkyo_local_ai_migrated_v2',
          'dokkai_jikkyo_auto_voice_migrated_v1',
        ]) {
          localStorage.setItem(key, '1');
        }
        localStorage.setItem(
          'dokkai_jikkyo_settings_v1',
          JSON.stringify({
            aiProvider: 'gemini',
            preferDemoMode: false,
            ttsEngine: 'huggingface_tts',
          }),
        );
      });
      const page = await context.newPage();
      const pageErrors = [];
      const apiRequests = [];
      const apiHealthResults = [];
      const failedSameOrigin = [];
      const isHealthUrl = (url) =>
        Boolean(expectedApiOrigin) &&
        url.origin === expectedApiOrigin &&
        url.pathname.endsWith('/api/health');
      const isApiRequest = (url) =>
        isConfiguredApiRequest(url, expectedApiOrigin, configuredApiPath, origin);
      const healthExpected = !expectDemo && Boolean(expectedApiOrigin);
      page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (isApiRequest(url)) apiRequests.push(request.url());
      });
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (isHealthUrl(url)) apiHealthResults.push(`status ${response.status()}`);
        if (response.status() >= 400 && url.origin === origin) {
          failedSameOrigin.push(`${response.status()} ${url.pathname}`);
        }
      });
      page.on('requestfailed', (request) => {
        const url = new URL(request.url());
        if (isHealthUrl(url)) {
          apiHealthResults.push(`failed ${request.failure()?.errorText ?? 'unknown'}`);
        }
      });
      const healthSettled = healthExpected
        ? page
            .waitForResponse((response) => isHealthUrl(new URL(response.url())), {
              timeout: 10000,
            })
            .catch(() => undefined)
        : Promise.resolve();

      await page.goto(navigationUrl, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#root > *', { timeout: 30000 });
      await healthSettled;
      await page.waitForTimeout(500);

      const bodyText = await page.locator('body').innerText();
      check(
        'subpath app boots and renders',
        await page.locator('#root').count() === 1 && bodyText.includes('読解実況'),
      );
      const hasDemoBanner = bodyText.includes('GitHub Pages 版はデモモード');
      check(
        expectDemo
          ? 'browser-only demo banner is visible'
          : 'API-backed build has no demo banner',
        hasDemoBanner === expectDemo,
        bodyText.slice(0, 120).replace(/\s+/g, ' '),
      );
      const cspContent = await page
        .locator('meta[http-equiv="Content-Security-Policy"]')
        .getAttribute('content');
      check('production meta CSP is present', Boolean(cspContent));
      if (!expectDemo) {
        check(
          'configured API origin is an absolute http(s) URL',
          Boolean(expectedApiOrigin) && !invalidExplicitExpectedApiOrigin,
          explicitExpectedApiOrigin || localApiBaseUrl || 'missing',
        );
        if (expectedApiOrigin) {
          const connectSources = (
            cspContent?.match(/(?:^|;)\s*connect-src\s+([^;]*)/i)?.[1] ?? ''
          )
            .trim()
            .split(/\s+/)
            .filter(Boolean);
          check(
            'meta CSP allows the configured API origin',
            connectSources.some((source) =>
              cspSourceAllowsOrigin(source, expectedApiOrigin, origin),
            ),
            expectedApiOrigin,
          );
        }
      }

      const stored = await page.evaluate(() => {
        const raw = localStorage.getItem('dokkai_jikkyo_settings_v1');
        return raw ? JSON.parse(raw) : null;
      });
      check(
        expectDemo
          ? 'hostile stored settings are forced to demo defaults'
          : 'API-backed build preserves stored server settings',
        expectDemo
          ? stored?.aiProvider === 'local' &&
            stored?.preferDemoMode === true &&
            stored?.ttsEngine === 'browser'
          : stored?.aiProvider === 'gemini' &&
            stored?.preferDemoMode === false &&
            stored?.ttsEngine === 'huggingface_tts',
        JSON.stringify(stored),
      );

      await page.getByRole('button', { name: 'AI・音声設定' }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ timeout: 10000 });
      const dialogText = await dialog.innerText();
      check(
        expectDemo
          ? 'settings explains that server settings are not saved'
          : 'API-backed build keeps server settings',
        dialogText.includes('サーバー機能の設定は保存されません') === expectDemo,
      );
      check(
        expectDemo
          ? 'server-only Gemini option is hidden'
          : 'server-only Gemini option is available',
        dialogText.includes('Gemini API（クラウド・任意）') === !expectDemo,
      );

      const violations = await page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
        });
        return result.violations
          .filter((v) => v.impact === 'critical' || v.impact === 'serious')
          .map((v) => `${v.id}:${v.nodes.length}`);
      });
      check('axe WCAG 2.1 AA on Pages build', violations.length === 0, violations.join(', '));

      if (expectDemo) {
        check('no /api request from Pages demo', apiRequests.length === 0, apiRequests.join(', '));
      } else {
        console.log(`[pages-browser] API-mode /api requests: ${apiRequests.length}`);
        check(
          'configured API health check succeeded',
          apiHealthResults.some((result) => result.startsWith('status 2')),
          apiHealthResults.join(', ') || 'no /api/health response',
        );
      }
      check(
        'no same-origin HTTP error',
        failedSameOrigin.length === 0,
        failedSameOrigin.join(', '),
      );
      check('no uncaught page error', pageErrors.length === 0, pageErrors.join(' | '));
    } finally {
      await browser.close();
    }
  } finally {
    for (const instance of [apiServer, server]) {
      if (!instance) continue;
      instance.closeAllConnections?.();
      await new Promise((resolve) => instance.close(() => resolve()));
    }
    if (temporaryOutDir) {
      try {
        fs.rmSync(outDir, { recursive: true, force: true });
      } catch (err) {
        console.warn(`[pages-browser] could not remove temp output: ${String(err)}`);
      }
    }
  }
}

await main();

if (failures.length > 0) {
  console.error(`Pages browser smoke failed: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('Pages browser smoke passed.');
