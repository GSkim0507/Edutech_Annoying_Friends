// v3 schema와 1:1 대응. v2 lib/types.ts와 공존 (Plan B에서 통합 예정).
// spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md

// ─── ENUM 리터럴 타입 ───
export type V3Phase = 'intro' | 'body' | 'conclusion' | 'title' | 'done';
export type V3SlotPhase = 'intro' | 'body' | 'conclusion' | 'title'; // slot에는 done 없음
export type V3Mode = 'full' | 'focused';
export type V3FocusPart = 'intro' | 'body' | 'conclusion';
export type V3TeamKind = 'solo' | 'team';
export type V3SessionStatus = 'in_progress' | 'completed';
export type V3SlotStatus = 'pending' | 'active' | 'submitted' | 'committed' | 'skipped';
export type V3MemberStatus = 'active' | 'pending' | 'archived';
export type V3Role = 'student' | 'assistant';
export type V3TriggeredBy = 'submit' | 'help';
export type V3HelpDomain = 'idea' | 'writing' | 'both';
export type V3Tone = 'less-annoying' | 'annoying';
export type V3Domain = 'idea' | 'writing';
export type V3DraftSource =
  | 'student_write'
  | 'student_revise'
  | 'committed'
  | 'regress_uncommit';
export type V3ClosureType = 'full' | 'partial' | 'impasse';
export type V3ClosureScope = 'individual' | 'team_aggregate' | 'team_per_member';

// ─── DB row 타입 ───
export interface MemberRow {
  member_id: string; // 8자리: YYYY + 4
  real_name: string;
  nickname: string | null;
  grade: number;
  status: V3MemberStatus;
  rank_opt_in: number; // 0 (비공개), 1 (랭킹 공개)
  created_at: string;
}

export interface WorkSessionRow {
  id: string;
  mode: V3Mode;
  focus_part: V3FocusPart | null;
  team_kind: V3TeamKind;
  topic: string;
  title: string | null;
  status: V3SessionStatus;
  current_phase: V3Phase | null;
  started_at: string;
  last_updated: string;
}

export interface SlotRow {
  id: number;
  work_session_id: string;
  phase: V3SlotPhase;
  paragraph_idx: number;
  owner_member_id: string | null;
  timer_started_at: string | null;
  time_used_sec: number | null;
  overrun_sec: number | null;
  status: V3SlotStatus;
  committed_draft_id: number | null;
  committed_at: string | null;
}

export interface DraftV3Row {
  id: number;
  slot_id: number;
  content: string;
  content_hash: string;
  source: V3DraftSource;
  preceding_turn_id: number | null;
  timestamp: string;
}

export interface TurnV3Row {
  id: number;
  slot_id: number;
  idx_in_session: number;
  role: V3Role;
  content: string;
  triggered_by: V3TriggeredBy;
  help_domain: V3HelpDomain | null;
  related_draft_id: number | null;
  tone: V3Tone | null;
  domain: V3Domain | null;
  signals_json: string | null;
  curriculum_signals_json: string | null;
  weakest_violation_label: string | null;
  responds_to_turn_id: number | null;
  timestamp: string;
}

export interface ClosureV3Row {
  id: number;
  work_session_id: string;
  scope: V3ClosureScope;
  member_id: string | null;
  closure_type: V3ClosureType;
  persuasion_pct: number;
  agent_message: string;
  rationale_json: string;
  created_at: string;
}
