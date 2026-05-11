import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// GET /api/sessions/[id]/members?ids=20260001,20260002 — 회원 정보 일괄 조회
export async function GET(
  request: Request,
  { params: _params }: { params: Promise<{ id: string }> }
) {
  await _params;
  const url = new URL(request.url);
  const idsParam = url.searchParams.get('ids') ?? '';
  const ids = idsParam.split(',').map((s) => s.trim()).filter((s) => s.length > 0);
  if (ids.length === 0) return NextResponse.json({ members: [] });
  if (ids.length > 50) return NextResponse.json({ error: 'too many ids' }, { status: 400 });

  const placeholders = ids.map(() => '?').join(',');
  const r = await db.execute({
    sql: `SELECT member_id, real_name, nickname, grade FROM members WHERE member_id IN (${placeholders})`,
    args: ids,
  });
  const members = r.rows.map((row) => ({
    memberId: String(row.member_id),
    name: String(row.nickname ?? row.real_name),
    realName: String(row.real_name),
    grade: Number(row.grade),
  }));
  return NextResponse.json({ members });
}
