// Cross-cutting checks across all sessions / turns.
import { createClient } from '@libsql/client';
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

console.log('=== 1. responds_to_turn_id population by recency ===');
const rt = await db.execute(`
  SELECT
    SUM(CASE WHEN responds_to_turn_id IS NULL THEN 1 ELSE 0 END) AS null_count,
    SUM(CASE WHEN responds_to_turn_id IS NOT NULL THEN 1 ELSE 0 END) AS set_count,
    COUNT(*) AS total
  FROM turn`);
console.log(rt.rows[0]);

console.log('\n=== 2. responds_to_turn_id per session for new (post-2026-05-09) sessions ===');
const sessRt = await db.execute(`
  SELECT ws.id, ws.started_at,
    SUM(CASE WHEN t.responds_to_turn_id IS NULL THEN 1 ELSE 0 END) AS null_rt,
    SUM(CASE WHEN t.responds_to_turn_id IS NOT NULL THEN 1 ELSE 0 END) AS set_rt,
    COUNT(t.id) AS nturns
  FROM work_session ws JOIN slot s ON s.work_session_id=ws.id JOIN turn t ON t.slot_id=s.id
  WHERE ws.started_at > '2026-05-09'
  GROUP BY ws.id ORDER BY ws.started_at DESC LIMIT 15`);
for (const r of sessRt.rows) console.log(`  ${r.id} ${String(r.started_at).slice(0,10)} null=${r.null_rt} set=${r.set_rt} total=${r.nturns}`);

console.log('\n=== 3. responds_to vs prior assistant — same slot? ===');
const cross = await db.execute(`
  SELECT t.id AS t_id, t.slot_id AS t_slot, p.id AS p_id, p.slot_id AS p_slot, p.role AS p_role
  FROM turn t JOIN turn p ON p.id = t.responds_to_turn_id
  WHERE t.responds_to_turn_id IS NOT NULL AND t.slot_id <> p.slot_id
  LIMIT 20`);
console.log(`  cross-slot rt pairs: ${cross.rows.length}`);
for (const r of cross.rows) console.log(`    turn#${r.t_id} slot${r.t_slot} → turn#${r.p_id} slot${r.p_slot} role=${r.p_role}`);

console.log('\n=== 4. responds_to references non-assistant turn? ===');
const nonAssist = await db.execute(`
  SELECT t.id, t.role AS t_role, p.id AS p_id, p.role AS p_role
  FROM turn t JOIN turn p ON p.id=t.responds_to_turn_id
  WHERE p.role <> 'assistant' LIMIT 20`);
console.log(`  non-assistant referenced: ${nonAssist.rows.length}`);
for (const r of nonAssist.rows) console.log(`    turn#${r.id}(${r.t_role}) → turn#${r.p_id}(${r.p_role})`);

console.log('\n=== 5. responds_to set on assistant turns? ===');
const onAsst = await db.execute(`
  SELECT id, role, responds_to_turn_id FROM turn
  WHERE role='assistant' AND responds_to_turn_id IS NOT NULL LIMIT 20`);
console.log(`  assistant turns with rt set: ${onAsst.rows.length}`);

console.log('\n=== 6. argument_method_label distribution in curriculum_signals_json ===');
const labels = await db.execute(`
  SELECT curriculum_signals_json FROM turn
  WHERE curriculum_signals_json IS NOT NULL AND role='assistant' AND triggered_by='submit'`);
const labelCount = {};
for (const r of labels.rows) {
  try {
    const c = JSON.parse(String(r.curriculum_signals_json));
    if (c?.phase === 'body') {
      const l = c.argument_method_label ?? '__null__';
      labelCount[l] = (labelCount[l] ?? 0) + 1;
    }
  } catch {}
}
for (const [l, n] of Object.entries(labelCount).sort((a,b)=>b[1]-a[1])) console.log(`  ${l}: ${n}`);

console.log('\n=== 7. weakest_violation_label NULL ratio on body/submit assistant turns ===');
const wkn = await db.execute(`
  SELECT
    SUM(CASE WHEN t.weakest_violation_label IS NULL THEN 1 ELSE 0 END) AS null_w,
    COUNT(*) AS total
  FROM turn t JOIN slot s ON s.id=t.slot_id
  WHERE t.role='assistant' AND t.triggered_by='submit' AND s.phase='body'`);
console.log(wkn.rows[0]);

console.log('\n=== 8. Sessions where last_updated < started_at (negative duration) ===');
const neg = await db.execute(`
  SELECT id, started_at, last_updated FROM work_session
  WHERE last_updated < started_at`);
for (const r of neg.rows) console.log(`  ${r.id} started=${r.started_at} last=${r.last_updated}`);
console.log(`  count: ${neg.rows.length}`);

console.log('\n=== 9. Sessions with help triggered turns — verify role ===');
const help = await db.execute(`
  SELECT t.id, t.role, t.triggered_by, t.help_domain, s.phase, s.paragraph_idx
  FROM turn t JOIN slot s ON s.id=t.slot_id WHERE t.triggered_by='help' LIMIT 20`);
console.log(`  help-triggered total: ${help.rows.length}`);
for (const r of help.rows) console.log(`    #${r.id} ${r.role} help_domain=${r.help_domain} phase=${r.phase}/p${r.paragraph_idx}`);

console.log('\n=== 10. Closures: scope mix ===');
const sc = await db.execute(`SELECT scope, COUNT(*) AS n FROM closure GROUP BY scope`);
for (const r of sc.rows) console.log(`  ${r.scope}: ${r.n}`);

console.log('\n=== 11. rationale_json key presence for new fields ===');
const cs = await db.execute(`SELECT id, scope, rationale_json FROM closure`);
let learnerCount = 0, parentCount = 0, hookCount = 0, axisCount = 0, total = 0;
for (const r of cs.rows) {
  total++;
  try {
    const j = JSON.parse(String(r.rationale_json));
    if (j.learner_summary) learnerCount++;
    if (j.parent_summary) parentCount++;
    if (j.persuasion_hook) hookCount++;
    if (j.structure_assessment || j.content_assessment || j.feedback_acceptance) axisCount++;
  } catch {}
}
console.log(`  total closures=${total} learner_summary=${learnerCount} parent_summary=${parentCount} persuasion_hook=${hookCount} axis_present=${axisCount}`);

console.log('\n=== 12. learner_summary / parent_summary that contain real names from members ===');
const memNames = await db.execute(`SELECT DISTINCT real_name FROM members`);
const names = memNames.rows.map(r => String(r.real_name)).filter(Boolean);
const csj = await db.execute(`SELECT c.id, c.work_session_id, c.scope, c.rationale_json FROM closure c`);
for (const r of csj.rows) {
  let j;
  try { j = JSON.parse(String(r.rationale_json)); } catch { continue; }
  const fields = ['learner_summary','parent_summary','persuasion_hook','reasoning'];
  for (const f of fields) {
    const txt = j[f];
    if (!txt) continue;
    for (const n of names) {
      if (n.length >= 2 && String(txt).includes(n)) {
        console.log(`  closure#${r.id} sess=${r.work_session_id} scope=${r.scope} field=${f} contains "${n}" → ${String(txt).slice(0,120)}`);
      }
    }
  }
}
