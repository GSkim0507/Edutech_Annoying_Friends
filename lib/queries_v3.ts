// v3 schema 위에서 동작하는 foundational 쿼리.
// Plan B 이후 API 라우트가 이걸 사용.
// spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md

import { db, now } from './db';
import type {
  MemberRow,
  WorkSessionRow,
  SlotRow,
  DraftV3Row,
  TurnV3Row,
  ClosureV3Row,
  V3SlotPhase,
  V3Mode,
  V3FocusPart,
  V3TeamKind,
  V3MemberStatus,
  V3TriggeredBy,
  V3HelpDomain,
  V3Tone,
  V3Domain,
  V3DraftSource,
  V3ClosureType,
  V3ClosureScope,
} from './types_v3';

// ──────────────────────────────────────────────────────────
// members
// ──────────────────────────────────────────────────────────

/**
 * 다음 사용할 member_id를 생성한다. format: YYYY + 4자리 (0001~9999).
 */
export async function nextMemberId(year: number = new Date().getFullYear()): Promise<string> {
  const prefix = String(year);
  const r = await db.execute({
    sql: `SELECT member_id FROM members
          WHERE member_id LIKE ? ORDER BY member_id DESC LIMIT 1`,
    args: [`${prefix}%`],
  });
  if (r.rows.length === 0) return `${prefix}0001`;
  const last = String(r.rows[0].member_id);
  const seq = Number(last.slice(4)) + 1;
  if (seq > 9999) throw new Error(`Member ID sequence exhausted for year ${year}`);
  return `${prefix}${String(seq).padStart(4, '0')}`;
}

export async function createMember(
  realName: string,
  grade: number,
  opts: { nickname?: string; status?: V3MemberStatus } = {}
): Promise<MemberRow> {
  const memberId = await nextMemberId();
  const status: V3MemberStatus = opts.status ?? 'active';
  await db.execute({
    sql: `INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [memberId, realName, opts.nickname ?? null, grade, status, now()],
  });
  return (await getMember(memberId))!;
}

export async function getMember(memberId: string): Promise<MemberRow | null> {
  const r = await db.execute({
    sql: `SELECT * FROM members WHERE member_id = ?`,
    args: [memberId],
  });
  return (r.rows[0] as unknown as MemberRow) ?? null;
}

export async function listActiveMembers(): Promise<MemberRow[]> {
  const r = await db.execute({
    sql: `SELECT * FROM members WHERE status = 'active' ORDER BY member_id`,
  });
  return r.rows as unknown as MemberRow[];
}

/** 여러 member_id를 한 번에 조회 — Map 형태로 반환해서 lookup ergonomic. */
export async function getMembersByIds(
  ids: string[]
): Promise<Map<string, MemberRow>> {
  const map = new Map<string, MemberRow>();
  if (ids.length === 0) return map;
  const placeholders = ids.map(() => '?').join(',');
  const r = await db.execute({
    sql: `SELECT * FROM members WHERE member_id IN (${placeholders})`,
    args: ids,
  });
  for (const row of r.rows as unknown as MemberRow[]) {
    map.set(row.member_id, row);
  }
  return map;
}

export async function activateMember(memberId: string): Promise<void> {
  await db.execute({
    sql: `UPDATE members SET status = 'active' WHERE member_id = ?`,
    args: [memberId],
  });
}

// ──────────────────────────────────────────────────────────
// work_session
// ──────────────────────────────────────────────────────────

export interface CreateWorkSessionInput {
  id: string;
  mode: V3Mode;
  focusPart: V3FocusPart | null;
  teamKind: V3TeamKind;
  topic: string;
}

export async function createWorkSession(input: CreateWorkSessionInput): Promise<WorkSessionRow> {
  const ts = now();
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, status, current_phase, started_at, last_updated)
          VALUES (?, ?, ?, ?, ?, 'in_progress', 'intro', ?, ?)`,
    args: [input.id, input.mode, input.focusPart, input.teamKind, input.topic, ts, ts],
  });
  return (await getWorkSession(input.id))!;
}

export async function getWorkSession(id: string): Promise<WorkSessionRow | null> {
  const r = await db.execute({
    sql: `SELECT * FROM work_session WHERE id = ?`,
    args: [id],
  });
  return (r.rows[0] as unknown as WorkSessionRow) ?? null;
}

export async function touchWorkSession(id: string): Promise<void> {
  await db.execute({
    sql: `UPDATE work_session SET last_updated = ? WHERE id = ?`,
    args: [now(), id],
  });
}

export async function updateWorkSessionTitle(id: string, title: string): Promise<void> {
  await db.execute({
    sql: `UPDATE work_session SET title = ?, last_updated = ? WHERE id = ?`,
    args: [title, now(), id],
  });
}

export async function completeWorkSession(id: string): Promise<void> {
  await db.execute({
    sql: `UPDATE work_session SET status = 'completed', current_phase = 'done', last_updated = ? WHERE id = ?`,
    args: [now(), id],
  });
}

// ──────────────────────────────────────────────────────────
// slot
// ──────────────────────────────────────────────────────────

export async function createSlot(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number,
  ownerMemberId: string | null
): Promise<SlotRow> {
  const r = await db.execute({
    sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
          VALUES (?, ?, ?, ?, ?) RETURNING *`,
    args: [
      workSessionId,
      phase,
      paragraphIdx,
      ownerMemberId,
      ownerMemberId === null ? 'skipped' : 'pending',
    ],
  });
  return r.rows[0] as unknown as SlotRow;
}

export async function getSlot(slotId: number): Promise<SlotRow | null> {
  const r = await db.execute({
    sql: `SELECT * FROM slot WHERE id = ?`,
    args: [slotId],
  });
  return (r.rows[0] as unknown as SlotRow) ?? null;
}

export async function findSlot(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number
): Promise<SlotRow | null> {
  const r = await db.execute({
    sql: `SELECT * FROM slot WHERE work_session_id = ? AND phase = ? AND paragraph_idx = ?`,
    args: [workSessionId, phase, paragraphIdx],
  });
  return (r.rows[0] as unknown as SlotRow) ?? null;
}

export async function listSlots(workSessionId: string): Promise<SlotRow[]> {
  const r = await db.execute({
    sql: `SELECT * FROM slot WHERE work_session_id = ? ORDER BY id`,
    args: [workSessionId],
  });
  return r.rows as unknown as SlotRow[];
}

/**
 * (work_session, phase, paragraph_idx) 슬롯을 찾아 반환. 없으면 owner로 생성.
 * Plan B의 핵심 ergonomic helper — v2 API contract 보존용.
 */
export async function findOrCreateSlot(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number,
  ownerMemberId: string | null
): Promise<SlotRow> {
  const existing = await findSlot(workSessionId, phase, paragraphIdx);
  if (existing) return existing;
  return createSlot(workSessionId, phase, paragraphIdx, ownerMemberId);
}

/** v2 좌표 기반 — 해당 좌표의 최신 draft (없으면 null). slot이 없으면 null. */
export async function getLatestDraftAtCoord(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number
): Promise<DraftV3Row | null> {
  const slot = await findSlot(workSessionId, phase, paragraphIdx);
  if (!slot) return null;
  return getLatestDraft(slot.id);
}

/** v2 좌표 기반 — 해당 좌표의 committed draft. 없으면 null. */
export async function getCommittedDraftAtCoord(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number
): Promise<DraftV3Row | null> {
  const slot = await findSlot(workSessionId, phase, paragraphIdx);
  if (!slot || slot.committed_draft_id == null) return null;
  const r = await db.execute({
    sql: `SELECT * FROM draft WHERE id = ?`,
    args: [slot.committed_draft_id],
  });
  return (r.rows[0] as unknown as DraftV3Row) ?? null;
}

/** v2 본론 helper — 본론 committed 문단들을 paragraph_idx 오름차순으로 반환. */
export async function getCommittedBodyParagraphs(workSessionId: string): Promise<DraftV3Row[]> {
  const r = await db.execute({
    sql: `SELECT d.* FROM slot s
          JOIN draft d ON d.id = s.committed_draft_id
          WHERE s.work_session_id = ? AND s.phase = 'body' AND s.status = 'committed'
          ORDER BY s.paragraph_idx ASC`,
    args: [workSessionId],
  });
  return r.rows as unknown as DraftV3Row[];
}

/** work_session의 모든 turn을 시간순으로 반환. slot의 (phase, paragraph_idx)도 함께. */
export async function listAllTurnsForSession(
  workSessionId: string
): Promise<Array<TurnV3Row & { phase: V3SlotPhase; paragraph_idx: number }>> {
  const r = await db.execute({
    sql: `SELECT t.*, s.phase AS slot_phase, s.paragraph_idx AS slot_paragraph_idx
          FROM turn t JOIN slot s ON s.id = t.slot_id
          WHERE s.work_session_id = ?
          ORDER BY t.idx_in_session`,
    args: [workSessionId],
  });
  return r.rows.map((row) => ({
    ...(row as unknown as TurnV3Row),
    phase: row.slot_phase as V3SlotPhase,
    paragraph_idx: row.slot_paragraph_idx as number,
  }));
}

/** help 카드 사용 횟수 — student turn 중 triggered_by='help'. paragraphIdx=null이면 phase 전체. */
export async function getHelpCount(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number | null
): Promise<number> {
  const baseSql = `SELECT COUNT(*) AS cnt FROM turn t JOIN slot s ON s.id = t.slot_id
                   WHERE s.work_session_id = ? AND s.phase = ?
                     AND t.role = 'student' AND t.triggered_by = 'help'`;
  const r =
    paragraphIdx === null
      ? await db.execute({ sql: baseSql, args: [workSessionId, phase] })
      : await db.execute({
          sql: baseSql + ' AND s.paragraph_idx = ?',
          args: [workSessionId, phase, paragraphIdx],
        });
  return Number(r.rows[0].cnt);
}

/** 자기수정 횟수 — draft.source='student_revise'. */
export async function getRevisionCount(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number | null
): Promise<number> {
  const baseSql = `SELECT COUNT(*) AS cnt FROM draft d JOIN slot s ON s.id = d.slot_id
                   WHERE s.work_session_id = ? AND s.phase = ? AND d.source = 'student_revise'`;
  const r =
    paragraphIdx === null
      ? await db.execute({ sql: baseSql, args: [workSessionId, phase] })
      : await db.execute({
          sql: baseSql + ' AND s.paragraph_idx = ?',
          args: [workSessionId, phase, paragraphIdx],
        });
  return Number(r.rows[0].cnt);
}

/** 가장 최근 assistant turn with signals_json (= v2 calibration role). 없으면 null. */
export async function getLatestSignalsTurn(workSessionId: string): Promise<TurnV3Row | null> {
  const r = await db.execute({
    sql: `SELECT t.* FROM turn t JOIN slot s ON s.id = t.slot_id
          WHERE s.work_session_id = ? AND t.role = 'assistant' AND t.signals_json IS NOT NULL
          ORDER BY t.idx_in_session DESC LIMIT 1`,
    args: [workSessionId],
  });
  return (r.rows[0] as unknown as TurnV3Row) ?? null;
}

/** 모든 committed draft을 phase별로 합쳐 반환 (closure 입력용). */
export async function getCommittedDraftsAll(
  workSessionId: string
): Promise<{ intro: string; body: string; conclusion: string; title?: string }> {
  const intro = await getCommittedDraftAtCoord(workSessionId, 'intro', 0);
  const conclusion = await getCommittedDraftAtCoord(workSessionId, 'conclusion', 0);
  const titleCommit = await getCommittedDraftAtCoord(workSessionId, 'title', 0);
  const bodyParagraphs = await getCommittedBodyParagraphs(workSessionId);

  const bodyJoined = bodyParagraphs
    .map((p, i) => `(${i + 1}문단) ${p.content}`)
    .join('\n\n');

  return {
    intro: intro?.content ?? '',
    body: bodyJoined,
    conclusion: conclusion?.content ?? '',
    title: titleCommit?.content ?? undefined,
  };
}

/**
 * 특정 회원이 owner인 committed 슬롯들의 콘텐츠 반환 (팀모드 per_member closure용).
 * phase별로 묶어 표시 — 본론은 paragraph_idx 오름차순.
 */
export async function getCommittedDraftsByOwner(
  workSessionId: string,
  memberId: string
): Promise<{ intro: string; body: string; conclusion: string; title?: string; phases: V3SlotPhase[] }> {
  const r = await db.execute({
    sql: `SELECT s.phase, s.paragraph_idx, d.content
          FROM slot s JOIN draft d ON d.id = s.committed_draft_id
          WHERE s.work_session_id = ? AND s.owner_member_id = ? AND s.status = 'committed'
          ORDER BY s.phase, s.paragraph_idx`,
    args: [workSessionId, memberId],
  });

  const result = {
    intro: '',
    body: '',
    conclusion: '',
    title: undefined as string | undefined,
    phases: [] as V3SlotPhase[],
  };

  const bodyParts: { idx: number; content: string }[] = [];
  for (const row of r.rows) {
    const phase = String(row.phase) as V3SlotPhase;
    const content = String(row.content);
    if (!result.phases.includes(phase)) result.phases.push(phase);
    if (phase === 'intro') result.intro = content;
    else if (phase === 'conclusion') result.conclusion = content;
    else if (phase === 'title') result.title = content;
    else if (phase === 'body') {
      bodyParts.push({ idx: Number(row.paragraph_idx), content });
    }
  }
  bodyParts.sort((a, b) => a.idx - b.idx);
  result.body = bodyParts.map((p, i) => `(${p.idx + 1}문단) ${p.content}`).join('\n\n');
  return result;
}

/** 회원이 owner인 본론 paragraph_idx 배열 반환 — per_member closure에 표시용. */
export async function getOwnedBodyParagraphIdxs(
  workSessionId: string,
  memberId: string
): Promise<number[]> {
  const r = await db.execute({
    sql: `SELECT paragraph_idx FROM slot
          WHERE work_session_id = ? AND owner_member_id = ? AND phase = 'body' AND status = 'committed'
          ORDER BY paragraph_idx`,
    args: [workSessionId, memberId],
  });
  return r.rows.map((row) => Number(row.paragraph_idx));
}

/** 본론에서 AI 반박 + 학생 응답을 페어로 추출 (closure prompt용). */
export async function getBodyRebuttalsText(workSessionId: string): Promise<string> {
  const turns = await listAllTurnsForSession(workSessionId);
  const bodyTurns = turns.filter((t) => t.phase === 'body');

  const lines: string[] = [];
  for (let i = 0; i < bodyTurns.length; i++) {
    const t = bodyTurns[i];
    if (t.role === 'assistant' && (t.tone === 'annoying' || t.domain === 'writing')) {
      const paraTag =
        typeof t.paragraph_idx === 'number' ? `[본론 ${t.paragraph_idx + 1}문단] ` : '';
      lines.push(`${paraTag}[AI 반박] ${t.content}`);
      const next = bodyTurns[i + 1];
      if (next && next.role === 'student') {
        lines.push(`${paraTag}[학생 응답] ${next.content.slice(0, 200)}`);
      }
      lines.push('');
    }
  }
  return lines.join('\n').trim();
}

export async function startSlotTimer(slotId: number): Promise<void> {
  await db.execute({
    sql: `UPDATE slot SET status = 'active', timer_started_at = ? WHERE id = ?`,
    args: [now(), slotId],
  });
}

export async function submitSlot(slotId: number, timeUsedSec: number): Promise<void> {
  const overrun = Math.max(0, timeUsedSec - 420);
  await db.execute({
    sql: `UPDATE slot SET status = 'submitted', time_used_sec = ?, overrun_sec = ? WHERE id = ?`,
    args: [timeUsedSec, overrun, slotId],
  });
}

export async function commitSlot(slotId: number, draftId: number): Promise<void> {
  // commit 시 타이머 누적 — timer_started_at이 있으면 elapsed 누적 후 null로
  const slot = await getSlot(slotId);
  if (!slot) throw new Error('commitSlot: slot not found');

  let timeUsedSec = slot.time_used_sec ?? 0;
  if (slot.timer_started_at) {
    const elapsed = Math.max(
      0,
      Math.floor((Date.now() - new Date(slot.timer_started_at).getTime()) / 1000)
    );
    timeUsedSec += elapsed;
  }
  const budget = slot.phase === 'title' ? null : 420;
  const overrunSec = budget !== null ? Math.max(0, timeUsedSec - budget) : 0;

  await db.execute({
    sql: `UPDATE slot SET status = 'committed', committed_draft_id = ?, committed_at = ?,
                          timer_started_at = NULL, time_used_sec = ?, overrun_sec = ?
          WHERE id = ?`,
    args: [draftId, now(), timeUsedSec, overrunSec, slotId],
  });
}

export async function uncommitSlot(slotId: number): Promise<void> {
  await db.execute({
    sql: `UPDATE slot SET status = 'pending', committed_draft_id = NULL, committed_at = NULL,
                          timer_started_at = NULL, time_used_sec = NULL, overrun_sec = NULL
          WHERE id = ?`,
    args: [slotId],
  });
}

// ──────────────────────────────────────────────────────────
// draft
// ──────────────────────────────────────────────────────────

export async function insertDraft(
  slotId: number,
  content: string,
  contentHash: string,
  source: V3DraftSource,
  precedingTurnId: number | null = null
): Promise<DraftV3Row> {
  const r = await db.execute({
    sql: `INSERT INTO draft(slot_id, content, content_hash, source, preceding_turn_id, timestamp)
          VALUES (?, ?, ?, ?, ?, ?) RETURNING *`,
    args: [slotId, content, contentHash, source, precedingTurnId, now()],
  });
  return r.rows[0] as unknown as DraftV3Row;
}

export async function getLatestDraft(slotId: number): Promise<DraftV3Row | null> {
  const r = await db.execute({
    sql: `SELECT * FROM draft WHERE slot_id = ? ORDER BY id DESC LIMIT 1`,
    args: [slotId],
  });
  return (r.rows[0] as unknown as DraftV3Row) ?? null;
}

export async function listDrafts(slotId: number): Promise<DraftV3Row[]> {
  const r = await db.execute({
    sql: `SELECT * FROM draft WHERE slot_id = ? ORDER BY id`,
    args: [slotId],
  });
  return r.rows as unknown as DraftV3Row[];
}

// ──────────────────────────────────────────────────────────
// turn
// ──────────────────────────────────────────────────────────

export interface InsertStudentTurnInput {
  slotId: number;
  idxInSession: number;
  content: string;
  triggeredBy: V3TriggeredBy;
  helpDomain?: V3HelpDomain;
  relatedDraftId?: number | null;
  respondsToTurnId?: number | null;
}

export async function insertStudentTurn(input: InsertStudentTurnInput): Promise<TurnV3Row> {
  const r = await db.execute({
    sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by,
                           help_domain, related_draft_id, responds_to_turn_id, timestamp)
          VALUES (?, ?, 'student', ?, ?, ?, ?, ?, ?) RETURNING *`,
    args: [
      input.slotId,
      input.idxInSession,
      input.content,
      input.triggeredBy,
      input.helpDomain ?? null,
      input.relatedDraftId ?? null,
      input.respondsToTurnId ?? null,
      now(),
    ],
  });
  return r.rows[0] as unknown as TurnV3Row;
}

export interface InsertAssistantTurnInput {
  slotId: number;
  idxInSession: number;
  content: string;
  triggeredBy: V3TriggeredBy;
  relatedDraftId?: number | null;
  tone: V3Tone;
  domain: V3Domain;
  signalsJson?: string;
  curriculumSignalsJson?: string;
  weakestViolationLabel?: string;
}

export async function insertAssistantTurn(input: InsertAssistantTurnInput): Promise<TurnV3Row> {
  const r = await db.execute({
    sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, related_draft_id,
                           tone, domain, signals_json, curriculum_signals_json,
                           weakest_violation_label, timestamp)
          VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    args: [
      input.slotId,
      input.idxInSession,
      input.content,
      input.triggeredBy,
      input.relatedDraftId ?? null,
      input.tone,
      input.domain,
      input.signalsJson ?? null,
      input.curriculumSignalsJson ?? null,
      input.weakestViolationLabel ?? null,
      now(),
    ],
  });
  return r.rows[0] as unknown as TurnV3Row;
}

export async function listTurns(slotId: number): Promise<TurnV3Row[]> {
  const r = await db.execute({
    sql: `SELECT * FROM turn WHERE slot_id = ? ORDER BY idx_in_session`,
    args: [slotId],
  });
  return r.rows as unknown as TurnV3Row[];
}

/** 슬롯 내 가장 최근 assistant turn id. 없으면 null. */
export async function getLatestAssistantTurnInSlot(slotId: number): Promise<number | null> {
  const r = await db.execute({
    sql: `SELECT id FROM turn WHERE slot_id = ? AND role = 'assistant'
          ORDER BY idx_in_session DESC LIMIT 1`,
    args: [slotId],
  });
  if (r.rows.length === 0) return null;
  return Number(r.rows[0].id);
}

export async function nextTurnIdx(workSessionId: string): Promise<number> {
  const r = await db.execute({
    sql: `SELECT COALESCE(MAX(t.idx_in_session), -1) AS max_idx
          FROM turn t JOIN slot s ON s.id = t.slot_id
          WHERE s.work_session_id = ?`,
    args: [workSessionId],
  });
  return Number(r.rows[0].max_idx) + 1;
}

// ──────────────────────────────────────────────────────────
// closure
// ──────────────────────────────────────────────────────────

export interface InsertClosureInput {
  workSessionId: string;
  scope: V3ClosureScope;
  memberId: string | null;
  closureType: V3ClosureType;
  persuasionPct: number;
  agentMessage: string;
  rationaleJson: string;
}

export async function insertClosure(input: InsertClosureInput): Promise<ClosureV3Row> {
  const r = await db.execute({
    sql: `INSERT INTO closure(work_session_id, scope, member_id, closure_type,
                              persuasion_pct, agent_message, rationale_json, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    args: [
      input.workSessionId,
      input.scope,
      input.memberId,
      input.closureType,
      input.persuasionPct,
      input.agentMessage,
      input.rationaleJson,
      now(),
    ],
  });
  return r.rows[0] as unknown as ClosureV3Row;
}

export async function listClosures(workSessionId: string): Promise<ClosureV3Row[]> {
  const r = await db.execute({
    sql: `SELECT * FROM closure WHERE work_session_id = ? ORDER BY id`,
    args: [workSessionId],
  });
  return r.rows as unknown as ClosureV3Row[];
}
