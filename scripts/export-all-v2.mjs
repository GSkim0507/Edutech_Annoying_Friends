// v2 운영 DB의 모든 세션을 JSON 파일로 일괄 export.
// 마이그레이션 전 백업 용도.
//
// 사용:
//   npm run db:export-all-v2 -- <output-dir>
//   (기본: ./backups/v2-export)

import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url) {
  console.error('❌ TURSO_DATABASE_URL is not set. Run with --env-file=.env.local');
  process.exit(1);
}

const outDir = process.argv[2] ?? './backups/v2-export';
fs.mkdirSync(outDir, { recursive: true });

const db = createClient({ url, authToken });

console.log(`\n📦 Exporting all v2 sessions to: ${outDir}\n`);

// 1. 모든 세션 ID 조회
const sessionsResult = await db.execute('SELECT id, persona_name FROM sessions ORDER BY started_at');
const sessions = sessionsResult.rows;

if (sessions.length === 0) {
  console.log('   ⚠ No sessions found in sessions table.');
  process.exit(0);
}

console.log(`   Found ${sessions.length} sessions\n`);

let exported = 0;
let failed = 0;

for (const s of sessions) {
  const id = s.id;
  try {
    const [sessionRow, drafts, turns, calibrations, phaseCommits, closure] = await Promise.all([
      db.execute({ sql: 'SELECT * FROM sessions WHERE id = ?', args: [id] }),
      db.execute({
        sql: 'SELECT * FROM draft_revisions WHERE session_id = ? ORDER BY phase, paragraph_idx, id',
        args: [id],
      }),
      db.execute({ sql: 'SELECT * FROM turns WHERE session_id = ? ORDER BY idx', args: [id] }),
      db.execute({ sql: 'SELECT * FROM calibrations WHERE session_id = ? ORDER BY id', args: [id] }),
      db.execute({
        sql: 'SELECT * FROM phase_paragraph_commits WHERE session_id = ?',
        args: [id],
      }),
      db.execute({ sql: 'SELECT * FROM closures WHERE session_id = ?', args: [id] }),
    ]);

    if (sessionRow.rows.length === 0) {
      console.warn(`   ⚠ ${id}: session row missing, skipping`);
      continue;
    }

    const closureRow = closure.rows[0];
    const payload = {
      schema_version: '2.0',
      exported_at: new Date().toISOString(),
      session: sessionRow.rows[0],
      drafts: drafts.rows,
      turns: turns.rows,
      calibrations: calibrations.rows.map((c) => ({
        ...c,
        signals: JSON.parse(c.signals_json),
        curriculum_signals: c.curriculum_signals_json ? JSON.parse(c.curriculum_signals_json) : null,
      })),
      phase_commits: phaseCommits.rows,
      closure: closureRow
        ? {
            ...closureRow,
            rationale: JSON.parse(closureRow.rationale_json),
          }
        : null,
    };

    // 파일명: session__<id>_<persona>.json (한글 보존)
    const persona = String(s.persona_name).replace(/[\/\\:*?"<>|]/g, '_');
    const fileName = `session__${id}_${persona}.json`;
    const fullPath = path.join(outDir, fileName);
    fs.writeFileSync(fullPath, JSON.stringify(payload, null, 2), 'utf-8');

    console.log(
      `   ✓ ${fileName}  (drafts=${drafts.rows.length}, turns=${turns.rows.length}, cal=${calibrations.rows.length})`
    );
    exported++;
  } catch (e) {
    console.error(`   ✗ ${id}: ${e.message}`);
    failed++;
  }
}

console.log(`\n✅ Exported ${exported} / ${sessions.length} sessions (failed: ${failed}) → ${outDir}\n`);
