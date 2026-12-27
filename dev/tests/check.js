// Opens the newest app file in Chromium: it must render, show the version from
// package.json in Settings, and log no errors. Optional: WD_SHOT=<file.png>.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const root = path.join(__dirname, '../..');
const n = require(path.join(root, 'package.json')).version.split('.')[0];
const file = path.join(root, 'app', `WD_Womens_First_Team_Matchroom_v${n}.html`);

(async () => {
  const html = fs.readFileSync(file);
  const server = http.createServer((q, r) => {
    if (q.url !== '/') return r.writeHead(204).end();
    r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await page.goto(`http://localhost:${server.address().port}/`);
    await page.waitForFunction(() => document.body.innerText.trim().length > 50, null, { timeout: 15000 });
    // A fresh profile shows the welcome tour on top of everything.
    const tour = page.locator('.wd-tour');
    await tour.waitFor({ timeout: 3000 }).catch(() => {});
    if (await tour.count()) {
      await page.keyboard.press('Escape');
      if (await tour.count()) await tour.getByRole('button', { name: /skip|close|end/i }).first().click();
      await tour.waitFor({ state: 'detached' });
    }
    await page.getByText('Settings', { exact: true }).first().click();
    await page.getByText(new RegExp(`(version |v)${n}\\b`, 'i')).first().waitFor({ timeout: 10000 });
    if (process.env.WD_SHOT) await page.screenshot({ path: process.env.WD_SHOT });
  } finally {
    await browser.close();
    server.close();
  }
  if (errors.length) throw new Error('Page errors:\n' + errors.join('\n'));
  console.log(`OK: version ${n} opens, Settings shows it, no errors.`);
})().catch((e) => { console.error(e); process.exit(1); });
