import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// GET /api/admin/members/[memberId]/sessions
// 그 회원이 owner인 모든 work_session 목록 + 본인에게 해당하는 closure만 포함.
// - solo session: closure scope='individual'
// - team session: closure scope='team_per_member' AND member_id = 본인
//   (다른 팀원의 closure는 노출하지 않음 — 본인 학업 이력 관점)
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ memberId: string }> }
) {
  const { memberId } = await params;

  const r = await db.execute({
    sql: `
      SELECT
        ws.id,
        ws.mode,
        ws.focus_part,
        ws.team_kind,
        ws.topic,
        ws.title,
        ws.status,
        ws.current_phase,
        ws.started_at,
        ws.last_updated,
        (SELECT COUNT(*) FROM slot s2
         WHERE s2.work_session_id = ws.id AND s2.owner_member_id = ?) AS owned_slot_count,
        (SELECT COUNT(*) FROM slot s2
         WHERE s2.work_session_id = ws.id) AS total_slot_count,
        (SELECT closure_type FROM closure c
         WHERE c.work_session_id = ws.id
           AND (
             (ws.team_kind = 'solo' AND c.scope = 'individual' AND c.member_id = ?)
             OR (ws.team_kind = 'team' AND c.scope = 'team_per_member' AND c.member_id = ?)
           )
         LIMIT 1) AS my_closure_type,
        (SELECT persuasion_pct FROM closure c
         WHERE c.work_session_id = ws.id
           AND (
             (ws.team_kind = 'solo' AND c.scope = 'individual' AND c.member_id = ?)
             OR (ws.team_kind = 'team' AND c.scope = 'team_per_member' AND c.member_id = ?)
           )
         LIMIT 1) AS my_persuasion_pct,
        (SELECT agent_message FROM closure c
         WHERE c.work_session_id = ws.id
           AND (
             (ws.team_kind = 'solo' AND c.scope = 'individual' AND c.member_id = ?)
             OR (ws.team_kind = 'team' AND c.scope = 'team_per_member' AND c.member_id = ?)
           )
         LIMIT 1) AS my_agent_message,
        (SELECT persuasion_pct FROM closure c
         WHERE c.work_session_id = ws.id AND c.scope = 'team_aggregate'
         LIMIT 1) AS team_aggregate_pct
      FROM work_session ws
      WHERE EXISTS (
        SELECT 1 FROM slot s
        WHERE s.work_session_id = ws.id AND s.owner_member_id = ?
      )
      ORDER BY ws.started_at DESC
    `,
    args: [memberId, memberId, memberId, memberId, memberId, memberId, memberId, memberId],
  });

  const sessions = r.rows.map((row) => ({
    id: String(row.id),
    mode: String(row.mode),
    focus_part: row.focus_part ? String(row.focus_part) : null,
    team_kind: String(row.team_kind),
    topic: String(row.topic),
    title: row.title ? String(row.title) : null,
    status: String(row.status),
    current_phase: row.current_phase ? String(row.current_phase) : null,
    started_at: String(row.started_at),
    last_updated: String(row.last_updated),
    owned_slot_count: Number(row.owned_slot_count),
    total_slot_count: Number(row.total_slot_count),
    my_closure_type: row.my_closure_type ? String(row.my_closure_type) : null,
    my_persuasion_pct:
      row.my_persuasion_pct !== null && row.my_persuasion_pct !== undefined
        ? Number(row.my_persuasion_pct)
        : null,
    my_agent_message: row.my_agent_message ? String(row.my_agent_message) : null,
    team_aggregate_pct:
      row.team_aggregate_pct !== null && row.team_aggregate_pct !== undefined
        ? Number(row.team_aggregate_pct)
        : null,
  }));

  return NextResponse.json({ memberId, sessions });
}
