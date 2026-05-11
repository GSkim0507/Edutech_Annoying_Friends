import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url) {
  console.error('❌ TURSO_DATABASE_URL is not set. Run with --env-file=.env.local');
  process.exit(1);
}

const db = createClient({ url, authToken });

// v1, v2 모든 테이블 + v3에서 새로 만들 테이블도 안전하게 DROP
const DROP_TABLES = [
  'closures',
  'calibrations',
  'phase_paragraph_commits',
  'phase_commits',
  'turns',
  'draft_revisions',
  'sessions',
  // v3 자체도 재실행 안전성 위해 drop
  'closure',
  'turn',
  'draft',
  'slot',
  'work_session',
  'members',
];

const DROP_TRIGGERS = ['trg_slot_owner_immutable'];

console.log(`\n⚠️  Migrating to v3 on:\n   ${url}\n`);

// FK 끄고 DROP — v2 cross-FK 때문에 켜진 상태로는 일부 DROP이 실패
await db.execute('PRAGMA foreign_keys = OFF');

for (const trg of DROP_TRIGGERS) {
  try {
    await db.execute(`DROP TRIGGER IF EXISTS ${trg}`);
    console.log(`   ✓ DROP TRIGGER ${trg}`);
  } catch (e) {
    console.warn(`   ⚠ DROP TRIGGER ${trg}: ${e.message}`);
  }
}

for (const t of DROP_TABLES) {
  try {
    await db.execute(`DROP TABLE IF EXISTS ${t}`);
    console.log(`   ✓ DROP ${t}`);
  } catch (e) {
    console.warn(`   ⚠ DROP ${t}: ${e.message}`);
  }
}

await db.execute('PRAGMA foreign_keys = ON');

// SQL 파서 — BEGIN...END 블록 안의 세미콜론 무시
function splitSqlStatements(sql) {
  const stmts = [];
  let buf = '';
  let depth = 0;
  const lines = sql.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (/\bBEGIN\b/i.test(trimmed)) depth++;
    if (/\bEND\b/i.test(trimmed)) depth--;
    buf += line + '\n';
    if (depth === 0 && buf.trimEnd().endsWith(';')) {
      const s = buf.trim().replace(/;$/, '').trim();
      if (s.length > 0) stmts.push(s);
      buf = '';
    }
  }
  const tail = buf.trim();
  if (tail.length > 0) stmts.push(tail);
  return stmts;
}

const schemaPath = path.join(projectRoot, 'data/schema.sql');
const raw = fs.readFileSync(schemaPath, 'utf-8');
const cleaned = raw
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n');
const stmts = splitSqlStatements(cleaned);

console.log(`\n🚀 Creating v3 schema (${stmts.length} statements)\n`);
let ok = 0;
for (const s of stmts) {
  try {
    await db.execute(s);
    const preview = s.replace(/\s+/g, ' ').slice(0, 70);
    console.log(`   ✓ ${preview}${s.length > 70 ? '...' : ''}`);
    ok++;
  } catch (e) {
    console.error(`   ✗ ${s.slice(0, 70)}\n     ${e.message}`);
    process.exit(1);
  }
}

console.log(`\n✅ Migrated ${ok} statements successfully.\n`);
