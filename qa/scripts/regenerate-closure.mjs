// Delete then re-trigger closure for ONE session — proves new prompt produces learner_summary/parent_summary.
import { createClient } from '@libsql/client';

const TARGET = process.argv[2] || '_YqsDZGXS7j5';

const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

console.log(`\n🔄 Regenerating closure for ${TARGET}`);
const before = await db.execute({ sql: `SELECT id, rationale_json FROM closure WHERE work_session_id = ?`, args: [TARGET] });
console.log(`   existing closures: ${before.rows.length}`);
for (const row of before.rows) {
  await db.execute({ sql: `DELETE FROM closure WHERE id = ?`, args: [row.id] });
}
// Also reset session status to 'title' so re-call works (closure route requires phase 'title' or 'done')
await db.execute({ sql: `UPDATE work_session SET status='completed', current_phase='done' WHERE id = ?`, args: [TARGET] });
console.log('   deleted, status reset');

// Call API to regenerate
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error('ANTHROPIC_API_KEY missing'); process.exit(1); }

const res = await fetch(`http://localhost:3000/api/sessions/${TARGET}/closure`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ apiKey }),
});
console.log(`   POST /closure → ${res.status}`);
const body = await res.json();
if (!res.ok) {
  console.error('   ✗', body);
  process.exit(1);
}

// Re-inspect
const after = await db.execute({ sql: `SELECT scope, rationale_json FROM closure WHERE work_session_id = ?`, args: [TARGET] });
for (const row of after.rows) {
  let r = {};
  try { r = JSON.parse(String(row.rationale_json)); } catch {}
  console.log(`   scope=${row.scope} learner_summary=${r.learner_summary ? '✓ ' + String(r.learner_summary).slice(0, 60) + '…' : '✗'}`);
  console.log(`                       parent_summary=${r.parent_summary ? '✓ ' + String(r.parent_summary).slice(0, 60) + '…' : '✗'}`);
}
