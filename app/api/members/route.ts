import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// GET /api/members — 학생 앱이 active 회원 목록을 가져오기 위한 public 엔드포인트
// (관리자 인증 없음. 학년 필터 가능)
export async function GET(request: Request) {
  const url = new URL(request.url);
  const grade = url.searchParams.get('grade');

  const sql = grade
    ? `SELECT member_id, real_name, nickname, grade FROM members
       WHERE status = 'active' AND grade = ?
       ORDER BY grade, real_name`
    : `SELECT member_id, real_name, nickname, grade FROM members
       WHERE status = 'active'
       ORDER BY grade, real_name`;

  const args = grade ? [Number(grade)] : [];
  const r = await db.execute({ sql, args });
  const members = r.rows.map((row) => ({
    memberId: String(row.member_id),
    realName: String(row.real_name),
    nickname: row.nickname ? String(row.nickname) : null,
    grade: Number(row.grade),
    // 표시용 이름 (nickname 우선)
    displayName: row.nickname ? String(row.nickname) : String(row.real_name),
  }));
  return NextResponse.json({ members });
}
