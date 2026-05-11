import { NextResponse } from 'next/server';
import { db, now } from '@/lib/db';
import { getWorkSession, findSlot } from '@/lib/queries_v3';
import type { V3SlotPhase } from '@/lib/types_v3';

interface TimerInput {
  phase: V3SlotPhase;
  paragraphIdx: number;
  /** 'start' (default): timer 시작 또는 재개. 'pause': 일시정지하고 누적 elapsed 보존. */
  action?: 'start' | 'pause';
}

// POST /api/sessions/[id]/slot-timer — 슬롯 타이머 start/pause
//
// 슬롯 자동 생성하지 않음. 슬롯 없거나 owner 없으면 skipped로 응답.
// 일시정지 정책:
//   - start: timer_started_at=NOW (기존 누적은 time_used_sec에 보존)
//   - pause: 현재 elapsed를 time_used_sec에 누적, timer_started_at=NULL
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: TimerInput;
  try {
    body = (await request.json()) as TimerInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const phase = body.phase;
  const paragraphIdx = Number(body.paragraphIdx ?? 0);
  const action = body.action ?? 'start';
  if (!['intro', 'body', 'conclusion', 'title'].includes(phase)) {
    return NextResponse.json({ error: 'Invalid phase' }, { status: 400 });
  }
  if (phase === 'title') {
    return NextResponse.json({ skipped: true, reason: 'title has no timer' });
  }

  const slot = await findSlot(id, phase, paragraphIdx);
  if (!slot) {
    return NextResponse.json({
      skipped: true,
      reason: 'slot not yet created (도전자 입장 필요)',
    });
  }
  if (!slot.owner_member_id) {
    return NextResponse.json({
      skipped: true,
      reason: 'no owner (도전자 입장 대기)',
      slotId: slot.id,
    });
  }
  // committed/submitted 슬롯은 타이머 멈춤
  if (slot.status === 'committed' || slot.status === 'submitted') {
    return NextResponse.json({
      slotId: slot.id,
      timerStartedAt: null,
      timeUsedSec: slot.time_used_sec ?? 0,
      paused: true,
      status: slot.status,
    });
  }

  if (action === 'pause') {
    if (!slot.timer_started_at) {
      // 이미 일시정지 상태
      return NextResponse.json({
        slotId: slot.id,
        timerStartedAt: null,
        timeUsedSec: slot.time_used_sec ?? 0,
        alreadyPaused: true,
      });
    }
    const startedMs = new Date(slot.timer_started_at).getTime();
    const elapsedDelta = Math.max(0, Math.floor((Date.now() - startedMs) / 1000));
    const newTimeUsed = (slot.time_used_sec ?? 0) + elapsedDelta;
    await db.execute({
      sql: `UPDATE slot SET timer_started_at = NULL, time_used_sec = ? WHERE id = ?`,
      args: [newTimeUsed, slot.id],
    });
    return NextResponse.json({
      slotId: slot.id,
      timerStartedAt: null,
      timeUsedSec: newTimeUsed,
      paused: true,
    });
  }

  // action='start' — 이미 진행 중이면 그대로, 아니면 시작
  if (slot.timer_started_at) {
    return NextResponse.json({
      slotId: slot.id,
      timerStartedAt: slot.timer_started_at,
      timeUsedSec: slot.time_used_sec ?? 0,
      reused: true,
    });
  }
  await db.execute({
    sql: `UPDATE slot SET status = 'active', timer_started_at = ? WHERE id = ?`,
    args: [now(), slot.id],
  });
  const updated = await findSlot(id, phase, paragraphIdx);
  return NextResponse.json({
    slotId: slot.id,
    timerStartedAt: updated?.timer_started_at ?? null,
    timeUsedSec: updated?.time_used_sec ?? 0,
    reused: false,
  });
}

// GET /api/sessions/[id]/slot-timer?phase=intro&paragraph_idx=0 — 상태 조회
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
  if (!slot) return NextResponse.json({ skipped: true });
  return NextResponse.json({
    slotId: slot.id,
    timerStartedAt: slot.timer_started_at,
    timeUsedSec: slot.time_used_sec ?? 0,
    overrunSec: slot.overrun_sec ?? 0,
    status: slot.status,
    timeBudgetSec: phase === 'title' ? null : 420,
  });
}
