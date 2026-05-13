import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import type { V3MemberStatus } from '@/lib/types_v3';

interface PatchInput {
  realName?: string;
  nickname?: string | null;
  grade?: number;
  status?: V3MemberStatus;
  rankOptIn?: boolean;
}

// PATCH /api/admin/members/[memberId] — 회원 정보/상태 갱신
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ memberId: string }> }
) {
  const { memberId } = await params;
  let body: PatchInput;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const updates: string[] = [];
  const args: (string | number | null)[] = [];
  if (body.realName !== undefined) {
    updates.push('real_name = ?');
    args.push(body.realName.trim());
  }
  if (body.nickname !== undefined) {
    updates.push('nickname = ?');
    args.push(body.nickname?.trim() || null);
  }
  if (body.grade !== undefined) {
    if (body.grade < 4 || body.grade > 6) {
      return NextResponse.json({ error: 'grade 4–6' }, { status: 400 });
    }
    updates.push('grade = ?');
    args.push(body.grade);
  }
  if (body.status !== undefined) {
    if (!['active', 'pending', 'archived'].includes(body.status)) {
      return NextResponse.json({ error: 'invalid status' }, { status: 400 });
    }
    updates.push('status = ?');
    args.push(body.status);
  }
  if (body.rankOptIn !== undefined) {
    updates.push('rank_opt_in = ?');
    args.push(body.rankOptIn ? 1 : 0);
  }
  if (updates.length === 0) {
    return NextResponse.json({ error: 'no fields to update' }, { status: 400 });
  }
  args.push(memberId);
  await db.execute({
    sql: `UPDATE members SET ${updates.join(', ')} WHERE member_id = ?`,
    args,
  });
  const r = await db.execute({
    sql: 'SELECT * FROM members WHERE member_id = ?',
    args: [memberId],
  });
  return NextResponse.json({ member: r.rows[0] ?? null });
}
