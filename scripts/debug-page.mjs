import { chromium } from 'playwright-core';
const browser = await chromium.launch({
  executablePath: process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  headless: true,
  args: ['--no-sandbox'],
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => console.log('CONSOLE', m.type(), m.text().slice(0, 400)));
page.on('requestfailed', (r) => console.log('REQFAIL', r.url(), r.failure()?.errorText));
const res = await page.goto(process.env.E2E_BASE_URL || 'http://localhost:5173/', {
  waitUntil: 'domcontentloaded',
});
console.log('status', res?.status(), 'title', await page.title());
await page.waitForTimeout(3000);
console.log('body', (await page.locator('body').innerText()).slice(0, 1200));
console.log('buttons', JSON.stringify(await page.getByRole('button').allInnerTexts()));
await browser.close();
