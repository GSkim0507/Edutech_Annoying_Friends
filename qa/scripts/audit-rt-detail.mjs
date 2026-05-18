import { createClient } from '@libsql/client';
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

console.log('=== schema columns of turn table ===');
const sch = await db.execute(`PRAGMA table_info(turn)`);
for (const r of sch.rows) console.log(`  ${r.name} ${r.type} default=${r.dflt_value}`);

console.log('\n=== most recent turns in newest sessions, with full responds_to context ===');
const r = await db.execute(`
  SELECT t.id, t.idx_in_session, t.role, t.triggered_by, t.responds_to_turn_id, t.timestamp, s.work_session_id, s.id AS slot_id
  FROM turn t JOIN slot s ON s.id=t.slot_id
  WHERE s.work_session_id IN ('RGpBx67-cXE2', 'J-aIlOpHpuKa', 'E8CzHj7f_w_T')
  ORDER BY t.id`);
for (const x of r.rows) console.log(`  turn#${x.id} sess=${x.work_session_id} slot=${x.slot_id} idx=${x.idx_in_session} ${x.role} ${x.triggered_by} rt=${x.responds_to_turn_id} ts=${x.timestamp}`);

console.log('\n=== After 2nd student turn in same slot — should have rt set if helper works ===');
const after = await db.execute(`
  SELECT t.id, t.role, t.idx_in_session, t.responds_to_turn_id, t.slot_id
  FROM turn t
  WHERE t.role = 'student' AND t.id IN (
    SELECT b.id FROM turn a JOIN turn b ON a.slot_id=b.slot_id AND a.idx_in_session < b.idx_in_session AND a.role='assistant' AND b.role='student'
  )
  ORDER BY t.id DESC LIMIT 30`);
for (const x of after.rows) console.log(`  turn#${x.id} slot${x.slot_id} idx=${x.idx_in_session} ${x.role} rt=${x.responds_to_turn_id}`);
