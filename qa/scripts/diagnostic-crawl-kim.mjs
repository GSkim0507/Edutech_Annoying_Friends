// Diagnostic crawler for 김경수 session (i6O_WTwJbnUT)
// Goal: prove that DB has rich pedagogical data but UI displays only labels.
//
// Captures, for the target session:
//   1. /result/[id]                                — full page
//   2. /result/[id]                                — close-up of ArgumentMethodCard
//   3. /result/[id]                                — close-up of RebuttalChainCard
//   4. /result/[id]/details                        — full page (admin)
//   5. /admin/sessions/[id]/report                 — full page (admin)
//   6. /admin/sessions/[id]/report                 — close-up of Page 2 본론 영역
//   7. /admin/members/[memberId]                   — session list with buttons
// Also extracts inner text of each card to embed in the report (text evidence).

import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PASS = fs.readFileSync('.env.local', 'utf-8').match(/^ADMIN_PASSWORD=(.*)$/m)?.[1] ?? '';
if (!PASS) { console.error('ADMIN_PASSWORD missing'); process.exit(1); }

const SUMMARY = JSON.parse(fs.readFileSync('qa/kimkyungsoo-summary.json', 'utf-8'));
const { sessionId, memberId, personaName } = SUMMARY;

const SCREENS = path.join(process.cwd(), 'qa/screenshots-kim-after');
fs.mkdirSync(SCREENS, { recursive: true });

const evidence = { sessionId, memberId, personaName, shots: [], domText: {} };

console.log(`\n📷 Launching Chrome → ${BASE}`);
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 2 },
});

async function snap(page, file, desc) {
  const full = path.join(SCREENS, file);
  await page.screenshot({ path: full, fullPage: true });
  console.log(`   📸 ${file} — ${desc}`);
  evidence.shots.push({ file, desc, url: page.url() });
}

async function cropElement(page, selector, file, desc) {
  const handle = await page.$(selector);
  if (!handle) {
    console.log(`   ⚠️  selector "${selector}" not found`);
    return false;
  }
  const full = path.join(SCREENS, file);
  await handle.screenshot({ path: full });
  console.log(`   ✂️  ${file} — ${desc}`);
  evidence.shots.push({ file, desc, url: page.url(), cropped: selector });
  return true;
}

try {
  // ── Login ──
  console.log('\n🔑 admin login');
  const loginPage = await browser.newPage();
  await loginPage.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle0' });
  await loginPage.waitForSelector('input[type="password"]', { timeout: 10000 });
  await loginPage.type('input[type="password"]', PASS);
  await Promise.all([
    loginPage.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}),
    loginPage.click('button[type="submit"]'),
  ]);
  console.log(`   redirected to ${loginPage.url()}`);
  await loginPage.close();

  // ── 1. /result/[id] full + close-ups ──
  console.log(`\n📄 /result/${sessionId}`);
  {
    const p = await browser.newPage();
    await p.goto(`${BASE}/result/${sessionId}`, { waitUntil: 'networkidle0', timeout: 30000 });
    await new Promise((r) => setTimeout(r, 1800));

    await snap(p, '01-result-full.png', '학생 결과 페이지 전체');

    // Find ArgumentMethodCard by heading
    const argSection = await p.evaluateHandle(() => {
      const h = Array.from(document.querySelectorAll('h3'))
        .find((n) => /내가 쓴 글쓰기 방법/.test(n.textContent ?? ''));
      return h ? h.closest('section') : null;
    });
    if (argSection && (await argSection.evaluate((el) => !!el))) {
      await argSection.screenshot({ path: path.join(SCREENS, '02-result-argument-card.png') });
      const text = await argSection.evaluate((el) => el.innerText);
      evidence.domText.argument_card = text;
      evidence.shots.push({ file: '02-result-argument-card.png', desc: '📝 내가 쓴 글쓰기 방법 카드 (close-up)', url: p.url() });
      console.log(`   ✂️  02-result-argument-card.png`);
    } else {
      console.log(`   ⚠️  ArgumentMethodCard not found`);
    }

    const rebuttalSection = await p.evaluateHandle(() => {
      const h = Array.from(document.querySelectorAll('h3'))
        .find((n) => /친구가 짚어준 부분/.test(n.textContent ?? ''));
      return h ? h.closest('section') : null;
    });
    if (rebuttalSection && (await rebuttalSection.evaluate((el) => !!el))) {
      await rebuttalSection.screenshot({ path: path.join(SCREENS, '03-result-rebuttal-card.png') });
      const text = await rebuttalSection.evaluate((el) => el.innerText);
      evidence.domText.rebuttal_card = text;
      evidence.shots.push({ file: '03-result-rebuttal-card.png', desc: '💬 친구가 짚어준 부분 카드 (close-up)', url: p.url() });
      console.log(`   ✂️  03-result-rebuttal-card.png`);
    } else {
      console.log(`   ⚠️  RebuttalChainCard not found (likely hidden — empty items)`);
      evidence.domText.rebuttal_card = '__CARD_HIDDEN__';
    }

    // Extract recap/learner card text too (메타인지 회고)
    const recapText = await p.evaluate(() => {
      const h = Array.from(document.querySelectorAll('h3'))
        .find((n) => /학습 요약|메타인지|회고/.test(n.textContent ?? ''));
      return h ? h.closest('section')?.innerText ?? null : null;
    });
    if (recapText) evidence.domText.recap_card = recapText;
    await p.close();
  }

  // ── 2. /result/[id]/details ──
  console.log(`\n📄 /result/${sessionId}/details`);
  {
    const p = await browser.newPage();
    await p.goto(`${BASE}/result/${sessionId}/details`, { waitUntil: 'networkidle0', timeout: 30000 });
    await new Promise((r) => setTimeout(r, 1500));
    await snap(p, '04-details-full.png', '/details 전체 (admin gate 통과)');

    const detailsText = await p.evaluate(() => document.body.innerText);
    evidence.domText.details_page = detailsText.slice(0, 4000);
    await p.close();
  }

  // ── 3. /admin/sessions/[id]/report ──
  console.log(`\n📄 /admin/sessions/${sessionId}/report`);
  {
    const p = await browser.newPage();
    await p.goto(`${BASE}/admin/sessions/${sessionId}/report`, { waitUntil: 'networkidle0', timeout: 30000 });
    await new Promise((r) => setTimeout(r, 1500));
    await snap(p, '05-report-full.png', 'A4 리포트 전체 (Page1 + Page2)');

    const reportText = await p.evaluate(() => document.body.innerText);
    evidence.domText.report_page = reportText.slice(0, 4000);
    await p.close();
  }

  // ── 4. /admin/members/[memberId] ──
  console.log(`\n📄 /admin/members/${memberId}`);
  {
    const p = await browser.newPage();
    await p.goto(`${BASE}/admin/members/${memberId}`, { waitUntil: 'networkidle0', timeout: 30000 });
    await new Promise((r) => setTimeout(r, 1500));
    await snap(p, '06-admin-member.png', '회원 상세 페이지 (세션 행 + 버튼)');
    await p.close();
  }
} finally {
  await browser.close();
}

// Persist evidence JSON
const out = path.join(process.cwd(), 'qa/diagnostic-evidence-after.json');
fs.writeFileSync(out, JSON.stringify(evidence, null, 2));
console.log(`\n📝 wrote ${out}`);
