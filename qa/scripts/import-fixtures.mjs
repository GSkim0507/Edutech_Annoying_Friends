// QA fixture importer.
// 3 v2-format fixture JSONs → ensure member → call importV2Json → write summary.
// Usage: node --env-file=.env.local qa/scripts/import-fixtures.mjs

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { importV2Json } from '../../lib/import_v2.ts';

const FIXTURES = [
  {
    label: 'qa-personal-full',
    desc: '개인 · 전체 글쓰기',
    path: '/Users/ks.kim/Downloads/학생 글쓰기 데이터_260510/세션__YqsDZGXS7j5_박재현_3.json',
  },
  {
    label: 'qa-personal-focused',
    desc: '개인 · 부분 글쓰기',
    path: '/Users/ks.kim/Downloads/학생 글쓰기 데이터_260510/세션_eNtaeQMs9ida_김민준_3.json',
  },
  {
    label: 'qa-team-focused',
    desc: '팀 · 부분 글쓰기',
    path: '/Users/ks.kim/Downloads/세션_E8CzHj7f_w_T_오므라이스.json',
  },
];

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url) { console.error('TURSO_DATABASE_URL missing'); process.exit(1); }
const db = createClient({ url, authToken });

async function nextMemberId(year) {
  const prefix = String(year);
  const r = await db.execute({
    sql: `SELECT member_id FROM members WHERE member_id LIKE ? ORDER BY member_id DESC LIMIT 1`,
    args: [`${prefix}%`],
  });
  if (r.rows.length === 0) return `${prefix}0001`;
  const last = String(r.rows[0].member_id);
  return `${prefix}${String(Number(last.slice(4)) + 1).padStart(4, '0')}`;
}

async function ensureMember(personaName, grade) {
  // First try: existing active or pending member with matching nickname or real_name.
  const r = await db.execute({
    sql: `SELECT member_id, real_name, nickname FROM members
          WHERE status IN ('active','pending') AND (nickname = ? OR real_name = ?)
          LIMIT 1`,
    args: [personaName, personaName],
  });
  if (r.rows.length > 0) {
    return String(r.rows[0].member_id);
  }
  // Create new
  const memberId = await nextMemberId(2026);
  await db.execute({
    sql: `INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
          VALUES(?, ?, ?, ?, 'active', datetime('now'))`,
    args: [memberId, personaName, personaName, grade ?? 5],
  });
  return memberId;
}

const summary = [];
for (const f of FIXTURES) {
  console.log(`\n📂 ${f.label}: ${f.desc}`);
  console.log(`   ${f.path}`);
  if (!fs.existsSync(f.path)) {
    console.log('   ⚠️  File missing — skipping');
    summary.push({ ...f, status: 'MISSING' });
    continue;
  }
  const doc = JSON.parse(fs.readFileSync(f.path, 'utf-8'));
  const sessionId = doc.session?.id;
  const personaName = doc.session?.persona_name ?? 'unknown';
  const grade = doc.session?.grade ?? 5;

  // already imported?
  const exists = await db.execute({
    sql: `SELECT id FROM work_session WHERE id = ?`,
    args: [sessionId],
  });
  if (exists.rows.length > 0) {
    console.log(`   ⚠️  session ${sessionId} already exists — skipping (will be reused for QA)`);
    summary.push({ ...f, sessionId, status: 'ALREADY_EXISTS' });
    continue;
  }

  const ownerMemberId = await ensureMember(personaName, grade);
  console.log(`   👤 owner_member_id=${ownerMemberId} (${personaName})`);

  try {
    await importV2Json(db, doc, { ownerMemberId });
    console.log(`   ✓ imported session ${sessionId}`);
    summary.push({ ...f, sessionId, ownerMemberId, status: 'IMPORTED' });
  } catch (err) {
    console.error(`   ✗ import failed: ${err.message}`);
    summary.push({ ...f, sessionId, ownerMemberId, status: 'FAILED', error: err.message });
  }
}

console.log('\n=== SUMMARY ===');
console.log(JSON.stringify(summary, null, 2));

// Persist summary for later QA steps.
const outPath = path.join(process.cwd(), 'qa/fixture-summary.json');
fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
console.log(`\n📝 wrote ${outPath}`);
