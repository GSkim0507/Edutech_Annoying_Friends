import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getWorkSession, listSlots, listClosures } from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';

// GET /api/sessions/[id] — 세션 전체 상태 조회 (v3 source, v2-shaped response)
//
// 프론트엔드(app/write/[sessionId])는 v2 shape를 기대하므로,
// v3 데이터를 (session/drafts/turns/calibrations/phase_commits/closure)로 가공해 반환한다.
// Plan C에서 프론트엔드를 v3-native shape로 마이그레이션 시 단순화 가능.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const ws = await getWorkSession(id);
  if (!ws) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const slots = await listSlots(id);
  const ownerMemberId = await getSessionOwner(id);

  // owner 정보 (persona_name 가공용)
  type OwnerRow = { real_name: string; nickname: string | null; grade: number };
  let ownerRow: OwnerRow | null = null;
  if (ownerMemberId) {
    const r = await db.execute({
      sql: 'SELECT real_name, nickname, grade FROM members WHERE member_id = ?',
      args: [ownerMemberId],
    });
    ownerRow = (r.rows[0] as unknown as OwnerRow) ?? null;
  }
  const personaName = ownerRow?.nickname ?? ownerRow?.real_name ?? '';

  // slot.id → {phase, paragraph_idx} map (v2 shape 가공용)
  const slotMeta = new Map<number, { phase: string; paragraph_idx: number }>();
  for (const s of slots) {
    slotMeta.set(s.id, { phase: s.phase, paragraph_idx: s.paragraph_idx });
  }

  // drafts: v3 draft 행 + slot join (v2 shape: session_id/phase/paragraph_idx 추가)
  const slotIds = slots.map((s) => s.id);
  const placeholders = slotIds.length ? slotIds.map(() => '?').join(',') : 'NULL';
  const draftsR = slotIds.length
    ? await db.execute({
        sql: `SELECT * FROM draft WHERE slot_id IN (${placeholders}) ORDER BY id`,
        args: slotIds,
      })
    : { rows: [] as Array<Record<string, unknown>> };
  const drafts = draftsR.rows.map((d) => {
    const meta = slotMeta.get(Number(d.slot_id)) ?? { phase: '', paragraph_idx: 0 };
    return {
      id: d.id,
      session_id: id,
      phase: meta.phase,
      paragraph_idx: meta.paragraph_idx,
      content: d.content,
      content_hash: d.content_hash,
      source: d.source,
      preceding_turn_id: d.preceding_turn_id,
      timestamp: d.timestamp,
    };
  });

  // turns: v3 turn + slot join (v2 shape: idx, calibration_id 필드 가공)
  const turnsR = slotIds.length
    ? await db.execute({
        sql: `SELECT * FROM turn WHERE slot_id IN (${placeholders}) ORDER BY idx_in_session`,
        args: slotIds,
      })
    : { rows: [] as Array<Record<string, unknown>> };
  const turns = turnsR.rows.map((t) => {
    const meta = slotMeta.get(Number(t.slot_id)) ?? { phase: '', paragraph_idx: 0 };
    return {
      id: t.id,
      session_id: id,
      idx: t.idx_in_session,
      phase: meta.phase,
      paragraph_idx: meta.paragraph_idx,
      role: t.role,
      content: t.content,
      triggered_by: t.triggered_by,
      help_domain: t.help_domain,
      related_draft_id: t.related_draft_id,
      // v3에서 calibration_id는 turn 자체에 흡수됨 → 같은 turn.id를 reference로 노출
      calibration_id: t.role === 'assistant' && t.signals_json ? t.id : null,
      tone: t.tone,
      domain: t.domain,
      timestamp: t.timestamp,
    };
  });

  // calibrations: assistant turn 중 signals_json이 있는 행에서 합성
  const calibrations = turnsR.rows
    .filter((t) => t.role === 'assistant' && t.signals_json)
    .map((t) => {
      const meta = slotMeta.get(Number(t.slot_id)) ?? { phase: '', paragraph_idx: 0 };
      return {
        id: t.id, // turn.id를 calibration.id로 재사용
        session_id: id,
        phase: meta.phase,
        paragraph_idx: meta.paragraph_idx,
        trigger: t.triggered_by,
        draft_id: t.related_draft_id,
        signals_json: t.signals_json,
        curriculum_signals_json: t.curriculum_signals_json,
        next_tone: t.tone,
        next_domain: t.domain,
        weakest_violation_label: t.weakest_violation_label,
        timestamp: t.timestamp,
      };
    });

  // phase_commits: status='committed'인 slot에서 합성
  const phase_commits = slots
    .filter((s) => s.status === 'committed' && s.committed_draft_id != null)
    .map((s) => ({
      session_id: id,
      phase: s.phase,
      paragraph_idx: s.paragraph_idx,
      committed_draft_id: s.committed_draft_id,
      committed_at: s.committed_at,
    }));

  // closure (v2 shape): scope='individual' 또는 'team_aggregate' 둘 중 있는 것
  const closures = await listClosures(id);
  const primaryClosure =
    closures.find((c) => c.scope === 'individual') ??
    closures.find((c) => c.scope === 'team_aggregate') ??
    null;
  const closure = primaryClosure
    ? {
        session_id: id,
        closure_type: primaryClosure.closure_type,
        persuasion_pct: primaryClosure.persuasion_pct,
        agent_message: primaryClosure.agent_message,
        rationale_json: primaryClosure.rationale_json,
        created_at: primaryClosure.created_at,
      }
    : null;

  // 팀모드 per_member closures를 별도로도 노출 (frontend 분기용)
  const perMemberClosuresRaw = closures.filter((c) => c.scope === 'team_per_member');
  // member 이름 매핑 (퍼포먼스: 한 번에)
  const perMemberIds = perMemberClosuresRaw
    .map((c) => c.member_id)
    .filter((v): v is string => !!v);
  const memberNameMap: Record<string, string> = {};
  if (perMemberIds.length > 0) {
    const placeholders = perMemberIds.map(() => '?').join(',');
    const r = await db.execute({
      sql: `SELECT member_id, real_name, nickname FROM members WHERE member_id IN (${placeholders})`,
      args: perMemberIds,
    });
    for (const row of r.rows) {
      memberNameMap[String(row.member_id)] = row.nickname
        ? String(row.nickname)
        : String(row.real_name);
    }
  }
  const perMemberClosures = perMemberClosuresRaw.map((c) => ({
    member_id: c.member_id,
    member_name: c.member_id ? memberNameMap[c.member_id] ?? c.member_id : null,
    closure_type: c.closure_type,
    persuasion_pct: c.persuasion_pct,
    agent_message: c.agent_message,
    rationale: JSON.parse(c.rationale_json),
  }));

  // session (v2 shape + v3 모드 필드)
  const session = {
    id: ws.id,
    persona_name: personaName,
    grade: ownerRow?.grade ?? 0,
    topic: ws.topic,
    title: ws.title,
    started_at: ws.started_at,
    last_updated: ws.last_updated,
    // v3 추가 필드
    mode: ws.mode,
    focus_part: ws.focus_part,
    team_kind: ws.team_kind,
    owner_member_id: ownerMemberId,
    status: ws.status === 'in_progress' ? 'active' : ws.status, // v2 enum
    current_phase: ws.current_phase ?? 'intro',
  };

  // v3 slots — 팀모드에서 문단별 owner 표시용
  const slotsForFrontend = slots.map((s) => ({
    id: s.id,
    phase: s.phase,
    paragraph_idx: s.paragraph_idx,
    owner_member_id: s.owner_member_id,
    status: s.status,
  }));

  return NextResponse.json({
    session,
    drafts,
    turns,
    calibrations,
    closure,
    phase_commits,
    slots: slotsForFrontend,
    per_member_closures: perMemberClosures,
  });
}
