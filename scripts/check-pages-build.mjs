import { spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Builds into a fresh OS temp directory so the regular `dist/` used by
// `npm run preview` stays untouched. Building inside the OneDrive-synced repo
// repeatedly can also trigger the recursive-cleanup failure handled in
// vite.config.ts, so this script never recursively deletes a directory inside
// the repo.
const basePath = process.env.PAGES_BASE_PATH || '/dokkai-jikkyo-ai/';
const normalizedBase = basePath.startsWith('/') ? basePath : `/${basePath}`;
const pathPrefix = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dokkai-pages-'));
const repoDistDir = path.resolve('dist');
const npmCli = [
  process.env.npm_execpath,
  path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  '/usr/lib/node_modules/npm/bin/npm-cli.js',
  '/usr/local/lib/node_modules/npm/bin/npm-cli.js',
].find((candidate) => candidate && fs.existsSync(candidate));

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const assetNames = (dir) => {
  const assetsDir = path.join(dir, 'assets');
  return fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir).sort() : [];
};
const beforeAssets = assetNames(repoDistDir);

const contentTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const server = http.createServer((req, res) => {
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

try {
  const buildEnv = {
    ...process.env,
    VITE_BASE_PATH: normalizedBase,
    VITE_STATIC_HOST: 'true',
    VITE_API_BASE_URL: '',
  };
  const buildArgs = ['run', 'build', '--', '--outDir', outDir];
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...buildArgs], { stdio: 'inherit', env: buildEnv })
    : { status: 1, error: new Error('npm-cli.js could not be resolved') };

  if (result.error || result.status !== 0) {
    check(
      'static Pages build succeeds',
      false,
      result.error?.message || `exit ${result.status ?? 'unknown'}`,
    );
  } else {
    check('static Pages build succeeds', true);

    const htmlPath = path.join(outDir, 'index.html');
    const html = fs.existsSync(htmlPath) ? fs.readFileSync(htmlPath, 'utf8') : '';
    check('index.html exists in Pages output', html.length > 0);
    check('asset URLs include repository subpath', html.includes(`${pathPrefix}assets/`));
    check('favicon URL includes repository subpath', html.includes(`${pathPrefix}favicon.svg`));
    check('no root-relative asset URLs remain', !/(?:src|href)="\/assets\//.test(html));
    check('no unresolved Vite placeholders remain', !html.includes('%BASE_URL%'));
    check('favicon is copied into Pages output', fs.existsSync(path.join(outDir, 'favicon.svg')));
    check('Jekyll processing is disabled', fs.existsSync(path.join(outDir, '.nojekyll')));
    check(
      'static build pins a meta CSP',
      html.includes('<meta http-equiv="Content-Security-Policy" content="default-src \'self\''),
    );
    check(
      'meta CSP does not rely on unsupported frame-ancestors',
      !html.includes('frame-ancestors'),
    );
    check(
      'meta CSP allows only expected browser origins',
      html.includes(
        "connect-src 'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com",
      ),
    );
    check(
      'normal dist assets are untouched',
      JSON.stringify(assetNames(repoDistDir)) === JSON.stringify(beforeAssets),
    );

    const assetsDir = path.join(outDir, 'assets');
    const bundles = fs.existsSync(assetsDir)
      ? fs
          .readdirSync(assetsDir)
          .filter((name) => name.endsWith('.js'))
          .map((name) => fs.readFileSync(path.join(assetsDir, name), 'utf8'))
          .join('\n')
      : '';
    check('static demo notice is baked into the bundle', bundles.includes('GitHub Pages 版はデモモード'));
    check(
      'server-call guard is baked into the bundle',
      bundles.includes('この GitHub Pages 版ではサーバー機能を利用できません'),
    );

    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('static server has no TCP port');
    const origin = `http://127.0.0.1:${address.port}`;

    const rootResponse = await fetch(`${origin}${pathPrefix}`);
    const rootHtml = await rootResponse.text();
    check('Pages root serves the built app', rootResponse.status === 200 && rootHtml.includes('id="root"'));

    const localUrls = [
      ...new Set(
        [...html.matchAll(/(?:src|href)="([^"]+)"/g)]
          .map((match) => match[1])
          .filter((url) => url.startsWith(pathPrefix)),
      ),
    ];
    for (const url of localUrls) {
      const response = await fetch(`${origin}${url}`);
      check(`serves ${url}`, response.status === 200);
      await response.arrayBuffer();
    }
  }
} catch (err) {
  check('Pages verification completes', false, String(err));
} finally {
  server.closeAllConnections?.();
  await new Promise((resolve) => server.close(() => resolve()));
  try {
    fs.rmSync(outDir, { recursive: true, force: true });
  } catch (err) {
    console.warn(`[check-pages-build] could not remove temp output: ${String(err)}`);
  }
}

if (failures.length > 0) {
  console.error(`Pages build verification failed: ${failures.join(', ')}`);
  process.exit(1);
}
console.log('Pages build verification passed.');
