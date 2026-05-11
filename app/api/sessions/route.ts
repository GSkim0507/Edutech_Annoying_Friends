import { NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { resolveMemberByPersona } from '@/lib/v3_helpers';

interface CreateSessionInput {
  personaName: string;
  grade: number;
  topic: string;
  // Plan C에서 추가될 필드: mode, focusPart, teamKind, teamMembers
  // 현재는 기본값(full/solo) 적용
}

// POST /api/sessions — 새 세션 생성 (v3)
export async function POST(request: Request) {
  let body: CreateSessionInput;
  try {
    body = (await request.json()) as CreateSessionInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { personaName, grade, topic } = body;
  if (!personaName?.trim() || !grade || !topic?.trim()) {
    return NextResponse.json(
      { error: '별명, 학년, 주제는 모두 필수입니다.' },
      { status: 400 }
    );
  }
  if (grade < 4 || grade > 6) {
    return NextResponse.json({ error: '학년은 4–6 사이여야 합니다.' }, { status: 400 });
  }

  // 1) 회원 자동 매칭 (없으면 pending 생성)
  const ownerMemberId = await resolveMemberByPersona(personaName.trim(), grade);

  // 2) work_session 생성 (기본 mode=full, team_kind=solo)
  const id = nanoid(12);
  const ts = now();
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, status, current_phase, started_at, last_updated)
          VALUES (?, 'full', NULL, 'solo', ?, 'in_progress', 'intro', ?, ?)`,
    args: [id, topic.trim(), ts, ts],
  });

  // 3) intro/0 슬롯을 미리 만들어 owner 확정 (Plan B 단순화).
  //    Plan C에서 mode/team_kind에 따라 다른 슬롯 패턴으로 확장.
  await db.execute({
    sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
          VALUES (?, 'intro', 0, ?, 'pending')`,
    args: [id, ownerMemberId],
  });

  return NextResponse.json({ id, ownerMemberId });
}
