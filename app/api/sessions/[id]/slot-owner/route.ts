import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getWorkSession,
  findOrCreateSlot,
  findSlot,
  getMember,
} from '@/lib/queries_v3';
import type { V3SlotPhase } from '@/lib/types_v3';

interface SetOwnerInput {
  phase: V3SlotPhase;
  paragraphIdx: number;
  memberId: string;
}

// POST /api/sessions/[id]/slot-owner — 슬롯 작성자 설정 (팀모드용)
// C5: slot.status='committed' 후엔 owner 변경 거부 (DB trigger가 막음)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: SetOwnerInput;
  try {
    body = (await request.json()) as SetOwnerInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!['intro', 'body', 'conclusion', 'title'].includes(body.phase)) {
    return NextResponse.json({ error: 'Invalid phase' }, { status: 400 });
  }
  const paragraphIdx = Number(body.paragraphIdx ?? 0);
  if (!Number.isInteger(paragraphIdx) || paragraphIdx < 0) {
    return NextResponse.json({ error: 'Invalid paragraphIdx' }, { status: 400 });
  }

  // 회원 존재 확인
  const member = await getMember(body.memberId);
  if (!member) {
    return NextResponse.json({ error: 'Member not found' }, { status: 404 });
  }

  // 슬롯 lazy create (with new owner) 또는 기존 슬롯 owner 갱신
  const existing = await findSlot(id, body.phase, paragraphIdx);
  if (!existing) {
    const created = await findOrCreateSlot(id, body.phase, paragraphIdx, body.memberId);
    return NextResponse.json({ slotId: created.id, ownerMemberId: body.memberId, created: true });
  }

  // C5: committed 슬롯은 owner 변경 거부 (DB trigger도 막지만 명시적 에러)
  if (existing.status === 'committed') {
    return NextResponse.json(
      { error: '이 슬롯은 이미 확정되어서 작성자를 바꿀 수 없어. 다시 쓰기로 가야 해.' },
      { status: 409 }
    );
  }

  try {
    await db.execute({
      sql: `UPDATE slot SET owner_member_id = ? WHERE id = ?`,
      args: [body.memberId, existing.id],
    });
  } catch (e) {
    return NextResponse.json(
      { error: 'owner 변경 실패: ' + (e instanceof Error ? e.message : String(e)) },
      { status: 500 }
    );
  }
  return NextResponse.json({ slotId: existing.id, ownerMemberId: body.memberId, created: false });
}
