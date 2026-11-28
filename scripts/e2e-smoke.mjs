import { chromium, firefox, webkit } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173';
const browserArg = process.argv.find((arg) => arg.startsWith('--browser='));
const browserName = browserArg?.slice('--browser='.length) || process.env.E2E_BROWSER || 'chromium';
const browserType =
  browserName === 'firefox' ? firefox : browserName === 'webkit' ? webkit : chromium;
const edgePath =
  process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
// Opt in explicitly so local runs and CI use the same browser engine.
const useEdge = browserName === 'chromium' && process.env.E2E_USE_EDGE === '1' && fs.existsSync(edgePath);
const mobile = process.argv.includes('--mobile') || process.env.E2E_MOBILE === '1';
const artifactKey = `${browserName}${mobile ? '-mobile' : ''}`;
const artifactsDir = path.resolve('artifacts');
fs.mkdirSync(artifactsDir, { recursive: true });
// Screenshots overwrite the same per-browser filenames on every run. Do not
// delete old artifacts here: OneDrive reparse points can make fs.rmSync fail.

const axePath = path.resolve('node_modules/axe-core/axe.min.js');

// Minimal valid one-page PDF, used to exercise the PDF.js v6 rendering path.
function makeTinyPdf() {
  const stream = 'BT /F1 18 Tf 20 100 Td (PDF E2E) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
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
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

console.log(
  `[e2e] browser=${browserName}${mobile ? ' mobile=390x844/touch' : ''} executable=${
    useEdge ? edgePath : browserType.executablePath()
  }`,
);
const browser = await browserType.launch({
  headless: true,
  ...(browserName === 'chromium'
    ? {
        ...(useEdge ? { executablePath: edgePath } : {}),
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
      }
    : {}),
});
const context = await browser.newContext({
  viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
  locale: 'ja-JP',
  ...(mobile
    ? {
        // Deliberately no isMobile: measured with it enabled, innerHeight=1007
        // while visualViewport.height=844 / offsetTop=163. ScrollIntoView uses
        // the layout viewport, so Playwright's click/tap actionability times out
        // on a control that a real touch at the visual coordinate can reach.
        // hasTouch still exercises the coarse-pointer 44px target CSS.
        hasTouch: true,
        deviceScaleFactor: 2,
      }
    : {}),
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (err) => pageErrors.push(`pageerror: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') pageErrors.push(`console: ${msg.text()}`);
});

async function runAxe(label, selector) {
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async (scopeSelector) => {
    const root = scopeSelector ? document.querySelector(scopeSelector) : document;
    const result = await window.axe.run(root ?? document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.length,
      details: v.nodes.map((n) => ({
        target: n.target.join(' '),
        summary: n.failureSummary?.replace(/\s+/g, ' ').slice(0, 250),
      })),
    }));
  }, selector);
  const blocking = violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  check(
    `axe WCAG 2.1 AA (${label})`,
    blocking.length === 0,
    blocking.length ? JSON.stringify(blocking) : `${violations.length} minor violations`,
  );
}

const DIALOG_FOCUSABLE =
  'button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

async function dialogEdge(which, action) {
  return page.evaluate(
    ({ selector, edge, doFocus }) => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) return false;
      const items = Array.from(dialog.querySelectorAll(selector)).filter(
        (el) => el.tabIndex >= 0 && el.getClientRects().length > 0,
      );
      if (items.length === 0) return false;
      const target = edge === 'first' ? items[0] : items[items.length - 1];
      if (doFocus) {
        target.focus();
        return true;
      }
      return document.activeElement === target;
    },
    { selector: DIALOG_FOCUSABLE, edge: which, doFocus: action === 'focus' },
  );
}

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: '読解実況', exact: true }).waitFor();
  check('initial page render', true);
  if (mobile) {
    const layout = await page.evaluate(() => ({
      width: window.innerWidth,
      coarse: window.matchMedia('(pointer: coarse)').matches,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }));
    check(
      'mobile viewport, coarse pointer, no horizontal overflow',
      layout.width === 390 && layout.coarse && layout.overflow <= 1,
      JSON.stringify(layout),
    );
  }
  await runAxe('upload');

  // Demo mode must be explicitly enabled before sample analysis is allowed.
  await page.getByRole('button', { name: 'AI・音声設定' }).click();
  await page.getByRole('dialog').waitFor();
  await runAxe('settings modal');
  await page.locator('label').filter({ hasText: 'デモモード' }).locator('input').check();
  await page.getByRole('button', { name: '設定を保存' }).click();
  await page.getByRole('button', { name: '設定を保存' }).waitFor({ state: 'hidden' });
  check('explicit demo-mode opt-in', true);

  // Modal keyboard support: focus stays inside, wraps at both ends, Escape restores focus.
  const cameraTrigger = page.getByRole('button', { name: 'カメラ撮影' });
  await cameraTrigger.click();
  await page.getByRole('dialog').waitFor();
  await runAxe('camera modal');
  await page.keyboard.press('Tab');
  const focusInsideDialog = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('[role="dialog"]')),
  );
  check('dialog focus trap', focusInsideDialog);
  await dialogEdge('last', 'focus');
  await page.keyboard.press('Tab');
  check('dialog Tab wraps to first', await dialogEdge('first', 'check'));
  await dialogEdge('first', 'focus');
  await page.keyboard.press('Shift+Tab');
  check('dialog Shift+Tab wraps to last', await dialogEdge('last', 'check'));
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  check('dialog Escape close', true);
  const focusRestored = await page.evaluate(() =>
    Boolean(document.activeElement?.textContent?.includes('カメラ撮影')),
  );
  check('dialog focus restore', focusRestored);

  // File upload path uses lazily loaded PDF.js/image rendering; verify it still works.
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.locator('input[type=file]').setInputFiles({
    name: 'e2e-page.png',
    mimeType: 'image/png',
    buffer: tinyPng,
  });
  await page.getByRole('button', { name: 'ページ1を削除' }).waitFor({ timeout: 15000 });
  check('image upload through lazy renderer', true);
  await page.getByRole('button', { name: 'ページ1を削除' }).click();

  await page.locator('input[type=file]').setInputFiles({
    name: 'e2e-page.pdf',
    mimeType: 'application/pdf',
    buffer: makeTinyPdf(),
  });
  await page.getByRole('button', { name: 'ページ1を削除' }).waitFor({ timeout: 20000 });
  check('PDF rendering with pdfjs v6', true);
  await page.getByRole('button', { name: 'ページ1を削除' }).click();

  // Analyze pasted text via the (explicitly enabled) demo path.
  await page.getByRole('button', { name: 'テキスト入力' }).click();
  await page.getByPlaceholder(/本文と設問/).fill(
    '本文：人は便利さを求めるとき、かえって考える力を失うことがある。問：筆者の主張として最も適切なものを選べ。選択肢は以下の通り。',
  );
  await page.getByRole('button', { name: '実況を開始' }).click();
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 20000 });
  check('text analysis → live studio', true);
  await page.screenshot({ path: path.join(artifactsDir, `${artifactKey}-01-live-studio.png`), fullPage: true });
  await runAxe('live studio');

  // View-mode tabs must be reachable with arrow keys, not only a pointer.
  await page.getByRole('tab', { name: '過程モード' }).focus();
  await page.keyboard.press('ArrowRight');
  const resultTabSelected = await page
    .getByRole('tab', { name: '結果モード' })
    .getAttribute('aria-selected');
  check('arrow-key tab navigation', resultTabSelected === 'true', String(resultTabSelected));
  await runAxe('result summary');
  check(
    'result panel semantics',
    (await page.getByRole('textbox', { name: '復習メモ' }).count()) > 0,
  );
  await page.getByRole('tab', { name: '過程モード' }).focus();
  await page.keyboard.press('ArrowLeft');

  // Tutor chat is an announced log with a labelled input.
  const dockSwitcher = page.getByTestId('dock-switcher');
  await dockSwitcher.getByRole('button', { name: /質問/ }).click();
  await page.getByRole('log', { name: 'AI講師との会話' }).waitFor({ timeout: 10000 });
  await runAxe('tutor chat');
  check(
    'tutor chat input label',
    (await page.getByRole('textbox', { name: 'AI講師への質問を入力' }).count()) > 0,
  );
  await dockSwitcher.getByRole('button').first().click();

  // Playback controls must advance exactly one commentary step.
  const playbackToggle = page.getByRole('button', { name: /Space/ });
  if (mobile) {
    await page.evaluate(() => {
      window.__touchCount = 0;
      document.addEventListener('touchstart', () => { window.__touchCount += 1; }, { passive: true });
    });
    await playbackToggle.tap();
    const touchCount = await page.evaluate(() => window.__touchCount);
    check('mobile touch event reaches playback control', touchCount > 0, `touchstart=${touchCount}`);
  } else {
    await playbackToggle.click();
  }
  await page.waitForTimeout(800);
  // Pause auto-advance before asserting manual step control.
  await playbackToggle.click();
  await page.waitForTimeout(250);
  const currentStepNumber = async () => {
    const label = await page.locator('[aria-current="step"]').first().getAttribute('aria-label');
    return Number(label?.match(/ステップ(\d+):/)?.[1] ?? NaN);
  };
  const stepBefore = await currentStepNumber();
  const bulletsBefore = await page.getByTestId('step-bullet-list').innerText();
  await page.getByRole('button', { name: '次のステップへ (右矢印)' }).click();
  await page.waitForTimeout(150);
  const stepAfter = await currentStepNumber();
  const bulletsAfter = await page.getByTestId('step-bullet-list').innerText();
  check(
    'playback + step navigation',
    Number.isFinite(stepBefore) &&
      Number.isFinite(stepAfter) &&
      stepAfter > stepBefore &&
      bulletsAfter.length > 0 &&
      bulletsAfter !== bulletsBefore,
    `step ${stepBefore} → ${stepAfter} / ${bulletsAfter.slice(0, 20)}`,
  );

  // Sample image launch creates a second session which is persisted immediately.
  await page.getByRole('button', { name: '戻る' }).click();
  await page.getByRole('button', { name: /開く/ }).first().click();
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 20000 });
  check('sample image → live studio', true);

  // History reopen flow.
  await page.getByRole('button', { name: /履歴/ }).click();
  await page.getByText('履歴', { exact: true }).first().waitFor();
  const openButtons = page.getByRole('button', { name: '実況を開く' });
  const sessionCount = await openButtons.count();
  check('history contains both sessions', sessionCount >= 2, `${sessionCount} sessions`);
  await page.screenshot({ path: path.join(artifactsDir, `${artifactKey}-02-history.png`), fullPage: true });
  await runAxe('history');
  await runAxe('weakness dashboard', 'section[aria-label="弱点テクニック分析ダッシュボード"]');
  check(
    'weakness scorebar semantics',
    (await page.getByRole('progressbar').count()) > 0,
  );
  await openButtons.first().click();
  await page.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 10000 });
  check('history session reopens', true);

  // Generate workspace (AI作問) is the third main tab.
  await page.getByRole('button', { name: '戻る' }).click();
  await page.getByRole('button', { name: 'AI作問' }).click();
  await page.getByText('難易度').first().waitFor({ timeout: 10000 });
  await runAxe('generate');

  // AI作問 → ExamSolver (demo mode makes this deterministic offline).
  await page.getByRole('button', { name: '共通テスト', exact: true }).click();
  await page.getByRole('button', { name: '問題を作成' }).click();
  await page.getByRole('button', { name: '採点・解説へ' }).waitFor({ timeout: 60000 });
  await runAxe('exam solver');

  // Escape must close settings even when focus is on a native <select>.
  await page.getByRole('button', { name: 'AI・音声設定' }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByRole('dialog').locator('select').first().focus();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  check('settings Escape from select', true);

  // Keyboard-only tab navigation must actually move focus to a primary control.
  const focusBefore = await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) ?? '');
  await page.keyboard.press('Tab');
  const focusAfter = await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) ?? '');
  const activeTag = await page.evaluate(() => document.activeElement?.tagName);
  check(
    'keyboard focus moves',
    focusAfter !== focusBefore && (activeTag === 'BUTTON' || activeTag === 'A'),
    activeTag ?? 'none',
  );

  check('no uncaught browser errors', pageErrors.length === 0, pageErrors.join(' | '));
} catch (err) {
  check('E2E flow completed', false, err instanceof Error ? err.message : String(err));
  await page.screenshot({ path: path.join(artifactsDir, `${artifactKey}-failure.png`), fullPage: true }).catch(() => {});
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} E2E checks passed`);
process.exit(failed.length ? 1 : 0);
