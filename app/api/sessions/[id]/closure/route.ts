import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getWorkSession,
  getCommittedDraftsAll,
  getCommittedDraftsByOwner,
  getOwnedBodyParagraphIdxs,
  getBodyRebuttalsText,
  listClosures,
  insertClosure,
  completeWorkSession,
  touchWorkSession,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import { buildClosurePrompt } from '@/lib/persona';
import { callClaude } from '@/lib/claude';
import { parseClosureResponse } from '@/lib/closure';

interface ClosureBody {
  apiKey: string;
}

// POST /api/sessions/[id]/closure — v3
// solo: scope='individual' 1행
// team: scope='team_aggregate' 1행 + scope='team_per_member' N행
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const teamMode = (session as { team_kind?: string }).team_kind === 'team';

  // 이미 closure 있으면 그대로 반환 (idempotent)
  const existingClosures = await listClosures(id);
  if (existingClosures.length > 0) {
    return NextResponse.json(closuresToResponse(existingClosures, teamMode, true));
  }

  let body: ClosureBody;
  try {
    body = (await request.json()) as ClosureBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const apiKey = body.apiKey?.trim() || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: 'Claude API 키가 설정되지 않았습니다 (서버 환경변수 + 클라이언트 입력 모두 비어있음).' },
      { status: 400 }
    );
  }

  if (session.current_phase !== 'done' && session.current_phase !== 'title') {
    return NextResponse.json(
      {
        error:
          '제목까지 확정한 후에 closure를 생성할 수 있습니다. (현재 phase: ' +
          session.current_phase +
          ')',
      },
      { status: 409 }
    );
  }

  // owner 정보 도출
  const ownerMemberId = await getSessionOwner(id);
  if (!ownerMemberId) {
    return NextResponse.json(
      { error: '세션에 owner가 없습니다. 회원 매핑 후 재시도하세요.' },
      { status: 400 }
    );
  }

  const ownerRow = await db.execute({
    sql: 'SELECT real_name, nickname, grade FROM members WHERE member_id = ?',
    args: [ownerMemberId],
  });
  const owner = ownerRow.rows[0] as unknown as
    | { real_name: string; nickname: string | null; grade: number }
    | undefined;
  const sessionForPrompt = {
    id: session.id,
    persona_name: owner?.nickname ?? owner?.real_name ?? '학생',
    grade: owner?.grade ?? 5,
    topic: session.topic,
    title: session.title ?? null,
    started_at: session.started_at,
    last_updated: session.last_updated,
    status: 'completed' as const,
    current_phase: 'done' as const,
  };

  const focusedOn =
    session.mode === 'focused' && session.focus_part
      ? (session.focus_part as 'intro' | 'body' | 'conclusion')
      : null;

  const rebuttalsAndResponses = await getBodyRebuttalsText(id);

  // ───────────────────────────────────────────
  // SOLO MODE: 기존 동작 그대로 — scope='individual' 1행
  // ───────────────────────────────────────────
  if (!teamMode) {
    const fullDraft = await getCommittedDraftsAll(id);
    const prompt = buildClosurePrompt({
      session: sessionForPrompt,
      fullDraft,
      rebuttalsAndResponses,
      focusedOn,
    });
    const parsed = await runClosureLLM(prompt, apiKey);
    await insertClosure({
      workSessionId: id,
      scope: 'individual',
      memberId: ownerMemberId,
      closureType: parsed.closureType,
      persuasionPct: parsed.persuasionPct,
      agentMessage: parsed.agentMessage,
      rationaleJson: JSON.stringify(parsed.rationale),
    });
    await completeWorkSession(id);
    await touchWorkSession(id);
    const closures = await listClosures(id);
    return NextResponse.json(closuresToResponse(closures, false, false));
  }

  // ───────────────────────────────────────────
  // TEAM MODE: aggregate 1 + per_member N
  // ───────────────────────────────────────────
  const fullDraft = await getCommittedDraftsAll(id);

  // 1) team_aggregate — 글 전체에 대한 팀 평가
  const aggPrompt = buildClosurePrompt({
    session: sessionForPrompt,
    fullDraft,
    rebuttalsAndResponses,
    scope: 'team_aggregate',
  });
  const aggParsed = await runClosureLLM(aggPrompt, apiKey);
  await insertClosure({
    workSessionId: id,
    scope: 'team_aggregate',
    memberId: null,
    closureType: aggParsed.closureType,
    persuasionPct: aggParsed.persuasionPct,
    agentMessage: aggParsed.agentMessage,
    rationaleJson: JSON.stringify(aggParsed.rationale),
  });

  // 2) team_per_member — 각 owner별 본인 슬롯만 평가
  // owner 목록: slot에서 distinct (status='committed' AND owner_member_id NOT NULL)
  const ownersR = await db.execute({
    sql: `SELECT DISTINCT s.owner_member_id, m.real_name, m.nickname
          FROM slot s JOIN members m ON m.member_id = s.owner_member_id
          WHERE s.work_session_id = ? AND s.status = 'committed' AND s.owner_member_id IS NOT NULL`,
    args: [id],
  });
  for (const row of ownersR.rows) {
    const memberId = String(row.owner_member_id);
    const memberLabel = String(row.nickname ?? row.real_name);

    const memberDraft = await getCommittedDraftsByOwner(id, memberId);
    const bodyIdxs = await getOwnedBodyParagraphIdxs(id, memberId);
    // 작성 부분 라벨
    const ownedParts: string[] = [];
    if (memberDraft.intro) ownedParts.push('서론');
    if (bodyIdxs.length > 0) {
      ownedParts.push(`본론 ${bodyIdxs.map((i) => `${i + 1}문단`).join(', ')}`);
    }
    if (memberDraft.conclusion) ownedParts.push('결론');
    if (memberDraft.title) ownedParts.push('제목');

    const perMemberPrompt = buildClosurePrompt({
      session: sessionForPrompt,
      fullDraft: {
        intro: memberDraft.intro,
        body: memberDraft.body,
        conclusion: memberDraft.conclusion,
        title: memberDraft.title,
      },
      rebuttalsAndResponses,
      scope: 'team_per_member',
      memberLabel,
      memberOwnedParts: ownedParts,
    });

    try {
      const perParsed = await runClosureLLM(perMemberPrompt, apiKey);
      await insertClosure({
        workSessionId: id,
        scope: 'team_per_member',
        memberId,
        closureType: perParsed.closureType,
        persuasionPct: perParsed.persuasionPct,
        agentMessage: perParsed.agentMessage,
        rationaleJson: JSON.stringify(perParsed.rationale),
      });
    } catch (e) {
      console.warn(
        '[closure] team_per_member failed for',
        memberId,
        e instanceof Error ? e.message : String(e)
      );
      // 한 명 실패해도 나머지는 진행. fallback closure 1개 저장.
      await insertClosure({
        workSessionId: id,
        scope: 'team_per_member',
        memberId,
        closureType: 'partial',
        persuasionPct: 60,
        agentMessage: `${memberLabel}이 쓴 부분, 한 번 더 차근차근 볼게.`,
        rationaleJson: JSON.stringify({
          reasoning: 'LLM 호출 또는 파싱 실패로 fallback 사용',
        }),
      });
    }
  }

  await completeWorkSession(id);
  await touchWorkSession(id);
  const closures = await listClosures(id);
  return NextResponse.json(closuresToResponse(closures, true, false));
}

// ─── helpers ───

async function runClosureLLM(prompt: string, apiKey: string) {
  async function callOnce(reinforce: boolean): Promise<string> {
    const userMsg = reinforce
      ? '직전 응답이 형식을 어겼어. 반드시 ```json 코드 블록 안에 명세된 모든 필드를 채운 JSON 하나만 답해. 코드 블록 밖에는 어떤 글자도 쓰지 마.'
      : '위 글에 대한 너의 closure를 위 형식대로 JSON으로 답해 줘.';
    return await callClaude({
      apiKey,
      systemPrompt: prompt,
      messages: [{ role: 'user', content: userMsg }],
      temperature: reinforce ? 0.2 : 0.4,
      maxTokens: 1500,
    });
  }
  let lastErr: string | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callOnce(attempt > 0);
    try {
      return parseClosureResponse(raw);
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  // fallback
  console.warn('[closure] parse failed twice — fallback used:', lastErr);
  return {
    closureType: 'partial' as const,
    persuasionPct: 60,
    agentMessage:
      '음... 솔직히 한 번 더 차근차근 볼게. 일단 끝까지 쓴 건 인정. 60%쯤 확신이 들어.',
    rationale: {
      persuasion_hook: '결론적으로 나는 네 주장에 60% 확신이 들었어.',
      reasoning: '응답 형식 오류로 자동 fallback closure가 사용됐어요.',
      passed: [],
      failed: [],
    },
  };
}

function closuresToResponse(
  closures: Awaited<ReturnType<typeof listClosures>>,
  teamMode: boolean,
  reused: boolean
) {
  if (!teamMode) {
    const ind = closures.find((c) => c.scope === 'individual');
    if (!ind) {
      return {
        error: 'individual closure 누락',
        reused,
      };
    }
    return {
      closureType: ind.closure_type,
      persuasionPct: ind.persuasion_pct,
      agentMessage: ind.agent_message,
      rationale: JSON.parse(ind.rationale_json),
      reused,
    };
  }
  // team
  const aggregate = closures.find((c) => c.scope === 'team_aggregate') ?? null;
  const perMember = closures
    .filter((c) => c.scope === 'team_per_member')
    .map((c) => ({
      memberId: c.member_id,
      closureType: c.closure_type,
      persuasionPct: c.persuasion_pct,
      agentMessage: c.agent_message,
      rationale: JSON.parse(c.rationale_json),
    }));
  return {
    teamMode: true,
    reused,
    aggregate: aggregate
      ? {
          closureType: aggregate.closure_type,
          persuasionPct: aggregate.persuasion_pct,
          agentMessage: aggregate.agent_message,
          rationale: JSON.parse(aggregate.rationale_json),
        }
      : null,
    perMember,
    // v2 호환 — 가장 첫 closure를 top-level에도 노출
    closureType: aggregate?.closure_type ?? 'partial',
    persuasionPct: aggregate?.persuasion_pct ?? 0,
    agentMessage: aggregate?.agent_message ?? '',
    rationale: aggregate ? JSON.parse(aggregate.rationale_json) : {},
  };
}
