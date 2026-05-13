import { NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import {
  resolveMemberByPersona,
  scaffoldSlotsForSession,
  UnknownMemberError,
} from '@/lib/v3_helpers';
import type { V3Mode, V3FocusPart, V3TeamKind } from '@/lib/types_v3';

interface CreateSessionInput {
  personaName: string;
  grade: number;
  topic: string;
  mode?: V3Mode;
  focusPart?: V3FocusPart | null;
  teamKind?: V3TeamKind;
  teamMembers?: string[];
}

const VALID_MODES: V3Mode[] = ['full', 'focused'];
const VALID_FOCUS_PARTS: V3FocusPart[] = ['intro', 'body', 'conclusion'];
const VALID_TEAM_KINDS: V3TeamKind[] = ['solo', 'team'];

// POST /api/sessions — 새 세션 생성 (v3 + 모드/팀)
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

  const mode: V3Mode = body.mode ?? 'full';
  const focusPart: V3FocusPart | null = body.focusPart ?? null;
  const teamKind: V3TeamKind = body.teamKind ?? 'solo';

  if (!VALID_MODES.includes(mode)) {
    return NextResponse.json({ error: 'Invalid mode' }, { status: 400 });
  }
  if (mode === 'focused' && !focusPart) {
    return NextResponse.json({ error: 'focused 모드에선 focusPart 필수' }, { status: 400 });
  }
  if (mode === 'focused' && !VALID_FOCUS_PARTS.includes(focusPart!)) {
    return NextResponse.json({ error: 'Invalid focusPart' }, { status: 400 });
  }
  if (mode === 'full' && focusPart) {
    return NextResponse.json({ error: 'full 모드에선 focusPart 없어야' }, { status: 400 });
  }
  if (!VALID_TEAM_KINDS.includes(teamKind)) {
    return NextResponse.json({ error: 'Invalid teamKind' }, { status: 400 });
  }

  // 1) 주 작성자 회원 매칭 — 명단 외면 UnknownMemberError (사전 등록 강제)
  let primaryMemberId: string;
  try {
    primaryMemberId = await resolveMemberByPersona(personaName.trim());
  } catch (e) {
    if (e instanceof UnknownMemberError) {
      return NextResponse.json(
        {
          error: `명단에 ${e.personaName}이(가) 없어. 선생님께 본인 등록 요청해줘!`,
          unknownName: e.personaName,
        },
        { status: 404 }
      );
    }
    throw e;
  }

  // 1.1) 팀 멤버 매칭 (자동 생성 없음)
  const teamMemberIds: string[] = [primaryMemberId];
  const unknownTeamNames: string[] = [];
  if (teamKind === 'team' && Array.isArray(body.teamMembers)) {
    for (const name of body.teamMembers) {
      if (!name?.trim()) continue;
      try {
        const mid = await resolveMemberByPersona(name.trim());
        if (!teamMemberIds.includes(mid)) teamMemberIds.push(mid);
      } catch (e) {
        if (e instanceof UnknownMemberError) {
          unknownTeamNames.push(e.personaName);
        } else {
          throw e;
        }
      }
    }
  }
  if (unknownTeamNames.length > 0) {
    return NextResponse.json(
      {
        error: `명단에 없는 친구: ${unknownTeamNames.join(', ')}. 선생님께 등록 요청해줘!`,
        unknownNames: unknownTeamNames,
      },
      { status: 404 }
    );
  }

  // 2) work_session 생성
  const id = nanoid(12);
  const ts = now();
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, status, current_phase, started_at, last_updated)
          VALUES (?, ?, ?, ?, ?, 'in_progress', ?, ?, ?)`,
    args: [
      id,
      mode,
      focusPart,
      teamKind,
      topic.trim(),
      mode === 'focused' ? focusPart : 'intro',
      ts,
      ts,
    ],
  });

  // 3) 슬롯 scaffolding (team 모드면 모든 슬롯 lazy — 도전자 입장 시 생성)
  await scaffoldSlotsForSession(id, mode, focusPart, primaryMemberId, teamKind);

  return NextResponse.json({
    id,
    ownerMemberId: primaryMemberId,
    teamMemberIds,
  });
}
