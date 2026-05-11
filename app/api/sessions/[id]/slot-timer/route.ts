import { NextResponse } from 'next/server';
import {
  getWorkSession,
  findOrCreateSlot,
  findSlot,
  startSlotTimer,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import { db } from '@/lib/db';
import type { V3SlotPhase } from '@/lib/types_v3';

interface StartTimerInput {
  phase: V3SlotPhase;
  paragraphIdx: number;
}

// POST /api/sessions/[id]/slot-timer — 슬롯 진입 시 timer_started_at 기록
// 동일 슬롯에 이미 timer_started_at이 있으면 그대로 반환 (idempotent — 새로고침 복원 지원)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: StartTimerInput;
  try {
    body = (await request.json()) as StartTimerInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const phase = body.phase;
  const paragraphIdx = Number(body.paragraphIdx ?? 0);
  if (!['intro', 'body', 'conclusion', 'title'].includes(phase)) {
    return NextResponse.json({ error: 'Invalid phase' }, { status: 400 });
  }

  // title 슬롯은 타이머 미적용 (spec)
  if (phase === 'title') {
    return NextResponse.json({ skipped: true, reason: 'title has no timer' });
  }

  const owner = await getSessionOwner(id);
  const slot = await findOrCreateSlot(id, phase, paragraphIdx, owner);

  // 이미 timer_started_at이 설정되어 있으면 그대로 (복원)
  if (slot.timer_started_at) {
    return NextResponse.json({
      slotId: slot.id,
      timerStartedAt: slot.timer_started_at,
      reused: true,
    });
  }

  // committed/submitted 슬롯은 타이머 시작 안 함 (재진입 시)
  if (slot.status === 'committed' || slot.status === 'submitted') {
    return NextResponse.json({
      slotId: slot.id,
      timerStartedAt: null,
      reused: false,
      status: slot.status,
    });
  }

  await startSlotTimer(slot.id);
  const updated = await findSlot(id, phase, paragraphIdx);
  return NextResponse.json({
    slotId: slot.id,
    timerStartedAt: updated?.timer_started_at ?? null,
    reused: false,
  });
}

// GET /api/sessions/[id]/slot-timer?phase=intro&paragraph_idx=0 — 슬롯 타이머 상태 조회
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  const url = new URL(request.url);
  const phase = url.searchParams.get('phase') as V3SlotPhase | null;
  const paragraphIdx = Number(url.searchParams.get('paragraph_idx') ?? 0);
  if (!phase || !['intro', 'body', 'conclusion', 'title'].includes(phase)) {
    return NextResponse.json({ error: 'Invalid phase' }, { status: 400 });
  }

  const slot = await findSlot(id, phase, paragraphIdx);
  if (!slot) {
    return NextResponse.json({ timerStartedAt: null, status: 'not_found' });
  }
  return NextResponse.json({
    slotId: slot.id,
    timerStartedAt: slot.timer_started_at,
    timeUsedSec: slot.time_used_sec,
    overrunSec: slot.overrun_sec,
    status: slot.status,
    timeBudgetSec: phase === 'title' ? null : 420,
  });
}
