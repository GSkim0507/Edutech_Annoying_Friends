// v2 JSON → v3 schema import logic.
// scripts/import-v2-json.mjs와 동일한 변환 — TS 라이브러리화하여 API route에서도 재사용.

import type { Client } from '@libsql/client';

interface V2Doc {
  schema_version?: string;
  session: {
    id: string;
    persona_name?: string;
    grade?: number;
    topic: string;
    title?: string | null;
    started_at: string;
    last_updated: string;
    status?: string;
    current_phase?: string | null;
  };
  drafts?: Array<{
    id: number;
    phase: string;
    paragraph_idx: number;
    content: string;
    content_hash: string;
    source: string;
    timestamp: string;
  }>;
  turns?: Array<{
    id: number;
    idx: number;
    phase: string;
    paragraph_idx: number | null;
    role: string;
    content: string;
    triggered_by?: string | null;
    help_domain?: string | null;
    related_draft_id?: number | null;
    calibration_id?: number | null;
    tone?: string | null;
    domain?: string | null;
    timestamp: string;
  }>;
  calibrations?: Array<{
    id: number;
    signals_json?: string | null;
    curriculum_signals_json?: string | null;
    weakest_violation_label?: string | null;
  }>;
  phase_commits?: Array<{
    phase: string;
    paragraph_idx: number;
    committed_draft_id: number;
    committed_at: string;
  }>;
  closure?: {
    closure_type: string;
    persuasion_pct?: number;
    agent_message: string;
    rationale_json?: string;
    rationale?: unknown;
    created_at: string;
  } | null;
}

export interface ImportV2Options {
  ownerMemberId: string;
}

export interface ImportV2Result {
  workSessionId: string;
  slotCount: number;
}

/**
 * v2 JSON export를 v3 schema로 import.
 * - mode='full', team_kind='solo' (v2엔 모드/팀 개념 없음)
 * - drafts/turns/calibrations/phase_commits → 슬롯 단위로 재구성
 * - calibrations의 signals_json 등은 동일 phase·paragraph_idx의 assistant turn에 흡수
 * - closure → closure (scope='individual', member_id=ownerMemberId)
 */
export async function importV2Json(
  db: Client,
  v2Doc: V2Doc,
  opts: ImportV2Options
): Promise<ImportV2Result> {
  const session = v2Doc.session;
  const drafts = v2Doc.drafts ?? [];
  const turns = v2Doc.turns ?? [];
  const calibrations = v2Doc.calibrations ?? [];
  const phaseCommits = v2Doc.phase_commits ?? [];
  const closureV2 = v2Doc.closure;
  const ownerMemberId = opts.ownerMemberId;
  if (!ownerMemberId) throw new Error('importV2Json: ownerMemberId required');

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

  // 2. slot 생성
  const slotKey = (p: string, i: number) => `${p}/${i}`;
  const slotMap = new Map<string, { phase: string; paragraph_idx: number }>();
  for (const d of drafts) {
    slotMap.set(slotKey(d.phase, d.paragraph_idx), {
      phase: d.phase,
      paragraph_idx: d.paragraph_idx,
    });
  }
  const slotIds = new Map<string, number>();
  for (const [key, { phase, paragraph_idx }] of slotMap) {
    const r = await db.execute({
      sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
            VALUES (?, ?, ?, ?, 'pending') RETURNING id`,
      args: [session.id, phase, paragraph_idx, ownerMemberId],
    });
    slotIds.set(key, Number(r.rows[0].id));
  }

  // 3. drafts
  const draftIdMap = new Map<number, number>();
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

  // 4. calibrations index
  const calIndex = new Map<number, { signals: string | null; curriculum: string | null; weakest: string | null }>();
  for (const c of calibrations) {
    calIndex.set(c.id, {
      signals: c.signals_json ?? null,
      curriculum: c.curriculum_signals_json ?? null,
      weakest: c.weakest_violation_label ?? null,
    });
  }

  // 5. turns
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

  // 6. phase_commits
  for (const pc of phaseCommits) {
    const slotId = slotIds.get(slotKey(pc.phase, pc.paragraph_idx));
    const committedDraftV3 = draftIdMap.get(pc.committed_draft_id);
    if (!slotId || !committedDraftV3) continue;
    await db.execute({
      sql: `UPDATE slot SET status = 'committed', committed_draft_id = ?, committed_at = ? WHERE id = ?`,
      args: [committedDraftV3, pc.committed_at, slotId],
    });
  }

  // 7. closure (v2 단수 → v3 individual scope 1행)
  if (closureV2) {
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
