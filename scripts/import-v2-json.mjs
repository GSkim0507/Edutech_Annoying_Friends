// v2 JSON export를 v3 schema로 import.
// v2 → v3 변환 규칙:
//   - mode='full', team_kind='solo' (v2에는 모드/팀 개념 없음)
//   - drafts/turns/calibrations/phase_commits → 슬롯 단위로 재구성
//   - calibrations의 signals_json 등은 동일 phase·paragraph_idx의 assistant turn에 흡수
//   - closure → closure (scope='individual', member_id=opts.ownerMemberId)

import fs from 'node:fs';
import { createClient } from '@libsql/client';

/**
 * @param {import('@libsql/client').Client} db
 * @param {object} v2Doc — parsed v2 JSON
 * @param {object} opts
 * @param {string} opts.ownerMemberId — 매칭된 회원 ID (required for closure)
 */
export async function importV2Json(db, v2Doc, opts = {}) {
  const session = v2Doc.session;
  const drafts = v2Doc.drafts ?? [];
  const turns = v2Doc.turns ?? [];
  const calibrations = v2Doc.calibrations ?? [];
  const phaseCommits = v2Doc.phase_commits ?? [];
  const closureV2 = v2Doc.closure;
  const ownerMemberId = opts.ownerMemberId ?? null;

  // 1. work_session
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, title, status, current_phase, started_at, last_updated)
          VALUES (?, 'full', NULL, 'solo', ?, ?, ?, ?, ?, ?)`,
    args: [
      session.id,
      session.topic,
      session.title ?? null,
      session.status === 'completed' ? 'completed' : 'in_progress',
      session.current_phase ?? null,
      session.started_at,
      session.last_updated,
    ],
  });

  // 2. slot 생성 — drafts의 unique (phase, paragraph_idx) 조합
  const slotKey = (p, i) => `${p}/${i}`;
  /** @type {Map<string, {phase:string, paragraph_idx:number}>} */
  const slotMap = new Map();
  for (const d of drafts) {
    slotMap.set(slotKey(d.phase, d.paragraph_idx), {
      phase: d.phase,
      paragraph_idx: d.paragraph_idx,
    });
  }

  /** @type {Map<string, number>} v2 phase/idx → v3 slot.id */
  const slotIds = new Map();
  for (const [key, { phase, paragraph_idx }] of slotMap) {
    const r = await db.execute({
      sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
            VALUES (?, ?, ?, ?, 'pending') RETURNING id`,
      args: [session.id, phase, paragraph_idx, ownerMemberId],
    });
    slotIds.set(key, Number(r.rows[0].id));
  }

  // 3. drafts 삽입 — v2 draft.id → v3 draft.id 매핑 보관
  /** @type {Map<number, number>} */
  const draftIdMap = new Map();
  const sortedDrafts = [...drafts].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  for (const d of sortedDrafts) {
    const slotId = slotIds.get(slotKey(d.phase, d.paragraph_idx));
    if (!slotId) continue;
    const r = await db.execute({
      sql: `INSERT INTO draft(slot_id, content, content_hash, source, preceding_turn_id, timestamp)
            VALUES (?, ?, ?, ?, NULL, ?) RETURNING id`,
      args: [slotId, d.content, d.content_hash, d.source, d.timestamp],
    });
    draftIdMap.set(d.id, Number(r.rows[0].id));
  }

  // 4. calibrations index: calibration.id → (signals/curriculum/weakest)
  /** @type {Map<number, {signals: string|null, curriculum: string|null, weakest: string|null}>} */
  const calIndex = new Map();
  for (const c of calibrations) {
    calIndex.set(c.id, {
      signals: c.signals_json ?? null,
      curriculum: c.curriculum_signals_json ?? null,
      weakest: c.weakest_violation_label ?? null,
    });
  }

  // 5. turns 삽입 — calibration이 있으면 컬럼으로 흡수
  const sortedTurns = [...turns].sort((a, b) => a.idx - b.idx);
  for (const t of sortedTurns) {
    const slotId = slotIds.get(slotKey(t.phase, t.paragraph_idx ?? 0));
    if (!slotId) continue;
    const cal = t.calibration_id != null ? calIndex.get(t.calibration_id) : null;
    const relatedDraftV3 =
      t.related_draft_id != null ? draftIdMap.get(t.related_draft_id) ?? null : null;
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by,
                             help_domain, related_draft_id, tone, domain,
                             signals_json, curriculum_signals_json, weakest_violation_label, timestamp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        slotId,
        t.idx,
        t.role,
        t.content,
        t.triggered_by ?? 'submit',
        t.help_domain ?? null,
        relatedDraftV3,
        t.tone ?? null,
        t.domain ?? null,
        cal?.signals ?? null,
        cal?.curriculum ?? null,
        cal?.weakest ?? null,
        t.timestamp,
      ],
    });
  }

  // 6. phase_commits → slot.committed_draft_id/committed_at + status='committed'
  for (const pc of phaseCommits) {
    const slotId = slotIds.get(slotKey(pc.phase, pc.paragraph_idx));
    const committedDraftV3 = draftIdMap.get(pc.committed_draft_id);
    if (!slotId || !committedDraftV3) continue;
    await db.execute({
      sql: `UPDATE slot SET status = 'committed', committed_draft_id = ?, committed_at = ? WHERE id = ?`,
      args: [committedDraftV3, pc.committed_at, slotId],
    });
  }

  // 7. closure → closures 배열 (v2는 단수 -> v3는 individual scope 1행)
  if (closureV2) {
    if (!ownerMemberId) {
      throw new Error('importV2Json: ownerMemberId is required when closure is present');
    }
    await db.execute({
      sql: `INSERT INTO closure(work_session_id, scope, member_id, closure_type,
                                persuasion_pct, agent_message, rationale_json, created_at)
            VALUES (?, 'individual', ?, ?, ?, ?, ?, ?)`,
      args: [
        session.id,
        ownerMemberId,
        closureV2.closure_type,
        closureV2.persuasion_pct ?? 0,
        closureV2.agent_message,
        typeof closureV2.rationale_json === 'string'
          ? closureV2.rationale_json
          : JSON.stringify(closureV2.rationale_json ?? closureV2.rationale ?? {}),
        closureV2.created_at,
      ],
    });
  }

  return { workSessionId: session.id, slotCount: slotIds.size };
}

// CLI 진입점: node --env-file=.env.local scripts/import-v2-json.mjs <path> <memberId>
if (import.meta.url === `file://${process.argv[1]}`) {
  const filePath = process.argv[2];
  const memberId = process.argv[3];
  if (!filePath || !memberId) {
    console.error('Usage: node scripts/import-v2-json.mjs <path-to-v2.json> <member_id>');
    process.exit(1);
  }
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url) {
    console.error('❌ TURSO_DATABASE_URL is not set.');
    process.exit(1);
  }
  const db = createClient({ url, authToken });
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const result = await importV2Json(db, raw, { ownerMemberId: memberId });
  console.log(
    `✅ Imported ${filePath} → work_session ${result.workSessionId} (${result.slotCount} slots)`
  );
}
