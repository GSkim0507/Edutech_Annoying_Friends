// Deep inspect a single session — what data drives /details page rendering.
import { createClient } from '@libsql/client';
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

const SID = process.argv[2] || 'J-aIlOpHpuKa';

const sess = await db.execute({ sql: `SELECT * FROM work_session WHERE id = ?`, args: [SID] });
console.log('=== work_session ===');
console.log(JSON.stringify(sess.rows[0], null, 2));

const slots = await db.execute({ sql: `SELECT id, phase, paragraph_idx, status, owner_member_id FROM slot WHERE work_session_id = ? ORDER BY phase, paragraph_idx`, args: [SID] });
console.log('\n=== slots ===');
for (const r of slots.rows) console.log(`  slot#${r.id} ${r.phase}/${r.paragraph_idx} status=${r.status} owner=${r.owner_member_id}`);

const turns = await db.execute({
  sql: `SELECT t.id, t.idx_in_session, s.phase, s.paragraph_idx, t.role, t.triggered_by, t.weakest_violation_label,
               t.curriculum_signals_json IS NOT NULL as has_cur, t.responds_to_turn_id
        FROM turn t JOIN slot s ON s.id = t.slot_id
        WHERE s.work_session_id = ?
        ORDER BY t.idx_in_session`,
  args: [SID],
});
console.log('\n=== turns (idx · phase/p · role · trigger · weakest · has_cur · responds_to) ===');
for (const r of turns.rows) {
  console.log(`  #${r.idx_in_session} ${r.phase}/${r.paragraph_idx ?? '-'} ${r.role.padEnd(9)} ${(r.triggered_by ?? '-').padEnd(7)} weak=${r.weakest_violation_label ?? '-'} cur=${r.has_cur ? 'Y' : '-'} rt=${r.responds_to_turn_id ?? '-'}`);
}

const cs = await db.execute({ sql: `SELECT * FROM closure WHERE work_session_id = ?`, args: [SID] });
console.log('\n=== closures ===');
for (const c of cs.rows) {
  let r = {};
  try { r = JSON.parse(String(c.rationale_json)); } catch {}
  console.log(`  scope=${c.scope} member=${c.member_id} type=${c.closure_type} pct=${c.persuasion_pct}`);
  console.log(`    learner=${r.learner_summary ? '✓ ' + String(r.learner_summary).slice(0,80) : '✗'}`);
  console.log(`    parent =${r.parent_summary  ? '✓ ' + String(r.parent_summary).slice(0,80)  : '✗'}`);
}

// Now simulate what the /details body-table loop would render.
console.log('\n=== /details body-table simulation ===');
const bodyAssistant = await db.execute({
  sql: `SELECT t.id, t.idx_in_session, s.phase, s.paragraph_idx, t.curriculum_signals_json, t.weakest_violation_label
        FROM turn t JOIN slot s ON s.id = t.slot_id
        WHERE s.work_session_id = ? AND s.phase = 'body' AND t.role = 'assistant' AND t.triggered_by = 'submit'
        ORDER BY t.idx_in_session`,
  args: [SID],
});
for (const t of bodyAssistant.rows) {
  let label = '—', a = '—', b = '—';
  if (t.curriculum_signals_json) {
    try {
      const cur = JSON.parse(String(t.curriculum_signals_json));
      label = cur.argument_method_label ?? '분류 불가';
      a = typeof cur.appropriateness_to_thesis === 'number' ? cur.appropriateness_to_thesis.toFixed(2) : '—';
      b = typeof cur.appropriateness_to_preceding === 'number' ? cur.appropriateness_to_preceding.toFixed(2) : '—';
    } catch {}
  }
  const pidx = Number(t.paragraph_idx ?? 0) + 1;
  console.log(`  ${pidx}문단 · ${label.padEnd(8)} · 정합성(주제)=${a} · 정합성(앞문단)=${b}`);
}

// Result page derived data (bodyParaArgs)
console.log('\n=== /result ArgumentMethodCard derived (bodyParaArgs) ===');
const seen = new Set();
for (const t of bodyAssistant.rows) {
  const pidx = Number(t.paragraph_idx ?? 0);
  if (seen.has(pidx)) continue;
  let label = null;
  if (t.curriculum_signals_json) {
    try {
      const cur = JSON.parse(String(t.curriculum_signals_json));
      if (cur?.phase === 'body' && typeof cur.argument_method_label === 'string') label = cur.argument_method_label;
    } catch {}
  }
  seen.add(pidx);
  console.log(`  paragraphIdx=${pidx} label=${label}`);
}
