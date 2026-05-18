import { NextResponse } from 'next/server';
import {
  getWorkSession,
  findOrCreateSlot,
  getLatestDraftAtCoord,
  getCommittedDraftAtCoord,
  getCommittedBodyParagraphs,
  listAllTurnsForSession,
  getHelpCount,
  getRevisionCount,
  nextTurnIdx,
  getLatestSignalsTurn,
  insertStudentTurn,
  insertAssistantTurn,
  touchWorkSession,
  getLatestAssistantTurnInSlot,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import { assertTeamSlotOwned } from '@/lib/slot_guard';
import { buildSystemPrompt } from '@/lib/persona';
import {
  calibrate,
  computeResponseComplexity,
  computeLexicalDiversity,
} from '@/lib/calibrator';
import { evaluateDraft, type ChatMessage } from '@/lib/claude';
import { callClaudeWithRetry } from '@/lib/llm_call';
import type {
  Tone,
  Domain,
  Signals,
  CurriculumSignals,
  HelpDomain,
  PrecedingContent,
  TurnRequestInput,
} from '@/lib/types';
import type { V3SlotPhase } from '@/lib/types_v3';

const VALID_TRIGGERS = ['submit', 'help'] as const;
const VALID_HELP_DOMAINS: HelpDomain[] = ['idea', 'writing', 'both'];

// POST /api/sessions/[id]/turn — v3
//   trigger='help'   → 학생이 helpDomain 선택, AI가 그 영역만 응답
//   trigger='submit' → 자동 평가(evaluateDraft + calibrate) + 게임 페르소나 응답
//
// v2 frontend contract 보존 — phase, paragraphIdx 입력 / studentTurnId, assistantTurnId, calibration 출력.
// 내부적으로는 slot_id로 변환하고, calibration row 대신 assistant turn의 signals_json 컬럼 사용.
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: TurnRequestInput;
  try {
    body = (await request.json()) as TurnRequestInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { trigger, helpDomain, studentMessage } = body;
  const apiKey = body.apiKey?.trim() || process.env.ANTHROPIC_API_KEY;

  if (!apiKey) {
    return NextResponse.json(
      { error: 'Claude API 키가 설정되지 않았습니다 (서버 환경변수 + 클라이언트 입력 모두 비어있음).' },
      { status: 400 }
    );
  }
  if (!VALID_TRIGGERS.includes(trigger as 'submit' | 'help')) {
    return NextResponse.json({ error: 'Invalid trigger (submit | help)' }, { status: 400 });
  }
  if (trigger === 'help' && (!helpDomain || !VALID_HELP_DOMAINS.includes(helpDomain))) {
    return NextResponse.json(
      { error: 'help trigger requires helpDomain (idea | writing | both)' },
      { status: 400 }
    );
  }
  if (session.current_phase === 'done') {
    return NextResponse.json({ error: '이미 종료된 세션입니다.' }, { status: 409 });
  }

  const phase = session.current_phase as Exclude<V3SlotPhase, never>;
  // body 페이즈에서 paragraphIdx가 없으면 본론 전체 모드 (UX 단순화)
  const isBodyAllMode =
    phase === 'body' && (body.paragraphIdx === null || body.paragraphIdx === undefined);
  const paragraphIdx = typeof body.paragraphIdx === 'number' ? body.paragraphIdx : 0;

  // help 카드 잔여 검증 (HELP_LIMIT=2)
  if (trigger === 'help') {
    const paraForCount = phase === 'body' && !isBodyAllMode ? paragraphIdx : null;
    const HELP_LIMIT = 2;
    const usedHelp = await getHelpCount(id, phase as V3SlotPhase, paraForCount);
    if (usedHelp >= HELP_LIMIT) {
      return NextResponse.json(
        {
          error:
            '이 부분의 도움 카드를 모두 썼어요. 친구 설득하기로 평가 받아보거나 다음 부분으로 넘어가세요.',
        },
        { status: 429 }
      );
    }
  }

  // ─── draft 텍스트 결정 ───
  // body 전체 모드 — 모든 paragraph의 최신 draft 합침
  let latestDraftId: number | null = null;
  let combinedDraftText = '';
  if (isBodyAllMode) {
    const parts: string[] = [];
    for (let i = 0; i < 5; i++) {
      const d = await getLatestDraftAtCoord(id, 'body' as V3SlotPhase, i);
      if (d?.content?.trim()) {
        parts.push(`(${i + 1}문단) ${d.content}`);
        if (latestDraftId === null) latestDraftId = d.id;
      }
    }
    combinedDraftText = parts.join('\n\n');
  } else {
    const d = await getLatestDraftAtCoord(id, phase as V3SlotPhase, paragraphIdx);
    latestDraftId = d?.id ?? null;
    combinedDraftText = d?.content || '';
  }
  const studentContent = studentMessage?.trim() || combinedDraftText || '';

  if (!studentContent.trim()) {
    return NextResponse.json({ error: '먼저 글을 조금이라도 써 주세요.' }, { status: 400 });
  }

  // ─── 학생 turn 저장 ───
  // body 전체 모드면 paragraph_idx=null → slot은 임의로 (body, 0) 사용
  // 단일 모드면 (phase, paragraphIdx) 슬롯 사용
  const slotPhase = phase as V3SlotPhase;
  const slotParaIdx = phase === 'body' ? paragraphIdx : 0;

  // 팀모드: 도전자 입장 안 됐으면 거부 (assertTeamSlotOwned)
  const guard = await assertTeamSlotOwned(
    session as { id: string; team_kind?: 'solo' | 'team' } as Parameters<typeof assertTeamSlotOwned>[0],
    slotPhase,
    slotParaIdx
  );
  if (!guard.ok) return guard.response;

  const owner = await getSessionOwner(id);
  const slot = await findOrCreateSlot(id, slotPhase, slotParaIdx, owner);

  const studentIdx = await nextTurnIdx(id);
  const respondsToTurnId = await getLatestAssistantTurnInSlot(slot.id);
  const studentTurn = await insertStudentTurn({
    slotId: slot.id,
    idxInSession: studentIdx,
    content: studentContent,
    triggeredBy: trigger as 'submit' | 'help',
    helpDomain: trigger === 'help' ? (helpDomain ?? undefined) : undefined,
    relatedDraftId: latestDraftId,
    respondsToTurnId,
  });
  const studentTurnId = studentTurn.id;

  // ─── preceding 컨텍스트 수집 ───
  const preceding: PrecedingContent = {};
  if (phase !== 'intro') {
    const introCommit = await getCommittedDraftAtCoord(id, 'intro' as V3SlotPhase, 0);
    if (introCommit) preceding.intro = introCommit.content;
  }
  if (phase === 'body' && paragraphIdx > 0) {
    const allBody = await getCommittedBodyParagraphs(id);
    // committed slot.paragraph_idx 기반 정렬 — getCommittedBodyParagraphs가 이미 정렬해줌
    // draft 자체엔 paragraph_idx가 없으므로 좌표 기반 필터링을 위해 slot 재조회 필요
    // 단순화: committed body draft 모두 가져온 후, 좌표 순서로 paragraphIdx-1까지만 사용
    preceding.bodyParagraphs = allBody
      .slice(0, paragraphIdx)
      .map((p) => p.content);
  }
  if (phase === 'conclusion' || phase === 'title') {
    const allBody = await getCommittedBodyParagraphs(id);
    preceding.bodyParagraphs = allBody.map((p) => p.content);
  }
  if (phase === 'title') {
    const conclCommit = await getCommittedDraftAtCoord(id, 'conclusion' as V3SlotPhase, 0);
    if (conclCommit) preceding.conclusion = conclCommit.content;
  }

  // ─── tone/domain/calibration 결정 ───
  let nextTone: Tone = 'less-annoying';
  let nextDomain: Domain = 'idea';
  let weakestViolationLabel: string | null = null;
  let signals: Signals = {};
  let curriculumSignals: CurriculumSignals | null = null;
  let readyForNext = false;
  let recognizedArgumentMethod:
    | import('@/lib/argument_method_recognizer').RecognizedArgument | null = null;

  if (trigger === 'submit' && (latestDraftId !== null || isBodyAllMode)) {
    const evalDraftText = isBodyAllMode ? combinedDraftText : combinedDraftText;
    try {
      const evalResult = await evaluateDraft({
        apiKey,
        draftText: evalDraftText,
        phase: phase as Exclude<V3SlotPhase, 'done'>,
        topic: session.topic,
        paragraphIdx: phase === 'body' && !isBodyAllMode ? paragraphIdx : undefined,
        preceding,
      });
      signals = { ...evalResult.scores, notes: evalResult.notes };
      curriculumSignals = evalResult.curriculum;
    } catch (err) {
      console.warn('[turn] evaluateDraft failed:', err);
    }

    signals.help_request_count = await getHelpCount(
      id,
      phase as V3SlotPhase,
      phase === 'body' && !isBodyAllMode ? paragraphIdx : null
    );
    signals.self_revision_count = await getRevisionCount(
      id,
      phase as V3SlotPhase,
      phase === 'body' && !isBodyAllMode ? paragraphIdx : null
    );
    signals.response_complexity = computeResponseComplexity(evalDraftText);
    signals.lexical_diversity = computeLexicalDiversity(evalDraftText);

    let bodyCommittedCount: number | undefined;
    if (phase === 'body') {
      let count = 0;
      for (let i = 0; i < 5; i++) {
        const d = await getLatestDraftAtCoord(id, 'body' as V3SlotPhase, i);
        if (d?.content?.trim()) count += 1;
      }
      bodyCommittedCount = count;
    }

    const calib = calibrate({
      phase: phase as Exclude<V3SlotPhase, 'done'>,
      paragraphIdx: phase === 'body' && !isBodyAllMode ? paragraphIdx : undefined,
      signals,
      curriculumSignals,
      bodyCommittedCount,
    });
    nextTone = calib.nextTone;
    nextDomain = calib.nextDomain;
    weakestViolationLabel = calib.weakestViolationLabel;
    readyForNext = calib.readyForNext;
    recognizedArgumentMethod = calib.recognizedArgumentMethod;
  } else if (trigger === 'help') {
    // help는 calibrator 안 부름 — 직전 signals turn에서 tone 유지 + helpDomain → domain
    const lastSig = await getLatestSignalsTurn(id);
    nextTone = (lastSig?.tone as Tone) ?? 'less-annoying';
    nextDomain =
      helpDomain === 'idea' ? 'idea' : helpDomain === 'writing' ? 'writing' : 'idea';
    weakestViolationLabel = lastSig?.weakest_violation_label ?? null;
  }

  // ─── revision 메타데이터 (v2 동작 보존) ───
  // 같은 phase + paragraph_idx의 이전 student turn 수 (현재 student turn 제외)
  const allTurns = await listAllTurnsForSession(id);
  const sameContextAllTurns = allTurns.filter((t) => {
    if (t.phase !== phase) return false;
    if (phase === 'body') {
      const targetIdx = isBodyAllMode ? null : paragraphIdx;
      // v3는 slot.paragraph_idx로만 식별 — body 전체 모드는 paragraphIdx=0 슬롯에 저장됨
      return targetIdx === null ? true : t.paragraph_idx === targetIdx;
    }
    return true;
  });
  const priorStudentTurns = sameContextAllTurns.filter(
    (t) => t.role === 'student' && t.id !== studentTurnId
  );
  const revisionIdx = priorStudentTurns.length;
  const previousVersion =
    revisionIdx > 0 ? priorStudentTurns[priorStudentTurns.length - 1].content : null;

  // ─── 시스템 프롬프트 빌드 + LLM 호출 ───
  // buildSystemPrompt는 session 객체에서 persona_name/grade/topic을 읽음 → v3에서 보강
  const ownerInfo = owner
    ? await (async () => {
        const { db } = await import('@/lib/db');
        const r = await db.execute({
          sql: 'SELECT real_name, nickname, grade FROM members WHERE member_id = ?',
          args: [owner],
        });
        return r.rows[0] as unknown as { real_name: string; nickname: string | null; grade: number } | undefined;
      })()
    : undefined;
  const sessionForPrompt = {
    id: session.id,
    persona_name: ownerInfo?.nickname ?? ownerInfo?.real_name ?? '학생',
    grade: ownerInfo?.grade ?? 5,
    topic: session.topic,
    title: session.title ?? null,
    started_at: session.started_at,
    last_updated: session.last_updated,
    status: 'active' as const,
    current_phase: phase as 'intro' | 'body' | 'conclusion' | 'title' | 'done',
  };

  const systemPrompt = buildSystemPrompt({
    session: sessionForPrompt,
    tone: nextTone,
    domain: nextDomain,
    phase: phase as Exclude<V3SlotPhase, 'done'>,
    paragraphIdx: phase === 'body' && !isBodyAllMode ? paragraphIdx : null,
    weakestViolationLabel,
    preceding,
    forcedHelpDomain: trigger === 'help' ? helpDomain ?? null : null,
    revisionIdx,
    previousVersion,
    readyForNext,
    recognizedArgumentMethod,
  });

  const lastPriorStudent = priorStudentTurns[priorStudentTurns.length - 1];
  const priorAssistants = sameContextAllTurns.filter((t) => t.role === 'assistant');
  const lastPriorAssistant = priorAssistants[priorAssistants.length - 1];

  const includeIds = new Set<number>([studentTurnId]);
  if (lastPriorStudent) includeIds.add(lastPriorStudent.id);
  if (lastPriorAssistant) includeIds.add(lastPriorAssistant.id);

  const messages: ChatMessage[] = sameContextAllTurns
    .filter((t) => includeIds.has(t.id))
    .map((t) => ({
      role: t.role === 'student' ? ('user' as const) : ('assistant' as const),
      content: t.content,
    }));

  let assistantMessage: string;
  try {
    assistantMessage = await callClaudeWithRetry({
      apiKey,
      systemPrompt,
      messages,
      temperature: 0.7,
      maxTokens: 600,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'Claude API 호출 실패',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 502 }
    );
  }

  // ─── assistant turn 저장 (signals_json 등 calibration 컬럼 흡수) ───
  const assistantIdx = studentIdx + 1;
  const assistantTurn = await insertAssistantTurn({
    slotId: slot.id,
    idxInSession: assistantIdx,
    content: assistantMessage,
    triggeredBy: trigger as 'submit' | 'help',
    relatedDraftId: latestDraftId,
    tone: nextTone,
    domain: nextDomain,
    signalsJson: trigger === 'submit' ? JSON.stringify(signals) : undefined,
    curriculumSignalsJson:
      trigger === 'submit' && curriculumSignals
        ? JSON.stringify(curriculumSignals)
        : undefined,
    weakestViolationLabel: weakestViolationLabel ?? undefined,
  });

  await touchWorkSession(id);

  return NextResponse.json({
    studentTurnId,
    assistantTurnId: assistantTurn.id,
    assistantMessage,
    tone: nextTone,
    domain: nextDomain,
    readyForNext,
    calibration:
      trigger === 'submit'
        ? {
            nextTone,
            nextDomain,
            weakestViolationLabel,
            signals,
            curriculumSignals,
            readyForNext,
          }
        : undefined,
  });
}
