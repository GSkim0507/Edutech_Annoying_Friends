import { NextResponse } from 'next/server';
import { db, now } from '@/lib/db';
import {
  getWorkSession,
  getCommittedDraftsAll,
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
// 학생 글 + 본론 반박을 LLM에게 전달 → closure 생성 → scope='individual' 1행 저장
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  // 이미 closure 있으면 그대로 반환 (idempotent)
  const existingClosures = await listClosures(id);
  const indClosure = existingClosures.find((c) => c.scope === 'individual');
  if (indClosure) {
    return NextResponse.json({
      closureType: indClosure.closure_type,
      persuasionPct: indClosure.persuasion_pct,
      agentMessage: indClosure.agent_message,
      rationale: JSON.parse(indClosure.rationale_json),
      reused: true,
    });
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

  // owner — closure.member_id 채우기용
  const ownerMemberId = await getSessionOwner(id);
  if (!ownerMemberId) {
    return NextResponse.json(
      { error: '세션에 owner가 없습니다. 회원 매핑 후 재시도하세요.' },
      { status: 400 }
    );
  }

  // owner 정보 — buildClosurePrompt가 v2 shape의 session 객체를 기대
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

  const fullDraft = await getCommittedDraftsAll(id);
  const rebuttalsAndResponses = await getBodyRebuttalsText(id);

  // 집중모드면 focus_part만 평가하도록 prompt에 명시
  const focusedOn =
    session.mode === 'focused' && session.focus_part
      ? (session.focus_part as 'intro' | 'body' | 'conclusion')
      : null;

  const prompt = buildClosurePrompt({
    session: sessionForPrompt,
    fullDraft,
    rebuttalsAndResponses,
    focusedOn,
  });

  async function callOnce(reinforce: boolean): Promise<string> {
    const userMsg = reinforce
      ? '직전 응답이 형식을 어겼어. 반드시 ```json 코드 블록 안에 명세된 모든 필드를 채운 JSON 하나만 답해. 코드 블록 밖에는 어떤 글자도 쓰지 마.'
      : '위 글에 대한 너의 closure를 위 형식대로 JSON으로 답해 줘.';
    return await callClaude({
      apiKey: apiKey!,
      systemPrompt: prompt,
      messages: [{ role: 'user', content: userMsg }],
      temperature: reinforce ? 0.2 : 0.4,
      maxTokens: 1500,
    });
  }

  let raw = '';
  let parsed: ReturnType<typeof parseClosureResponse> | null = null;
  let lastParseError: string | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      raw = await callOnce(attempt > 0);
    } catch (err) {
      return NextResponse.json(
        {
          error: 'Claude API 호출 실패',
          detail: err instanceof Error ? err.message : String(err),
        },
        { status: 502 }
      );
    }
    try {
      parsed = parseClosureResponse(raw);
      break;
    } catch (err) {
      lastParseError = err instanceof Error ? err.message : String(err);
    }
  }

  if (!parsed) {
    console.warn('[closure] 2회 retry 후에도 파싱 실패 — fallback 사용:', lastParseError);
    parsed = {
      closureType: 'partial',
      persuasionPct: 60,
      agentMessage:
        '음... 솔직히 글 전체를 한 번 더 차근차근 읽어볼게. 일단 끝까지 쓴 건 인정! ' +
        '결론적으로 나는 네 주장에 60%쯤 확신이 들어.',
      rationale: {
        persuasion_hook: '결론적으로 나는 네 주장에 60% 확신이 들었어.',
        reasoning: '응답 형식 오류로 자동 fallback closure가 사용됐어요.',
        passed: [],
        failed: [],
      },
    };
  }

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

  return NextResponse.json({
    closureType: parsed.closureType,
    persuasionPct: parsed.persuasionPct,
    agentMessage: parsed.agentMessage,
    rationale: parsed.rationale,
    reused: false,
  });
}
