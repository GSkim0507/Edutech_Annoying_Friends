// Verify report metric computations against actual data for specific sessions.
import { createClient } from '@libsql/client';
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

const SAMPLES = ['E8CzHj7f_w_T', 'J-aIlOpHpuKa', 'sHCrGmeq1z68', '_YqsDZGXS7j5', 'eNtaeQMs9ida', 'BBgI6iZihOPv', 'ZpIXYkTSPosJ'];

for (const sid of SAMPLES) {
  console.log(`\n### ${sid} ###`);

  // Owner picked by aggregator (LIMIT 1)
  const own = await db.execute({
    sql: `SELECT m.member_id, m.real_name, m.nickname, m.grade
          FROM slot s JOIN members m ON m.member_id = s.owner_member_id
          WHERE s.work_session_id = ? AND s.owner_member_id IS NOT NULL LIMIT 1`,
    args: [sid]});
  console.log(`  aggregator-picked owner: ${own.rows[0]?.member_id} ${own.rows[0]?.real_name}`);

  // All distinct owners
  const allOwn = await db.execute({
    sql: `SELECT DISTINCT m.member_id, m.real_name, m.nickname
          FROM slot s JOIN members m ON m.member_id = s.owner_member_id
          WHERE s.work_session_id = ? AND s.owner_member_id IS NOT NULL`,
    args: [sid]});
  console.log(`  all owners: ${allOwn.rows.map(r => `${r.member_id}(${r.real_name})`).join(', ')}`);

  // Draft source distribution
  const ds = await db.execute({
    sql: `SELECT d.source, COUNT(*) AS n FROM draft d JOIN slot s ON s.id=d.slot_id WHERE s.work_session_id = ? GROUP BY d.source`,
    args: [sid]});
  console.log(`  draft sources: ${ds.rows.map(r => `${r.source}=${r.n}`).join(', ')}`);

  // Help requests
  const hr = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM turn t JOIN slot s ON s.id=t.slot_id WHERE s.work_session_id=? AND t.role='student' AND t.triggered_by='help'`,
    args: [sid]});
  console.log(`  help requests: ${hr.rows[0].n}`);

  // Body committed slots
  const bs = await db.execute({
    sql: `SELECT COUNT(*) AS n FROM slot WHERE work_session_id=? AND phase='body' AND status='committed'`,
    args: [sid]});
  console.log(`  body committed slot count: ${bs.rows[0].n}`);

  // Closure pick logic (individual → team_aggregate)
  const cl = await db.execute({
    sql: `SELECT scope, closure_type, persuasion_pct FROM closure WHERE work_session_id=? ORDER BY id`,
    args: [sid]});
  console.log(`  closures: ${cl.rows.map(r => `${r.scope}/${r.closure_type}/${r.persuasion_pct}`).join(' | ')}`);
  const chosen = cl.rows.find(r=>r.scope==='individual') || cl.rows.find(r=>r.scope==='team_aggregate') || null;
  console.log(`  report would pick: ${chosen ? `${chosen.scope}/${chosen.persuasion_pct}` : 'NONE'}`);
}
