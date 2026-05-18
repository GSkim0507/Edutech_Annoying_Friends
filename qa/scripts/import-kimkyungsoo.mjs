// One-off importer for 김경수 session — 2nd-round diagnostic data check.
// Usage: node --env-file=.env.local qa/scripts/import-kimkyungsoo.mjs

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@libsql/client';
import { importV2Json } from '../../lib/import_v2.ts';

const FIXTURE = '/Users/ks.kim/Downloads/세션_i6O_WTwJbnUT_김경수.json';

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
  const r = await db.execute({
    sql: `SELECT member_id FROM members
          WHERE status IN ('active','pending') AND (nickname = ? OR real_name = ?)
          LIMIT 1`,
    args: [personaName, personaName],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);
  const memberId = await nextMemberId(2026);
  await db.execute({
    sql: `INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
          VALUES(?, ?, ?, ?, 'active', datetime('now'))`,
    args: [memberId, personaName, personaName, grade ?? 5],
  });
  return memberId;
}

if (!fs.existsSync(FIXTURE)) { console.error('file missing:', FIXTURE); process.exit(1); }
const doc = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
const sessionId = doc.session?.id;
const personaName = doc.session?.persona_name ?? 'unknown';
const grade = doc.session?.grade ?? 5;

console.log(`📂 session=${sessionId} persona=${personaName} grade=${grade}`);

const exists = await db.execute({
  sql: `SELECT id FROM work_session WHERE id = ?`, args: [sessionId],
});
if (exists.rows.length > 0) {
  console.log(`⚠️  already exists — reusing for QA`);
} else {
  const ownerMemberId = await ensureMember(personaName, grade);
  console.log(`👤 owner_member_id=${ownerMemberId}`);
  await importV2Json(db, doc, { ownerMemberId });
  console.log(`✓ imported`);
}

// Persist summary
const outPath = path.join(process.cwd(), 'qa/kimkyungsoo-summary.json');
const m = await db.execute({
  sql: `SELECT member_id FROM members WHERE nickname = ? OR real_name = ? LIMIT 1`,
  args: [personaName, personaName],
});
const memberId = String(m.rows[0]?.member_id ?? '');
fs.writeFileSync(outPath, JSON.stringify({ sessionId, memberId, personaName, grade }, null, 2));
console.log(`📝 wrote ${outPath}`);
