import { chromium } from 'playwright-core';
import fs from 'node:fs';

// Verifies the production preview's CSP is present, enforced and actually
// permits every browser source type the app uses. Run against `npm run preview`
// with the API on :3001.
const baseUrl = process.env.PREVIEW_BASE_URL || 'http://127.0.0.1:4173';
const edgePath =
  process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
// Same opt-in as the E2E suite so both checks exercise the same engine.
const useEdge = process.env.E2E_USE_EDGE === '1' && fs.existsSync(edgePath);
const browser = await chromium.launch({
  headless: true,
  ...(useEdge ? { executablePath: edgePath } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ja-JP' });
const page = await context.newPage();

await page.addInitScript(() => {
  window.__cspViolations = [];
  document.addEventListener('securitypolicyviolation', (event) => {
    window.__cspViolations.push({
      directive: event.violatedDirective,
      blocked: event.blockedURI,
    });
  });
});

const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') pageErrors.push(`console: ${msg.text()}`);
});

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

// Minimal one-page PDF used to boot the real PDF.js module worker under CSP.
function makeTinyPdf() {
  const stream = 'BT /F1 12 Tf 10 10 Td (x) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((obj, i) => {
    const offset = Buffer.byteLength(pdf, 'binary');
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return offset;
  });
  const xrefStart = Buffer.byteLength(pdf, 'binary');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(pdf, 'binary');
}

try {
  const response = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const csp = response?.headers()['content-security-policy'] ?? '';

  const requiredDirectives = [
    "default-src 'self'",
    "script-src 'self' blob:",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob:",
    "media-src 'self' blob: data:",
    "worker-src 'self' blob:",
    'connect-src \'self\' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  const missing = requiredDirectives.filter((directive) => !csp.includes(directive));
  check('all required CSP directives', missing.length === 0, missing.slice(0, 4).join(' | '));

  await page.getByRole('button', { name: '読解実況', exact: true }).waitFor({ timeout: 10000 });
  check('production UI renders under CSP', true);

  await page.getByRole('button', { name: 'AI・音声設定' }).click();
  await page.getByRole('dialog').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  check('dialog works under CSP', true);

  const runtimeViolations = await page.evaluate(() => window.__cspViolations ?? []);
  check(
    'no runtime CSP violations',
    runtimeViolations.length === 0,
    JSON.stringify(runtimeViolations.slice(0, 2)),
  );
  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  // Exercise every source type that was explicitly added to the policy. Any
  // network failure here is reported as detail; CSP violations are the failure.
  const baseline = runtimeViolations.length;

  const worklet = await page.evaluate(async () => {
    try {
      const ctx = new AudioContext();
      const code =
        "class Probe extends AudioWorkletProcessor { process() { return true; } } registerProcessor('csp-probe', Probe);";
      const url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      await ctx.close();
      return { ok: true, error: '' };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });
  check('blob AudioWorklet allowed', worklet.ok, worklet.error);

  const images = await page.evaluate(async () => {
    try {
      const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='1' height='1'></svg>";
      const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      const fromBlob = new Image();
      fromBlob.src = blobUrl;
      await fromBlob.decode();
      const fromData = new Image();
      fromData.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
      await fromData.decode();
      URL.revokeObjectURL(blobUrl);
      return { ok: true, error: '' };
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  });
  check('data/blob images allowed', images.ok, images.error);

  const fonts = await page.evaluate(async () => {
    await document.fonts.ready;
    const faces = Array.from(document.fonts).map((face) => ({
      family: face.family,
      status: face.status,
    }));
    return {
      count: faces.length,
      failed: faces.filter((face) => face.status === 'error').length,
      hasJapaneseFace: faces.some((face) => /Noto Sans JP/.test(face.family)),
    };
  });
  check(
    'web fonts load under CSP',
    fonts.count > 0 && fonts.failed === 0 && fonts.hasJapaneseFace,
    `${fonts.count} faces / ${fonts.failed} errors / JP=${fonts.hasJapaneseFace}`,
  );

  // A failed WebSocket handshake is fine; a CSP block is not. The assertion is
  // on the emitted securitypolicyviolation event, not on the network result.
  const connectBaseline = await page.evaluate(
    () => (window.__cspViolations ?? []).filter((v) => String(v.directive).startsWith('connect-src')).length,
  );
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        const ws = new WebSocket('wss://generativelanguage.googleapis.com/ws/csp-probe');
        const done = () => resolve(true);
        ws.onopen = () => {
          ws.close();
          done();
        };
        ws.onerror = () => {
          try {
            ws.close();
          } catch {
            // ignore
          }
          done();
        };
        setTimeout(done, 700);
      }),
  );
  const connectViolations = await page.evaluate(
    (baseline) =>
      (window.__cspViolations ?? [])
        .filter((v) => String(v.directive).startsWith('connect-src'))
        .slice(baseline),
    connectBaseline,
  );
  check(
    'Gemini Live WSS allowed by CSP',
    connectViolations.length === 0,
    JSON.stringify(connectViolations.slice(0, 2)),
  );

  const pdfAsset = fs.existsSync('dist/assets')
    ? fs.readdirSync('dist/assets').find((name) => /^pdfRenderer-.*\.js$/.test(name))
    : undefined;
  let pdfProbe = { ok: false, error: 'pdfRenderer chunk not found' };
  if (pdfAsset) {
    pdfProbe = await page.evaluate(
      async ({ moduleUrl, pdfBase64 }) => {
        try {
          const mod = await import(moduleUrl);
          const bytes = Uint8Array.from(atob(pdfBase64), (c) => c.charCodeAt(0));
          const file = new File([bytes], 'csp-probe.pdf', { type: 'application/pdf' });
          const images = await mod.pdfFileToPageImages(file, 0);
          return { ok: images.length > 0, error: '' };
        } catch (err) {
          return { ok: false, error: String(err) };
        }
      },
      {
        moduleUrl: new URL(
          `assets/${pdfAsset}`,
          baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`,
        ).toString(),
        pdfBase64: makeTinyPdf().toString('base64'),
      },
    );
  }
  check('PDF.js module worker allowed', pdfProbe.ok, pdfProbe.error);

  const afterProbes = await page.evaluate(() => window.__cspViolations ?? []);
  check(
    'no CSP violations from source probes',
    afterProbes.length === baseline,
    JSON.stringify(afterProbes.slice(baseline, baseline + 3)),
  );

  // Positive enforcement proof: an injected inline script must be rejected.
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__cspInlineRan = true';
    document.body.appendChild(script);
  });
  await page.waitForTimeout(100);
  const inlineRan = await page.evaluate(() => Boolean(window.__cspInlineRan));
  check('inline script blocked by CSP', !inlineRan);
  const reported = await page.evaluate(() =>
    (window.__cspViolations ?? []).some((v) => String(v.directive).startsWith('script-src')),
  );
  check('inline violation reported', reported);
} catch (err) {
  check('preview security flow', false, err instanceof Error ? err.message : String(err));
} finally {
  await browser.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(`${results.length - failed}/${results.length} checks passed`);
process.exitCode = failed === 0 ? 0 : 1;
