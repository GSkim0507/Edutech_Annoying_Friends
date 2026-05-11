import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getWorkSession,
  listSlots,
  listClosures,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';

// GET /api/sessions/[id]/export — v3.0 JSON 형식으로 세션 전체 export
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const slots = await listSlots(id);
  const closures = await listClosures(id);

  // owner persona
  const ownerMemberId = await getSessionOwner(id);
  let ownerPersona: string | null = null;
  let ownerGrade: number | null = null;
  if (ownerMemberId) {
    const r = await db.execute({
      sql: 'SELECT nickname, real_name, grade FROM members WHERE member_id = ?',
      args: [ownerMemberId],
    });
    const m = r.rows[0] as unknown as
      | { nickname: string | null; real_name: string; grade: number }
      | undefined;
    if (m) {
      ownerPersona = m.nickname ?? m.real_name;
      ownerGrade = m.grade;
    }
  }

  // drafts + turns 슬롯별 일괄 조회
  const slotIds = slots.map((s) => s.id);
  const placeholders = slotIds.length ? slotIds.map(() => '?').join(',') : 'NULL';
  const draftsR = slotIds.length
    ? await db.execute({
        sql: `SELECT * FROM draft WHERE slot_id IN (${placeholders}) ORDER BY id`,
        args: slotIds,
      })
    : { rows: [] as Array<Record<string, unknown>> };
  const turnsR = slotIds.length
    ? await db.execute({
        sql: `SELECT * FROM turn WHERE slot_id IN (${placeholders}) ORDER BY idx_in_session`,
        args: slotIds,
      })
    : { rows: [] as Array<Record<string, unknown>> };

  // slot id → ref
  const slotRefById = new Map(
    slots.map((s) => [s.id, { phase: s.phase, paragraph_idx: s.paragraph_idx }])
  );

  // member_id → persona_name (slot owner / closure scope=team_per_member 가공용)
  // 모든 slot의 distinct owner 회원을 한 번에 조회
  const distinctOwnerIds = Array.from(
    new Set(slots.map((s) => s.owner_member_id).filter((v): v is string => !!v))
  );
  const memberPersonaCache = new Map<string, string>();
  if (distinctOwnerIds.length > 0) {
    const placeholders = distinctOwnerIds.map(() => '?').join(',');
    const r = await db.execute({
      sql: `SELECT member_id, real_name, nickname FROM members WHERE member_id IN (${placeholders})`,
      args: distinctOwnerIds,
    });
    for (const row of r.rows) {
      const id = String(row.member_id);
      const name = row.nickname ? String(row.nickname) : String(row.real_name);
      memberPersonaCache.set(id, name);
    }
  }
  // team_members: 실제 작성에 참여한 모든 학생 (slot owner들)
  const teamMembers = distinctOwnerIds
    .map((mid) => memberPersonaCache.get(mid))
    .filter((n): n is string => !!n);

  const payload = {
    schema_version: '3.0',
    exported_at: new Date().toISOString(),
    session: {
      id: session.id,
      mode: session.mode,
      focus_part: session.focus_part,
      team_kind: session.team_kind,
      team_members: teamMembers,
      topic: session.topic,
      title: session.title,
      grade: ownerGrade,
      started_at: session.started_at,
      last_updated: session.last_updated,
      status: session.status,
      current_phase: session.current_phase,
    },
    slots: slots.map((s) => ({
      phase: s.phase,
      paragraph_idx: s.paragraph_idx,
      owner_persona_name: s.owner_member_id
        ? memberPersonaCache.get(s.owner_member_id) ?? null
        : null,
      timer_started_at: s.timer_started_at,
      time_used_sec: s.time_used_sec,
      overrun_sec: s.overrun_sec,
      status: s.status,
      committed_at: s.committed_at,
    })),
    drafts: draftsR.rows.map((d) => ({
      id: d.id,
      slot_ref: slotRefById.get(Number(d.slot_id)),
      content: d.content,
      content_hash: d.content_hash,
      source: d.source,
      preceding_turn_id: d.preceding_turn_id,
      timestamp: d.timestamp,
    })),
    turns: turnsR.rows.map((t) => ({
      id: t.id,
      slot_ref: slotRefById.get(Number(t.slot_id)),
      idx_in_session: t.idx_in_session,
      role: t.role,
      content: t.content,
      triggered_by: t.triggered_by,
      help_domain: t.help_domain,
      related_draft_id: t.related_draft_id,
      tone: t.tone,
      domain: t.domain,
      signals_json: t.signals_json,
      curriculum_signals_json: t.curriculum_signals_json,
      weakest_violation_label: t.weakest_violation_label,
      timestamp: t.timestamp,
    })),
    closures: closures.map((c) => ({
      scope: c.scope,
      member_persona_name: c.member_id
        ? memberPersonaCache.get(c.member_id) ?? null
        : null,
      closure_type: c.closure_type,
      persuasion_pct: c.persuasion_pct,
      agent_message: c.agent_message,
      rationale: JSON.parse(c.rationale_json),
      created_at: c.created_at,
    })),
  };

  const asciiName = `session_${id}.json`;
  const utf8Name = `세션_${id}_${ownerPersona ?? ''}.json`;
  const encoded = encodeURIComponent(utf8Name);

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`,
    },
  });
}
