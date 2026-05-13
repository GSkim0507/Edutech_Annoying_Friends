// Plan B 전용 helper: 라우트가 v2 contract(personaName, sessionId, phase, paragraphIdx)로
// 받은 입력을 v3 slot/member 좌표로 변환한다.
// spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md

import { db } from './db';
import { createMember, createSlot } from './queries_v3';
import type { V3Mode, V3FocusPart, V3TeamKind } from './types_v3';

/** 명단 외 이름으로 학생이 진입했을 때 사용하는 도메인 에러. */
export class UnknownMemberError extends Error {
  constructor(public personaName: string) {
    super(`Unknown member: ${personaName}`);
    this.name = 'UnknownMemberError';
  }
}

/**
 * personaName 입력으로 active 회원만 찾는다 (R2 정책 — 자동 임시회원 생성 제거).
 *  1) members.nickname 정확 매칭
 *  2) members.real_name 정확 매칭
 *  3) 없으면 UnknownMemberError throw — 관리자 사전 등록 강제
 *
 * 회원은 관리자 페이지 (/admin/members)에서 사전 등록되어야 한다.
 */
export async function resolveMemberByPersona(personaName: string): Promise<string> {
  const name = personaName.trim();
  if (!name) throw new Error('resolveMemberByPersona: personaName required');

  // 1) nickname 매칭 (active만)
  let r = await db.execute({
    sql: `SELECT member_id FROM members WHERE status = 'active' AND nickname = ? LIMIT 1`,
    args: [name],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);

  // 2) real_name 매칭 (active만)
  r = await db.execute({
    sql: `SELECT member_id FROM members WHERE status = 'active' AND real_name = ? LIMIT 1`,
    args: [name],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);

  // 3) 자동 생성 X — 관리자 사전 등록 강제
  throw new UnknownMemberError(name);
}

// `createMember` import 시 사용하지 않음을 명시 (회원 생성은 관리자 라우트 경유)
void createMember;

/**
 * work_session의 owner_member_id를 도출한다.
 * solo 세션 가정 — slot 중 owner_member_id가 NULL이 아닌 첫 행 사용.
 * team 세션이면 owner가 여럿이므로 첫 owner 반환 (Plan D에서 슬롯별 owner 처리).
 */
export async function getSessionOwner(workSessionId: string): Promise<string | null> {
  const r = await db.execute({
    sql: `SELECT owner_member_id FROM slot
          WHERE work_session_id = ? AND owner_member_id IS NOT NULL
          ORDER BY id LIMIT 1`,
    args: [workSessionId],
  });
  return r.rows.length > 0 ? String(r.rows[0].owner_member_id) : null;
}

/**
 * 새 세션에 슬롯 scaffolding을 만든다.
 *
 * Solo 모드:
 *   - full: intro/0만 pending(owner=학생), 나머지 lazy
 *   - focused: focus_part 슬롯만 pending(owner=학생), 비-focus phase = skipped
 *
 * Team 모드:
 *   - 모든 슬롯은 '도전자 입장' 흐름에서만 생성됨 (POST slot-owner)
 *   - 단, focused에서 비-focus phase는 미리 skipped로 막아둠
 *   - 팀에는 '팀장' 개념 없음 — 어떤 슬롯도 owner를 미리 할당받지 않음
 */
export async function scaffoldSlotsForSession(
  workSessionId: string,
  mode: V3Mode,
  focusPart: V3FocusPart | null,
  ownerMemberId: string,
  teamKind: V3TeamKind = 'solo'
): Promise<void> {
  if (teamKind === 'team') {
    // 팀모드 — focused면 비-focus phase는 skipped, focus_part 슬롯은 도전자 입장 시 생성
    if (mode === 'focused' && focusPart) {
      const allPhases: V3FocusPart[] = ['intro', 'body', 'conclusion'];
      for (const p of allPhases) {
        if (p === focusPart) continue;
        await createSlot(workSessionId, p, 0, null);
      }
      await createSlot(workSessionId, 'title', 0, null);
    }
    // full + team: 아무 슬롯도 미리 만들지 않음 (모두 도전자 입장 대기)
    return;
  }

  // ─── solo 모드 ───
  if (mode === 'full') {
    await createSlot(workSessionId, 'intro', 0, ownerMemberId);
    return;
  }

  if (!focusPart) {
    throw new Error('scaffoldSlotsForSession: focused mode requires focusPart');
  }
  const allPhases: V3FocusPart[] = ['intro', 'body', 'conclusion'];
  for (const p of allPhases) {
    if (p === focusPart) continue;
    await createSlot(workSessionId, p, 0, null);
  }
  await createSlot(workSessionId, 'title', 0, null);
  await createSlot(workSessionId, focusPart, 0, ownerMemberId);
}
