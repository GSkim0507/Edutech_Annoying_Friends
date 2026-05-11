import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

interface DangerInput {
  action: 'delete_session' | 'delete_all_sessions';
  password: string;
  sessionId?: string;
}

const DANGER_PASSWORD = process.env.ADMIN_DANGER_PASSWORD ?? 'kks0507';

// POST /api/admin/danger — Danger Zone 작업 실행
// - delete_session: 특정 work_session + 하위 모두 CASCADE DELETE
// - delete_all_sessions: 모든 work_session 삭제 (members는 보존)
// 2차 비밀번호 검증 필수
export async function POST(request: Request) {
  let body: DangerInput;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!body.password || body.password !== DANGER_PASSWORD) {
    return NextResponse.json({ error: '비밀번호가 틀렸습니다.' }, { status: 401 });
  }

  if (body.action === 'delete_session') {
    if (!body.sessionId) {
      return NextResponse.json({ error: 'sessionId 필수' }, { status: 400 });
    }
    const existing = await db.execute({
      sql: 'SELECT id FROM work_session WHERE id = ?',
      args: [body.sessionId],
    });
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: '세션을 찾을 수 없습니다.' }, { status: 404 });
    }
    // CASCADE — slot, draft, turn, closure 모두 자동 삭제
    await db.execute({
      sql: 'DELETE FROM work_session WHERE id = ?',
      args: [body.sessionId],
    });
    return NextResponse.json({ deleted: body.sessionId });
  }

  if (body.action === 'delete_all_sessions') {
    // 카운트 먼저 (로그용)
    const counts = {
      work_session: 0,
      slot: 0,
      draft: 0,
      turn: 0,
      closure: 0,
    };
    for (const t of Object.keys(counts) as (keyof typeof counts)[]) {
      const r = await db.execute(`SELECT COUNT(*) AS c FROM ${t}`);
      counts[t] = Number(r.rows[0].c);
    }
    // work_session DELETE → FK CASCADE로 모두 삭제
    await db.execute('DELETE FROM work_session');
    return NextResponse.json({
      deleted: 'all_sessions',
      counts,
      message: `세션 ${counts.work_session}개 + 슬롯 ${counts.slot}개 + draft ${counts.draft}개 + turn ${counts.turn}개 + closure ${counts.closure}개 삭제 완료. members는 보존됨.`,
    });
  }

  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
