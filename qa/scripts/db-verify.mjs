// DB-level verification for QA report.
// Confirms: schema column added, fixtures persisted, regenerated closure has new fields.
import { createClient } from '@libsql/client';

const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
const SESSION_IDS = ['_YqsDZGXS7j5', 'eNtaeQMs9ida', 'E8CzHj7f_w_T'];

const report = { schema: {}, sessions: {}, closures: {}, turns: {} };

// 1. Schema column check
const cols = await db.execute(`PRAGMA table_info(turn)`);
const colNames = cols.rows.map((r) => r.name);
report.schema = {
  turn_columns: colNames,
  has_responds_to_turn_id: colNames.includes('responds_to_turn_id'),
};
const idx = await db.execute(`PRAGMA index_list(turn)`);
report.schema.indexes = idx.rows.map((r) => r.name);

// 2. Each session
for (const sid of SESSION_IDS) {
  const sR = await db.execute({ sql: `SELECT id, mode, team_kind, status, current_phase, topic, title FROM work_session WHERE id = ?`, args: [sid] });
  if (sR.rows.length === 0) {
    report.sessions[sid] = { exists: false };
    continue;
  }
  const sess = sR.rows[0];
  const tR = await db.execute({ sql: `SELECT COUNT(*) c FROM turn t JOIN slot s ON s.id = t.slot_id WHERE s.work_session_id = ?`, args: [sid] });
  const slR = await db.execute({ sql: `SELECT COUNT(*) c FROM slot WHERE work_session_id = ? AND status = 'committed'`, args: [sid] });
  report.sessions[sid] = {
    exists: true,
    mode: sess.mode, team_kind: sess.team_kind, status: sess.status, current_phase: sess.current_phase,
    topic: String(sess.topic).slice(0, 60),
    title: sess.title ? String(sess.title).slice(0, 60) : null,
    total_turns: Number(tR.rows[0].c),
    committed_slots: Number(slR.rows[0].c),
  };

  const cR = await db.execute({ sql: `SELECT scope, member_id, closure_type, persuasion_pct, rationale_json FROM closure WHERE work_session_id = ?`, args: [sid] });
  report.closures[sid] = cR.rows.map((row) => {
    let r = {};
    try { r = JSON.parse(String(row.rationale_json)); } catch {}
    return {
      scope: row.scope,
      member_id: row.member_id,
      closure_type: row.closure_type,
      persuasion_pct: row.persuasion_pct,
      has_learner_summary: !!(r.learner_summary && String(r.learner_summary).trim()),
      has_parent_summary: !!(r.parent_summary && String(r.parent_summary).trim()),
      learner_summary_excerpt: r.learner_summary ? String(r.learner_summary).slice(0, 100) + '…' : null,
      parent_summary_excerpt: r.parent_summary ? String(r.parent_summary).slice(0, 100) + '…' : null,
      structure_score: r.structure_assessment?.score ?? null,
      content_score: r.content_assessment?.score ?? null,
      feedback_score: r.feedback_acceptance?.score ?? null,
    };
  });

  // turn-level: responds_to_turn_id distribution
  const distR = await db.execute({
    sql: `SELECT
            SUM(CASE WHEN t.responds_to_turn_id IS NOT NULL THEN 1 ELSE 0 END) as paired,
            SUM(CASE WHEN t.responds_to_turn_id IS NULL THEN 1 ELSE 0 END) as null_count
          FROM turn t JOIN slot s ON s.id = t.slot_id
          WHERE s.work_session_id = ? AND t.role = 'student'`,
    args: [sid],
  });
  report.turns[sid] = {
    student_turns_with_responds_to: Number(distR.rows[0].paired ?? 0),
    student_turns_without_responds_to: Number(distR.rows[0].null_count ?? 0),
  };
}

console.log(JSON.stringify(report, null, 2));
import fs from 'node:fs';
fs.writeFileSync('qa/db-verify.json', JSON.stringify(report, null, 2));
console.log('\n📝 wrote qa/db-verify.json');
