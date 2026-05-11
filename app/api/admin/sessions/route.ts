import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// GET /api/admin/sessions — 전체 work_session 목록 (관리자용, v3)
// frontend(app/admin/page.tsx)가 v2 shape를 기대 → v2-shaped 응답 가공
export async function GET() {
  const result = await db.execute(`
    SELECT
      ws.id,
      ws.topic,
      ws.title,
      ws.status AS ws_status,
      ws.current_phase,
      ws.started_at,
      ws.last_updated,
      m.real_name AS owner_real_name,
      m.nickname AS owner_nickname,
      m.grade AS owner_grade,
      (SELECT COUNT(*) FROM turn t JOIN slot s2 ON s2.id = t.slot_id
       WHERE s2.work_session_id = ws.id) AS turn_count,
      (SELECT COUNT(*) FROM draft d JOIN slot s2 ON s2.id = d.slot_id
       WHERE s2.work_session_id = ws.id) AS draft_count,
      (SELECT closure_type FROM closure c
       WHERE c.work_session_id = ws.id AND c.scope = 'individual' LIMIT 1) AS closure_type,
      (SELECT persuasion_pct FROM closure c
       WHERE c.work_session_id = ws.id AND c.scope = 'individual' LIMIT 1) AS persuasion_pct
    FROM work_session ws
    LEFT JOIN slot s ON s.work_session_id = ws.id AND s.owner_member_id IS NOT NULL
    LEFT JOIN members m ON m.member_id = s.owner_member_id
    GROUP BY ws.id
    ORDER BY ws.last_updated DESC
  `);

  // v2 shape으로 가공: sessions[*].persona_name, .grade, .status (active|completed)
  const sessions = result.rows.map((row) => ({
    id: row.id,
    persona_name: row.owner_nickname ?? row.owner_real_name ?? '(미매핑)',
    grade: row.owner_grade ?? 0,
    topic: row.topic,
    title: row.title,
    started_at: row.started_at,
    last_updated: row.last_updated,
    status: row.ws_status === 'in_progress' ? 'active' : row.ws_status,
    current_phase: row.current_phase,
    turn_count: Number(row.turn_count),
    draft_count: Number(row.draft_count),
    closure_type: row.closure_type,
    persuasion_pct: row.persuasion_pct,
  }));

  return NextResponse.json({ sessions });
}
