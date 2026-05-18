// Recapture report + result for the regenerated session to show new fields are visible.
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PASS = fs.readFileSync('.env.local', 'utf-8').match(/^ADMIN_PASSWORD=(.*)$/m)?.[1] ?? '';
const TARGET = '_YqsDZGXS7j5';
const SCREENS = path.join(process.cwd(), 'qa/screenshots');

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 2 },
});

try {
  const loginPage = await browser.newPage();
  await loginPage.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle0' });
  await loginPage.waitForSelector('input[type="password"]');
  await loginPage.type('input[type="password"]', PASS);
  await Promise.all([
    loginPage.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}),
    loginPage.click('button[type="submit"]'),
  ]);
  await loginPage.close();

  for (const [label, url] of [
    ['result-fresh', `${BASE}/result/${TARGET}`],
    ['report-fresh', `${BASE}/admin/sessions/${TARGET}/report`],
  ]) {
    const p = await browser.newPage();
    await p.goto(url, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1500));
    const file = path.join(SCREENS, `regenerated-${label}.png`);
    await p.screenshot({ path: file, fullPage: true });
    // probe specifically for summary text in report
    if (label === 'report-fresh') {
      const probes = await p.evaluate(() => {
        const text = document.body.innerText;
        // learner_summary content from regen result (first 30 chars)
        return {
          learnerHasContent: /서론에서 주장을|글의 설|논설문|주장과|근거를|글쓰기/.test(text),
          parentHasContent: /자녀가|가정에서|보호자|아이가/.test(text),
          parentEmpty:      text.includes('(요약 없음)'),
        };
      });
      console.log(`   ${file} — learner content:${probes.learnerHasContent ? '✓' : '✗'} parent content:${probes.parentHasContent ? '✓' : '✗'} (요약 없음):${probes.parentEmpty ? '⚠' : '✓'}`);
    } else {
      console.log(`   ${file}`);
    }
    await p.close();
  }
} finally {
  await browser.close();
}
