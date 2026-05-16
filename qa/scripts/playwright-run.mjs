// QA crawler — uses puppeteer-core with system Chrome.
// 1. Login as admin
// 2. For each of 3 fixture sessions:
//    a) Capture /result/[id] full-page screenshot
//    b) Capture /result/[id]/details full-page screenshot
//    c) Capture /admin/sessions/[id]/report full-page screenshot
// 3. Also capture admin/members/[memberId] with new buttons (one shot)
// Output: qa/screenshots/*.png + qa/run-summary.json

import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PASS = fs.readFileSync('.env.local', 'utf-8').match(/^ADMIN_PASSWORD=(.*)$/m)?.[1] ?? '';
if (!PASS) { console.error('ADMIN_PASSWORD missing'); process.exit(1); }

const SESSIONS = [
  { sessionId: '_YqsDZGXS7j5', label: 'personal-full',    desc: '개인 · 전체 글쓰기 (박재현_3)' },
  { sessionId: 'eNtaeQMs9ida', label: 'personal-focused', desc: '개인 · 부분 글쓰기 (김민준_3)' },
  { sessionId: 'E8CzHj7f_w_T', label: 'team-focused',     desc: '팀 · 부분 글쓰기 (오므라이스)' },
];

const SCREENS = path.join(process.cwd(), 'qa/screenshots');
fs.mkdirSync(SCREENS, { recursive: true });

const results = [];

console.log(`\n📷 Launching Chrome at ${CHROME}`);
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  defaultViewport: { width: 1280, height: 900, deviceScaleFactor: 2 },
});

try {
  // 1) Login
  console.log('\n🔑 Login');
  const loginPage = await browser.newPage();
  await loginPage.goto(`${BASE}/admin/login`, { waitUntil: 'networkidle0' });
  // Find password input and submit form
  await loginPage.waitForSelector('input[type="password"]', { timeout: 10000 });
  await loginPage.type('input[type="password"]', PASS);
  await Promise.all([
    loginPage.waitForNavigation({ waitUntil: 'networkidle0' }).catch(() => {}),
    loginPage.click('button[type="submit"]'),
  ]);
  console.log(`   redirected to ${loginPage.url()}`);
  await loginPage.close();

  // Cookies are stored in browser instance — reuse across pages

  for (const s of SESSIONS) {
    console.log(`\n📸 ${s.label} — ${s.desc}`);

    // a) /result/[id] (student-facing main)
    {
      const p = await browser.newPage();
      const url = `${BASE}/result/${s.sessionId}`;
      try {
        await p.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
        await new Promise((r) => setTimeout(r, 1500)); // let fade-in finish
        const file = path.join(SCREENS, `${s.label}-1-result.png`);
        await p.screenshot({ path: file, fullPage: true });
        // also inspect DOM for new card presence
        const probes = await p.evaluate(() => ({
          argMethod: !!document.body.innerText.includes('내가 쓴 글쓰기 방법'),
          rebuttal:  !!document.body.innerText.includes('친구가 짚어준 부분'),
          details:   !!document.body.innerText.includes('자세한 분석'),
          friend:    !!document.body.innerText.includes('친구의 최종 한 마디'),
          err404:    document.title.includes('404') || document.body.innerText.includes('This page could not be found'),
        }));
        results.push({ session: s.label, page: 'result', url, file, ...probes });
        console.log(`   /result        ✓ ${file} — args:${probes.argMethod ? '✓' : '✗'} rebut:${probes.rebuttal ? '✓' : '✗'} details:${probes.details ? '✓' : '✗'} friend:${probes.friend ? '✓' : '✗'}`);
      } catch (err) {
        results.push({ session: s.label, page: 'result', url, error: err.message });
        console.log(`   /result        ✗ ${err.message}`);
      }
      await p.close();
    }

    // b) /result/[id]/details (admin-gated detail)
    {
      const p = await browser.newPage();
      const url = `${BASE}/result/${s.sessionId}/details`;
      try {
        await p.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
        await new Promise((r) => setTimeout(r, 1500));
        const file = path.join(SCREENS, `${s.label}-2-details.png`);
        await p.screenshot({ path: file, fullPage: true });
        const probes = await p.evaluate(() => ({
          title:     !!document.body.innerText.includes('자세한 분석'),
          paraTable: !!document.body.innerText.includes('본론 문단별 논증 분석'),
          turnChain: !!document.body.innerText.includes('turn chain'),
          rawJson:   !!document.body.innerText.includes('Closure rationale'),
          err404:    document.title.includes('404'),
        }));
        results.push({ session: s.label, page: 'details', url, file, ...probes });
        console.log(`   /details       ✓ ${file} — title:${probes.title ? '✓' : '✗'} table:${probes.paraTable ? '✓' : '✗'} chain:${probes.turnChain ? '✓' : '✗'} raw:${probes.rawJson ? '✓' : '✗'}`);
      } catch (err) {
        results.push({ session: s.label, page: 'details', url, error: err.message });
        console.log(`   /details       ✗ ${err.message}`);
      }
      await p.close();
    }

    // c) /admin/sessions/[id]/report (server-rendered A4)
    {
      const p = await browser.newPage();
      const url = `${BASE}/admin/sessions/${s.sessionId}/report`;
      try {
        await p.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
        await new Promise((r) => setTimeout(r, 800));
        const file = path.join(SCREENS, `${s.label}-3-report.png`);
        await p.screenshot({ path: file, fullPage: true });
        const probes = await p.evaluate(() => ({
          h1:       !!document.body.innerText.includes('주장글쓰기 학습 보고서'),
          summary:  !!document.body.innerText.includes('학습 요약'),
          eval:     !!document.body.innerText.includes('평가 영역별 결과'),
          argsP2:   !!document.body.innerText.includes('본론에서 쓴 논증 방법'),
          parentP2: !!document.body.innerText.includes('보호자께'),
          printBtn: !!document.querySelector('#rb-print-btn'),
        }));
        results.push({ session: s.label, page: 'report', url, file, ...probes });
        console.log(`   /admin/.../report ✓ ${file} — h1:${probes.h1 ? '✓' : '✗'} summary:${probes.summary ? '✓' : '✗'} eval:${probes.eval ? '✓' : '✗'} argsP2:${probes.argsP2 ? '✓' : '✗'} parent:${probes.parentP2 ? '✓' : '✗'} btn:${probes.printBtn ? '✓' : '✗'}`);
      } catch (err) {
        results.push({ session: s.label, page: 'report', url, error: err.message });
        console.log(`   /admin/.../report ✗ ${err.message}`);
      }
      await p.close();
    }
  }

  // d) admin/members/[memberId] — to verify the two new buttons appear
  {
    console.log('\n📸 admin/members listing (verify new buttons)');
    const p = await browser.newPage();
    await p.goto(`${BASE}/admin/members`, { waitUntil: 'networkidle0' });
    await new Promise((r) => setTimeout(r, 1000));
    // Try to follow the first member with sessions — by querying member list via API
    const memberId = await p.evaluate(async () => {
      const r = await fetch('/api/admin/members');
      const j = await r.json();
      return j?.members?.[0]?.member_id ?? null;
    });
    if (memberId) {
      const url = `${BASE}/admin/members/${memberId}`;
      await p.goto(url, { waitUntil: 'networkidle0' });
      await new Promise((r) => setTimeout(r, 1500));
      const file = path.join(SCREENS, 'admin-member-buttons.png');
      await p.screenshot({ path: file, fullPage: true });
      const probes = await p.evaluate(() => ({
        sangse: !!document.body.innerText.includes('상세 분석'),
        report: !!document.body.innerText.includes('보고서 PDF'),
      }));
      results.push({ session: 'admin-member', page: 'member-detail', memberId, url, file, ...probes });
      console.log(`   ${file} — 상세분석 버튼:${probes.sangse ? '✓' : '✗'} 보고서 PDF 버튼:${probes.report ? '✓' : '✗'}`);
    } else {
      console.log('   ⚠ no member found via API — skipping');
    }
    await p.close();
  }

} finally {
  await browser.close();
}

fs.writeFileSync('qa/run-summary.json', JSON.stringify(results, null, 2));
console.log(`\n📝 wrote qa/run-summary.json (${results.length} entries)`);
