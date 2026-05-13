// 팀모드 슬롯 owner 가드 — write 액션(draft/turn 등) 전에 호출.
//
// 정책: 팀모드에서 owner_member_id가 null인 슬롯에는 쓰기 금지 (도전자 입장 필수).
// 솔로 모드는 자동 매칭으로 항상 owner 보장됨 → 가드 통과.

import type { NextResponse } from 'next/server';
import { findSlot } from './queries_v3';
import { conflict } from './api_response';
import type { SlotRow, V3SlotPhase, WorkSessionRow } from './types_v3';

interface GuardPass {
  ok: true;
  /** 팀모드면 owner 보장된 slot, solo면 null (lazy 생성 대상) */
  slot: SlotRow | null;
}
interface GuardFail {
  ok: false;
  response: NextResponse;
}

export async function assertTeamSlotOwned(
  session: Pick<WorkSessionRow, 'id' | 'team_kind'>,
  phase: V3SlotPhase,
  paragraphIdx: number
): Promise<GuardPass | GuardFail> {
  if (session.team_kind !== 'team') {
    return { ok: true, slot: null };
  }
  const slot = await findSlot(session.id, phase, paragraphIdx);
  if (!slot || !slot.owner_member_id) {
    return {
      ok: false,
      response: conflict('아직 도전자 입장 안 했어. 먼저 누가 쓸지 골라줘!'),
    };
  }
  return { ok: true, slot };
}
