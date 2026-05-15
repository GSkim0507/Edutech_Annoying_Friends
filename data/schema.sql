-- ──────────────────────────────────────────────────────────
-- Annoying Classmate v3 schema (2026-05-11)
-- spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md
-- 변경(v2 → v3):
--   * sessions → work_session (+mode/focus_part/team_kind/title)
--   * draft_revisions → draft (slot_id FK)
--   * turns → turn (slot_id FK + signals_json·curriculum_signals_json·weakest_violation_label 흡수)
--   * calibrations 테이블 제거 (turn에 흡수)
--   * phase_paragraph_commits 제거 (slot에 흡수)
--   * closures → closure (scope/member_id 추가)
--   * NEW: members, slot
-- SQLite는 ENUM이 없어 TEXT + CHECK로 표현
-- ──────────────────────────────────────────────────────────

-- 회원 마스터
CREATE TABLE IF NOT EXISTS members (
  member_id TEXT PRIMARY KEY,                       -- YYYY + 4자리 시퀀스, 예: '20260015'
  real_name TEXT NOT NULL,
  nickname TEXT,
  grade INTEGER NOT NULL,
  status TEXT NOT NULL,                             -- active | pending | archived
  rank_opt_in INTEGER NOT NULL DEFAULT 0,           -- 0: 랭킹 비공개, 1: 공개
  created_at TEXT NOT NULL,
  CHECK (status IN ('active', 'pending', 'archived')),
  CHECK (length(member_id) = 8),
  CHECK (rank_opt_in IN (0, 1))
);

-- 한 편의 글 (개인/팀 통합)
CREATE TABLE IF NOT EXISTS work_session (
  id TEXT PRIMARY KEY,                              -- JSON session.id 그대로 (C3)
  mode TEXT NOT NULL,                               -- full | focused
  focus_part TEXT,                                  -- intro | body | conclusion (focused일 때만)
  team_kind TEXT NOT NULL,                          -- solo | team
  topic TEXT NOT NULL,
  title TEXT,                                       -- title 슬롯 commit 시 갱신
  status TEXT NOT NULL,                             -- in_progress | completed
  current_phase TEXT,                               -- intro | body | conclusion | title | done
  started_at TEXT NOT NULL,
  last_updated TEXT NOT NULL,
  CHECK (mode IN ('full', 'focused')),
  CHECK (focus_part IS NULL OR focus_part IN ('intro', 'body', 'conclusion')),
  CHECK (team_kind IN ('solo', 'team')),
  CHECK (status IN ('in_progress', 'completed')),
  CHECK (current_phase IS NULL OR current_phase IN ('intro', 'body', 'conclusion', 'title', 'done')),
  CHECK ((mode = 'full' AND focus_part IS NULL) OR (mode = 'focused' AND focus_part IS NOT NULL))
);

-- (phase, paragraph_idx) 단위 슬롯
CREATE TABLE IF NOT EXISTS slot (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_session_id TEXT NOT NULL,
  phase TEXT NOT NULL,                              -- intro | body | conclusion | title
  paragraph_idx INTEGER NOT NULL,                   -- intro/conclusion/title=0
  owner_member_id TEXT,                             -- NULL = skipped
  timer_started_at TEXT,                            -- C4 정본
  time_used_sec INTEGER,                            -- submit 시 갱신
  overrun_sec INTEGER,                              -- max(0, time_used_sec - 420)
  status TEXT NOT NULL,                             -- pending | active | submitted | committed | skipped
  committed_draft_id INTEGER,
  committed_at TEXT,
  UNIQUE (work_session_id, phase, paragraph_idx),
  CHECK (phase IN ('intro', 'body', 'conclusion', 'title')),
  CHECK (status IN ('pending', 'active', 'submitted', 'committed', 'skipped')),
  FOREIGN KEY (work_session_id) REFERENCES work_session(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_member_id) REFERENCES members(member_id)
);

CREATE INDEX IF NOT EXISTS idx_slot_owner ON slot(owner_member_id);
CREATE INDEX IF NOT EXISTS idx_slot_session ON slot(work_session_id);

-- C5: committed 슬롯의 owner_member_id 변경 금지
CREATE TRIGGER IF NOT EXISTS trg_slot_owner_immutable
BEFORE UPDATE OF owner_member_id ON slot
FOR EACH ROW
WHEN OLD.status = 'committed' AND OLD.owner_member_id IS NOT NULL
     AND (NEW.owner_member_id IS NULL OR NEW.owner_member_id <> OLD.owner_member_id)
BEGIN
  SELECT RAISE(ABORT, 'C5: owner_member_id immutable after slot committed');
END;

-- 원고 모든 버전
CREATE TABLE IF NOT EXISTS draft (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_id INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source TEXT NOT NULL,                             -- student_write | student_revise | committed | regress_uncommit
  preceding_turn_id INTEGER,                        -- turn 참조 (있으면)
  timestamp TEXT NOT NULL,
  CHECK (source IN ('student_write', 'student_revise', 'committed', 'regress_uncommit')),
  FOREIGN KEY (slot_id) REFERENCES slot(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_draft_slot ON draft(slot_id, timestamp);

-- 대화 턴 (calibration 흡수)
CREATE TABLE IF NOT EXISTS turn (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slot_id INTEGER NOT NULL,
  idx_in_session INTEGER NOT NULL,
  role TEXT NOT NULL,                               -- student | assistant
  content TEXT NOT NULL,
  triggered_by TEXT NOT NULL,                       -- submit | help
  help_domain TEXT,                                 -- idea | writing | both (학생 turn에서만)
  related_draft_id INTEGER,
  tone TEXT,                                        -- assistant: less-annoying | annoying
  domain TEXT,                                      -- assistant: idea | writing
  signals_json TEXT,                                -- assistant: 5평가요소
  curriculum_signals_json TEXT,                     -- assistant: 교육과정 신호
  weakest_violation_label TEXT,                     -- assistant: 가장 약한 평가요소
  responds_to_turn_id INTEGER,                      -- 직전 assistant challenge에 응답하는 student turn이면 그 id (Pedagogy 2026-05-15)
  timestamp TEXT NOT NULL,
  CHECK (role IN ('student', 'assistant')),
  CHECK (triggered_by IN ('submit', 'help')),
  CHECK (help_domain IS NULL OR help_domain IN ('idea', 'writing', 'both')),
  CHECK (tone IS NULL OR tone IN ('less-annoying', 'annoying')),
  CHECK (domain IS NULL OR domain IN ('idea', 'writing')),
  FOREIGN KEY (slot_id) REFERENCES slot(id) ON DELETE CASCADE,
  FOREIGN KEY (related_draft_id) REFERENCES draft(id),
  FOREIGN KEY (responds_to_turn_id) REFERENCES turn(id)
);

CREATE INDEX IF NOT EXISTS idx_turn_slot ON turn(slot_id, idx_in_session);
CREATE INDEX IF NOT EXISTS idx_turn_responds_to ON turn(responds_to_turn_id);

-- AI 설득 결과 (개인/팀 통합)
CREATE TABLE IF NOT EXISTS closure (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  work_session_id TEXT NOT NULL,
  scope TEXT NOT NULL,                              -- individual | team_aggregate | team_per_member
  member_id TEXT,                                   -- scope에 따라 조건부
  closure_type TEXT NOT NULL,                       -- full | partial | impasse
  persuasion_pct INTEGER NOT NULL,
  agent_message TEXT NOT NULL,
  rationale_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (scope IN ('individual', 'team_aggregate', 'team_per_member')),
  CHECK (closure_type IN ('full', 'partial', 'impasse')),
  CHECK (persuasion_pct BETWEEN 0 AND 100),
  CHECK (
    (scope = 'team_aggregate' AND member_id IS NULL)
    OR (scope IN ('individual', 'team_per_member') AND member_id IS NOT NULL)
  ),
  FOREIGN KEY (work_session_id) REFERENCES work_session(id) ON DELETE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(member_id)
);

CREATE INDEX IF NOT EXISTS idx_closure_session ON closure(work_session_id);
CREATE INDEX IF NOT EXISTS idx_closure_member ON closure(member_id, scope);
