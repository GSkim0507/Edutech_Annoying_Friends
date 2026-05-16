// Inspect closure state for the 3 QA sessions.
import { createClient } from '@libsql/client';

const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const SESSION_IDS = ['_YqsDZGXS7j5', 'eNtaeQMs9ida', 'E8CzHj7f_w_T'];

for (const sid of SESSION_IDS) {
  console.log(`\n=== ${sid} ===`);
  const sR = await db.execute({ sql: `SELECT id, mode, team_kind, status, current_phase FROM work_session WHERE id = ?`, args: [sid] });
  if (sR.rows.length === 0) { console.log('  (no work_session)'); continue; }
  console.log(`  session: ${JSON.stringify(sR.rows[0])}`);

  const cR = await db.execute({ sql: `SELECT scope, member_id, closure_type, persuasion_pct, rationale_json FROM closure WHERE work_session_id = ?`, args: [sid] });
  console.log(`  closures: ${cR.rows.length}`);
  for (const row of cR.rows) {
    let r = {};
    try { r = JSON.parse(String(row.rationale_json)); } catch {}
    const hasLearner = !!(r.learner_summary && String(r.learner_summary).trim());
    const hasParent = !!(r.parent_summary && String(r.parent_summary).trim());
    console.log(`    scope=${row.scope} type=${row.closure_type} pct=${row.persuasion_pct} learner=${hasLearner ? '✓' : '✗'} parent=${hasParent ? '✓' : '✗'}`);
  }

  const tR = await db.execute({ sql: `SELECT COUNT(*) c FROM turn t JOIN slot s ON s.id = t.slot_id WHERE s.work_session_id = ?`, args: [sid] });
  console.log(`  turn count: ${tR.rows[0].c}`);

  const rtR = await db.execute({ sql: `SELECT COUNT(*) c FROM turn t JOIN slot s ON s.id = t.slot_id WHERE s.work_session_id = ? AND t.responds_to_turn_id IS NOT NULL`, args: [sid] });
  console.log(`  turns with responds_to_turn_id NOT NULL: ${rtR.rows[0].c}`);
}
