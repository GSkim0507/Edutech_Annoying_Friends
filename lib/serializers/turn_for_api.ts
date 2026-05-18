// /api/sessions/[id]의 turns 매핑을 단일 책임 pure 함수로 분리.
// 동일 row의 curriculum_signals_json·weakest_violation_label은 같은 응답의
// calibrations 배열에도 노출되지만, /result·/details 페이지는 turns에서 직접
// 읽는 기존 컨벤션이 있어 두 곳 모두에서 동일 값을 노출한다 (의도된 중복).
// 참조: docs/superpowers/specs/2026-05-18-api-turns-fields-fix-design.md

export interface TurnRowInput {
  id: number;
  slot_id: number;
  idx_in_session: number;
  role: string;
  content: string;
  triggered_by: string | null;
  help_domain: string | null;
  related_draft_id: number | null;
  signals_json: string | null;
  curriculum_signals_json: string | null;
  weakest_violation_label: string | null;
  tone: string | null;
  domain: string | null;
  timestamp: string;
}

export interface SlotMetaValue {
  phase: string;
  paragraph_idx: number;
}

export interface TurnForApi {
  id: number;
  session_id: string;
  idx: number;
  phase: string;
  paragraph_idx: number;
  role: string;
  content: string;
  triggered_by: string | null;
  help_domain: string | null;
  related_draft_id: number | null;
  calibration_id: number | null;
  tone: string | null;
  domain: string | null;
  curriculum_signals_json: string | null;
  weakest_violation_label: string | null;
  timestamp: string;
}

export function mapTurnRowForApi(
  row: Record<string, unknown>,
  slotMeta: Map<number, SlotMetaValue>,
  sessionId: string,
): TurnForApi {
  const t = row as unknown as TurnRowInput;
  const meta = slotMeta.get(Number(t.slot_id)) ?? { phase: '', paragraph_idx: 0 };
  return {
    id: t.id,
    session_id: sessionId,
    idx: t.idx_in_session,
    phase: meta.phase,
    paragraph_idx: meta.paragraph_idx,
    role: t.role,
    content: t.content,
    triggered_by: t.triggered_by,
    help_domain: t.help_domain,
    related_draft_id: t.related_draft_id,
    calibration_id: t.role === 'assistant' && t.signals_json ? t.id : null,
    tone: t.tone,
    domain: t.domain,
    curriculum_signals_json: t.curriculum_signals_json,
    weakest_violation_label: t.weakest_violation_label,
    timestamp: t.timestamp,
  };
}
