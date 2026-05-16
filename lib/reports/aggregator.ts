// 세션 리포트 aggregator.
// - computeReportSlots: 순수 계산 함수 (DB 접근 없음). 테스트 친화적.
// - aggregateSessionReport: DB에서 데이터를 모아 computeReportSlots에 흘려준다. 라우트가 호출.

import type { TurnRow, ClosureRationale } from '../types';

export interface ReportSlots {
  // 헤더
  sessionId: string;
  topic: string;
  studentName: string;
  grade: number;
  startedAt: string;
  durationMinutes: number;
  // 본문
  draft: { intro: string; body: string; conclusion: string; title?: string };
  // 글쓰기 여정
  totalTimeMinutes: number;
  revisionCount: number;
  helpRequestCount: number;
  bodyParagraphCount: number;
  // 논증 방법 분포
  bodyParagraphArgumentCounts: Record<string, number>;
  argumentMethodsUsed: string[];
  argumentMethodsUnused: string[];
  // 반박 체인
  rebuttalChain: { challenge: string; resolved: boolean | null }[];
  // closure
  closureType: 'full' | 'partial' | 'impasse' | null;
  persuasionPct: number | null;
  agentMessage: string;
  structureScore: number | null;
  contentScore: number | null;
  feedbackScore: number | null;
  structureComment: string;
  contentComment: string;
  feedbackComment: string;
  learnerSummary: string;
  parentSummary: string;
  persuasionHook: string;
  // 페이지2 출력 가능 여부
  canRenderPage2: boolean;
}

interface SessionLike {
  id: string;
  topic: string;
  started_at: string;
  last_updated: string;
}

interface MemberLike {
  real_name: string;
  nickname: string | null;
  grade: number;
}

interface ComputeInput {
  session: SessionLike;
  member: MemberLike;
  turns: Partial<TurnRow>[];
  drafts: { slot_id?: number; source?: string }[];
  slots: { phase: string; paragraph_idx: number; status: string }[];
  closure: { closure_type?: string; persuasion_pct?: number; agent_message?: string; rationale_json?: string } | null;
}

const ALL_LABELS = ['부연', '예증', '비유', '방법 제시', '인과'];

/** 순수 계산 함수 — DB 접근 없음. 테스트 친화적. */
export function computeReportSlots(input: ComputeInput): ReportSlots {
  const { session, member, turns, drafts, slots, closure } = input;

  const bodyCommittedSlots = slots.filter((s) => s.phase === 'body' && s.status === 'committed');
  const bodyParagraphCount = bodyCommittedSlots.length;

  const helpRequestCount = turns.filter((t) => t.role === 'student' && t.triggered_by === 'help').length;
  const revisionCount = drafts.filter((d) => d.source === 'student_revise').length;

  const totalMs = new Date(session.last_updated).getTime() - new Date(session.started_at).getTime();
  const totalTimeMinutes = Math.max(0, Math.round(totalMs / 60000));

  // 논증 방법 분포
  const argCounts: Record<string, number> = Object.fromEntries(ALL_LABELS.map((l) => [l, 0]));
  for (const t of turns) {
    if (t.phase !== 'body' || t.role !== 'assistant' || t.triggered_by !== 'submit') continue;
    const raw = (t as unknown as { curriculum_signals_json?: string | null }).curriculum_signals_json;
    if (!raw) continue;
    try {
      const cur = JSON.parse(raw);
      if (
        cur?.phase === 'body' &&
        typeof cur.argument_method_label === 'string' &&
        ALL_LABELS.includes(cur.argument_method_label)
      ) {
        argCounts[cur.argument_method_label] = (argCounts[cur.argument_method_label] ?? 0) + 1;
      }
    } catch {
      /* ignore */
    }
  }
  const argumentMethodsUsed = ALL_LABELS.filter((l) => argCounts[l] > 0);
  const argumentMethodsUnused = ALL_LABELS.filter((l) => argCounts[l] === 0);

  // 반박 체인 (본론만)
  const bodyAssistant = turns
    .filter((t) => t.phase === 'body' && t.role === 'assistant' && t.triggered_by === 'submit')
    .map((t) => ({
      label: (t as unknown as { weakest_violation_label?: string | null }).weakest_violation_label ?? null,
    }));
  const rebuttalChain: { challenge: string; resolved: boolean | null }[] = [];
  for (let i = 0; i < bodyAssistant.length - 1; i++) {
    const cur = bodyAssistant[i].label;
    const next = bodyAssistant[i + 1].label;
    if (!cur) continue;
    let resolved: boolean | null;
    if (next === null) resolved = null;
    else if (next === cur) resolved = false;
    else resolved = true;
    rebuttalChain.push({ challenge: cur, resolved });
  }

  // closure
  let rationale: ClosureRationale | null = null;
  if (closure?.rationale_json) {
    try {
      rationale = JSON.parse(closure.rationale_json) as ClosureRationale;
    } catch {
      /* ignore */
    }
  }

  const canRenderPage2 =
    bodyParagraphCount > 1 || helpRequestCount > 0 || rebuttalChain.length > 0;

  return {
    sessionId: session.id,
    topic: session.topic,
    studentName: member.nickname ?? member.real_name,
    grade: member.grade,
    startedAt: session.started_at,
    durationMinutes: totalTimeMinutes,
    draft: { intro: '', body: '', conclusion: '', title: undefined },
    totalTimeMinutes,
    revisionCount,
    helpRequestCount,
    bodyParagraphCount,
    bodyParagraphArgumentCounts: argCounts,
    argumentMethodsUsed,
    argumentMethodsUnused,
    rebuttalChain,
    closureType: (closure?.closure_type as ReportSlots['closureType']) ?? null,
    persuasionPct: closure?.persuasion_pct ?? null,
    agentMessage: closure?.agent_message ?? '',
    structureScore: rationale?.structure_assessment?.score ?? null,
    contentScore: rationale?.content_assessment?.score ?? null,
    feedbackScore: rationale?.feedback_acceptance?.score ?? null,
    structureComment: rationale?.structure_assessment?.comment ?? '',
    contentComment: rationale?.content_assessment?.comment ?? '',
    feedbackComment: rationale?.feedback_acceptance?.comment ?? '',
    learnerSummary: rationale?.learner_summary ?? '',
    parentSummary: rationale?.parent_summary ?? '',
    persuasionHook: rationale?.persuasion_hook ?? '',
    canRenderPage2,
  };
}

/**
 * DB에서 데이터를 모아 computeReportSlots에 흘려준다. 라우트가 호출.
 * DB 모듈은 dynamic import로 가져온다 — 순수 함수만 쓰는 테스트에서 env 의존을 피하기 위함.
 */
export async function aggregateSessionReport(sessionId: string): Promise<ReportSlots | null> {
  const { db } = await import('../db');
  const {
    getWorkSession,
    listAllTurnsForSession,
    getCommittedDraftsAll,
    listClosures,
  } = await import('../queries_v3');

  const session = await getWorkSession(sessionId);
  if (!session) return null;
  const turns = await listAllTurnsForSession(sessionId);
  const draftRows = await db.execute({
    sql: `SELECT d.source FROM draft d JOIN slot s ON s.id = d.slot_id WHERE s.work_session_id = ?`,
    args: [sessionId],
  });
  const slotRows = await db.execute({
    sql: `SELECT phase, paragraph_idx, status FROM slot WHERE work_session_id = ?`,
    args: [sessionId],
  });
  const closures = await listClosures(sessionId);
  const closure =
    closures.find((c) => c.scope === 'individual') ??
    closures.find((c) => c.scope === 'team_aggregate') ??
    null;
  const ownerR = await db.execute({
    sql: `SELECT m.real_name, m.nickname, m.grade
          FROM slot s JOIN members m ON m.member_id = s.owner_member_id
          WHERE s.work_session_id = ? AND s.owner_member_id IS NOT NULL LIMIT 1`,
    args: [sessionId],
  });
  const ownerRow = ownerR.rows[0] as unknown as
    | { real_name?: string; nickname?: string | null; grade?: number }
    | undefined;
  const draft = await getCommittedDraftsAll(sessionId);

  const slots = computeReportSlots({
    session: {
      id: session.id,
      topic: session.topic,
      started_at: session.started_at,
      last_updated: session.last_updated,
    },
    member: {
      real_name: ownerRow?.real_name ?? '학생',
      nickname: ownerRow?.nickname ?? null,
      grade: ownerRow?.grade ?? 5,
    },
    turns: turns as unknown as Partial<TurnRow>[],
    drafts: draftRows.rows as unknown as { source?: string }[],
    slots: slotRows.rows as unknown as { phase: string; paragraph_idx: number; status: string }[],
    closure: closure
      ? {
          closure_type: closure.closure_type,
          persuasion_pct: closure.persuasion_pct ?? undefined,
          agent_message: closure.agent_message,
          rationale_json: closure.rationale_json,
        }
      : null,
  });
  slots.draft = { ...draft };
  return slots;
}
