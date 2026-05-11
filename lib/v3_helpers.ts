// Plan B 전용 helper: 라우트가 v2 contract(personaName, sessionId, phase, paragraphIdx)로
// 받은 입력을 v3 slot/member 좌표로 변환한다.
// spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md

import { db } from './db';
import { createMember } from './queries_v3';

/**
 * personaName 입력으로 active(또는 pending) 회원을 찾는다.
 *  1) members.nickname 정확 매칭
 *  2) members.real_name 정확 매칭
 *  3) 없으면 status='pending'으로 새 회원 자동 생성
 * 반환: 매칭/생성된 member_id
 */
export async function resolveMemberByPersona(
  personaName: string,
  grade: number
): Promise<string> {
  const name = personaName.trim();
  if (!name) throw new Error('resolveMemberByPersona: personaName required');

  // 1) nickname 매칭
  let r = await db.execute({
    sql: `SELECT member_id FROM members WHERE status IN ('active', 'pending') AND nickname = ? LIMIT 1`,
    args: [name],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);

  // 2) real_name 매칭
  r = await db.execute({
    sql: `SELECT member_id FROM members WHERE status IN ('active', 'pending') AND real_name = ? LIMIT 1`,
    args: [name],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);

  // 3) 자동 생성 (pending)
  const created = await createMember(name, grade, {
    nickname: name,
    status: 'pending',
  });
  return created.member_id;
}

/**
 * work_session의 owner_member_id를 도출한다.
 * solo 세션 가정 — slot 중 owner_member_id가 NULL이 아닌 첫 행 사용.
 * team 세션이면 owner가 여럿이므로 첫 owner 반환 (Plan C에서 더 정교한 처리).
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
