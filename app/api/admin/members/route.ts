import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { createMember } from '@/lib/queries_v3';
import type { V3MemberStatus } from '@/lib/types_v3';

// GET /api/admin/members?status=active|pending|archived (없으면 모두)
export async function GET(request: Request) {
  const url = new URL(request.url);
  const status = url.searchParams.get('status');
  const baseSql = `SELECT
    m.member_id, m.real_name, m.nickname, m.grade, m.status, m.rank_opt_in, m.created_at,
    (SELECT COUNT(DISTINCT s.work_session_id) FROM slot s
     WHERE s.owner_member_id = m.member_id) AS session_count,
    (SELECT COUNT(*) FROM slot s
     WHERE s.owner_member_id = m.member_id) AS slot_count
    FROM members m`;
  const r = status
    ? await db.execute({
        sql: `${baseSql} WHERE m.status = ? ORDER BY m.member_id`,
        args: [status],
      })
    : await db.execute({ sql: `${baseSql} ORDER BY m.status DESC, m.member_id` });

  const members = r.rows.map((row) => ({
    member_id: String(row.member_id),
    real_name: String(row.real_name),
    nickname: row.nickname ? String(row.nickname) : null,
    grade: Number(row.grade),
    status: String(row.status),
    rank_opt_in: Number(row.rank_opt_in ?? 0),
    created_at: String(row.created_at),
    session_count: Number(row.session_count),
    slot_count: Number(row.slot_count),
  }));
  return NextResponse.json({ members });
}

// POST /api/admin/members — 새 회원 직접 등록 (status=active 기본)
export async function POST(request: Request) {
  let body: { realName: string; nickname?: string; grade: number; status?: V3MemberStatus };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  if (!body.realName?.trim() || !body.grade) {
    return NextResponse.json({ error: 'realName + grade 필수' }, { status: 400 });
  }
  if (body.grade < 4 || body.grade > 6) {
    return NextResponse.json({ error: 'grade 4–6' }, { status: 400 });
  }
  const member = await createMember(body.realName.trim(), body.grade, {
    nickname: body.nickname?.trim(),
    status: body.status ?? 'active',
  });
  return NextResponse.json({ member });
}
