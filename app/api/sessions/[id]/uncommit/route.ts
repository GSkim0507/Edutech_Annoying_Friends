import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { db, now } from '@/lib/db';
import {
  getWorkSession,
  findSlot,
  getCommittedDraftAtCoord,
  insertDraft,
  uncommitSlot,
  touchWorkSession,
} from '@/lib/queries_v3';
import type { V3SlotPhase } from '@/lib/types_v3';

const PHASE_ORDER: V3SlotPhase[] = ['intro', 'body', 'conclusion', 'title'];

interface UncommitRequestInput {
  phase: V3SlotPhase;
  paragraphIdx?: number | null;
}

function hashContent(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// POST /api/sessions/[id]/uncommit — v3
// 학생이 commit 해제 → slot.status='pending', draft에 'regress_uncommit' 행 추가
// (이 슬롯의 다른 drafts/turns/calibrations는 보존 — owner 변경 금지 정책 C5는
//  slot.status='committed'였을 때만 발효되므로 uncommit 후엔 owner 교체 가능)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: UncommitRequestInput;
  try {
    body = (await request.json()) as UncommitRequestInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!PHASE_ORDER.includes(body.phase)) {
    return NextResponse.json({ error: 'Invalid phase' }, { status: 400 });
  }
  const paragraphIdx = Number(body.paragraphIdx ?? 0);
  if (!Number.isInteger(paragraphIdx) || paragraphIdx < 0 || paragraphIdx > 99) {
    return NextResponse.json({ error: 'Invalid paragraphIdx (0~99)' }, { status: 400 });
  }

  const slot = await findSlot(id, body.phase, paragraphIdx);
  if (!slot) {
    return NextResponse.json({ error: '아직 확정되지 않은 부분입니다.' }, { status: 409 });
  }
  const existing = await getCommittedDraftAtCoord(id, body.phase, paragraphIdx);
  if (!existing) {
    return NextResponse.json({ error: '아직 확정되지 않은 부분입니다.' }, { status: 409 });
  }

  // regress_uncommit 감사 draft 1행 추가
  await insertDraft(
    slot.id,
    existing.content,
    hashContent(existing.content),
    'regress_uncommit',
    null
  );

  // slot 회귀
  await uncommitSlot(slot.id);

  // current_phase = 회귀 위치
  await db.execute({
    sql: 'UPDATE work_session SET current_phase = ?, last_updated = ? WHERE id = ?',
    args: [body.phase, now(), id],
  });
  await touchWorkSession(id);

  return NextResponse.json({
    ok: true,
    currentPhase: body.phase,
    currentParagraphIdx: paragraphIdx,
  });
}
