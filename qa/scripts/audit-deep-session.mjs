// Deep inspect a single session — what data drives the new cards & report.
import { createClient } from '@libsql/client';
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

const SID = process.argv[2] || 'E8CzHj7f_w_T';
console.log(`### SESSION: ${SID} ###`);

const sess = await db.execute({ sql: `SELECT id, mode, team_kind, current_phase, started_at, last_updated, topic FROM work_session WHERE id=?`, args: [SID] });
console.log('\n=== session ===');
console.log(sess.rows[0]);

const slots = await db.execute({ sql: `SELECT id, phase, paragraph_idx, status, owner_member_id FROM slot WHERE work_session_id=? ORDER BY phase, paragraph_idx`, args: [SID] });
console.log('\n=== slots ===');
for (const r of slots.rows) {
  console.log(`  slot#${r.id} ${r.phase}/${r.paragraph_idx} status=${r.status} owner=${r.owner_member_id ?? '-'}`);
}

const turns = await db.execute({
  sql: `SELECT t.id, t.idx_in_session, t.slot_id, s.phase, s.paragraph_idx, s.owner_member_id,
               t.role, t.triggered_by, t.weakest_violation_label,
               t.curriculum_signals_json, t.signals_json, t.responds_to_turn_id, t.help_domain,
               substr(t.content,1,80) AS content_preview
        FROM turn t JOIN slot s ON s.id=t.slot_id
        WHERE s.work_session_id=?
        ORDER BY t.idx_in_session`,
  args: [SID]});
console.log('\n=== turns ===');
for (const r of turns.rows) {
  let amLabel = '-';
  if (r.curriculum_signals_json) {
    try { const c = JSON.parse(String(r.curriculum_signals_json)); amLabel = c.argument_method_label ?? '-'; } catch {}
  }
  console.log(`  #${String(r.idx_in_session).padStart(2)} slot${r.slot_id}/${r.phase}/${r.paragraph_idx ?? '-'} ${r.role.padEnd(9)} ${(r.triggered_by ?? '-').padEnd(6)} weak=${(r.weakest_violation_label ?? '-').padEnd(30)} amLabel=${amLabel.padEnd(10)} rt=${r.responds_to_turn_id ?? '-'} owner=${r.owner_member_id ?? '-'}`);
}

const drafts = await db.execute({
  sql: `SELECT d.id, d.slot_id, s.phase, s.paragraph_idx, d.source, d.timestamp, substr(d.content,1,80) AS p
        FROM draft d JOIN slot s ON s.id=d.slot_id
        WHERE s.work_session_id=?
        ORDER BY d.id`,
  args: [SID]});
console.log('\n=== drafts ===');
for (const r of drafts.rows) {
  console.log(`  draft#${r.id} slot${r.slot_id}/${r.phase}/${r.paragraph_idx} src=${r.source} | ${r.p}`);
}

const cs = await db.execute({ sql: `SELECT scope, member_id, closure_type, persuasion_pct, rationale_json FROM closure WHERE work_session_id=?`, args: [SID] });
console.log('\n=== closures ===');
for (const c of cs.rows) {
  console.log(`  scope=${c.scope} member=${c.member_id ?? '-'} type=${c.closure_type} pct=${c.persuasion_pct}`);
  try {
    const r = JSON.parse(String(c.rationale_json));
    console.log(`    keys: ${Object.keys(r).join(', ')}`);
    if (r.learner_summary) console.log(`    learner_summary: ${String(r.learner_summary).slice(0,200)}`);
    if (r.parent_summary)  console.log(`    parent_summary : ${String(r.parent_summary).slice(0,200)}`);
    if (r.persuasion_hook) console.log(`    persuasion_hook: ${String(r.persuasion_hook).slice(0,200)}`);
  } catch {}
}

// Body assistant submit turns — drive ArgumentMethodCard & RebuttalChainCard & /details body table
console.log('\n=== bodyAssistant submit turns (drive new cards) ===');
const bodyAssist = turns.rows.filter(r => r.phase === 'body' && r.role === 'assistant' && r.triggered_by === 'submit');
for (const t of bodyAssist) {
  let amLabel = '—', a='—', b='—';
  if (t.curriculum_signals_json) {
    try {
      const cur = JSON.parse(String(t.curriculum_signals_json));
      amLabel = cur.argument_method_label ?? '분류 불가';
      a = typeof cur.appropriateness_to_thesis === 'number' ? cur.appropriateness_to_thesis.toFixed(2) : '—';
      b = typeof cur.appropriateness_to_preceding === 'number' ? cur.appropriateness_to_preceding.toFixed(2) : '—';
    } catch {}
  }
  console.log(`  #${t.idx_in_session} slot${t.slot_id}/p${t.paragraph_idx} amLabel=${amLabel.padEnd(10)} thesis=${a} prec=${b} weak=${t.weakest_violation_label ?? '-'} owner=${t.owner_member_id ?? '-'}`);
}

console.log('\n=== /details body table (NO dedup) ===');
for (const t of bodyAssist) {
  let amLabel = '—';
  if (t.curriculum_signals_json) {
    try { const cur = JSON.parse(String(t.curriculum_signals_json)); amLabel = cur.argument_method_label ?? '분류 불가'; } catch {}
  }
  console.log(`  row: ${Number(t.paragraph_idx ?? 0) + 1}문단 · ${amLabel}`);
}

console.log('\n=== /result ArgumentMethodCard (first-occurrence per paragraph) ===');
const seen = new Set();
for (const t of bodyAssist) {
  const pidx = Number(t.paragraph_idx ?? 0);
  if (seen.has(pidx)) continue;
  seen.add(pidx);
  let label = null;
  if (t.curriculum_signals_json) {
    try { const cur = JSON.parse(String(t.curriculum_signals_json)); if (cur?.phase === 'body' && typeof cur.argument_method_label === 'string') label = cur.argument_method_label; } catch {}
  }
  console.log(`  paragraphIdx=${pidx} label=${label}`);
}

console.log('\n=== Rebuttal chain (adjacent labels) ===');
for (let i = 0; i < bodyAssist.length - 1; i++) {
  const cur = bodyAssist[i].weakest_violation_label ?? null;
  const next = bodyAssist[i + 1].weakest_violation_label ?? null;
  if (!cur) { console.log(`  i=${i} cur=NULL skip`); continue; }
  let resolved = null;
  if (next === null) resolved = null;
  else if (next === cur) resolved = false;
  else resolved = true;
  console.log(`  pair#${bodyAssist[i].idx_in_session}→#${bodyAssist[i+1].idx_in_session} cur="${cur}" next="${next ?? 'NULL'}" resolved=${resolved}`);
}
