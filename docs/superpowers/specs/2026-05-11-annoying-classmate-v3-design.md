# Annoying Classmate v3.0 — 시스템 설계 명세서 (Lean)

- **작성일**: 2026-05-11
- **상태**: Draft for review
- **선행 버전**: v2.0 (session JSON export 스키마)
- **범위**: 학생 앱 + 관리자 UI + 백엔드 데이터 모델
- **설계 원칙**: 학생의 글쓰기 활동을 누락 없이 저장하는 데 직접 기여하는 테이블만 둔다.

---

## 0. 무엇을 저장하는가 (요구사항 → 데이터 매핑)

| 관리 대상 | 저장 위치 |
|---|---|
| **세션** (글쓰기 시작 시 열림) | `work_session` 행 |
| **모드** (전체 vs 집중) | `work_session.mode`, `focus_part` |
| **유저 형태** (팀 vs 개인) | `work_session.team_kind` + 슬롯별 `slot.owner_member_id` |
| **주제** | `work_session.topic` |
| **제목** | `work_session.title` (title 슬롯 commit 시 갱신) |
| **학생 글 (수정 버전 각각)** | `draft` (source='student_write' 또는 'student_revise') — 모든 키 입력 단위 저장 |
| **AI 도움 (요청 유형 + AI 응답)** | `turn` (triggered_by='help', `help_domain`에 유형) |
| **AI 피드백 (제출 후 응답)** | `turn` (triggered_by='submit', role='assistant') — 5평가요소 결과(`signals_json`)와 함께 |
| **작성자** (각 슬롯) | `slot.owner_member_id` |
| **본론·결론 모든 문단** | `(phase, paragraph_idx)` 단위 `slot` |
| **회원 추적** (8자리 ID, 주차별 비교) | `members` |
| **타이머** | `slot.timer_started_at`, `time_used_sec`, `overrun_sec` |
| **AI 설득 결과** | `closure` |

학생 ↔ AI 한 쌍의 대화에서, 학생 발화 모든 버전·AI 응답 모든 응답·5평가요소 결과까지 **하나도 누락 없이** 저장되는 게 핵심 보장이다. 그 외엔 저장하지 않는다.

---

## 1. 신규 요구사항 (v2.0 → v3.0)

1. **회원 통합 관리** — 8자리 ID (`YYYY` + 4자리 시퀀스). 사전 명단 + 자동 임시 회원 하이브리드.
2. **타이머** — 문단별 7분(420초). title 슬롯 제외. 초과 시 작성 계속 가능, `+N분` 표시.
3. **집중학습 모드** — intro/body/conclusion 중 1개 파트만 훈련. AI 피드백·closure도 해당 파트 한정.
4. **팀모드** — 한 노트북에서 여러 학생이 슬롯 단위로 분담. closure는 팀 전체 + 개인별 양쪽 산출.

---

## 2. 핵심 정책 (C1~C5)

| 코드 | 정책 | 구현 위치 |
|---|---|---|
| **C1** | 슬롯 진입 시 작성자 확인 | UX-only — 이전 슬롯과 owner가 다를 때 큰 글자 확인 화면 1회. 데이터 컬럼 없음. |
| **C2** | 임포트 자동매칭 금지 | Admin UX 정책 — JSON 업로드 후 persona_name마다 교수자 명시 클릭. 잘못되면 admin에서 세션 삭제 후 재업로드. |
| **C3** | 임포트 중복 방지 | `work_session.id` UNIQUE PK (JSON의 session.id 그대로). |
| **C4** | 타이머 wall-clock 복원 | `slot.timer_started_at`이 정본. 새로고침 시 `now − timer_started_at`로 elapsed 재계산. |
| **C5** | Owner 교체 금지 (committed 후) | DB trigger: `slot.status='committed'` 후 `owner_member_id` UPDATE 거부. 교체 시 "다시 쓰기" → status='pending' + CASCADE DELETE. |

---

## 3. ERD (6개 테이블)

```mermaid
erDiagram
    members ||--o{ slot : "작성자"
    members ||--o{ closure : "team_per_member"

    work_session ||--o{ slot : "슬롯"
    work_session ||--o{ closure : "결과"

    slot ||--o{ draft : "원고 (모든 버전)"
    slot ||--o{ turn : "대화"

    draft }o--o{ turn : "draft↔turn 상호 참조"
```

### 3.1 `members` — 회원 마스터

| 컬럼 | 타입 | 제약 | 비고 |
|---|---|---|---|
| `member_id` | CHAR(8) | PK | `YYYY` + 4자리 (예: `20260015`) |
| `real_name` | VARCHAR(50) | NOT NULL | 실명 |
| `nickname` | VARCHAR(50) | NULL | 별명 |
| `grade` | SMALLINT | NOT NULL | 4/5/6 |
| `status` | ENUM | NOT NULL | `'active'` / `'pending'` / `'archived'` |
| `created_at` | TIMESTAMP | NOT NULL | |

- `status='pending'`: 명단 외 이름으로 학생 앱 진입 시 자동 생성, 관리자 검토 후 `'active'` 전환.
- 학생 화면엔 `member_id` 비노출 (게임 닉네임 표시).

### 3.2 `work_session` — 한 편의 글

| 컬럼 | 타입 | 제약 | 비고 |
|---|---|---|---|
| `id` | VARCHAR(20) | PK | JSON `session.id` 그대로 (C3) |
| `mode` | ENUM | NOT NULL | `'full'` / `'focused'` |
| `focus_part` | ENUM | NULL | `'intro'`/`'body'`/`'conclusion'` (focused일 때만) |
| `team_kind` | ENUM | NOT NULL | `'solo'` / `'team'` |
| `topic` | VARCHAR(500) | NOT NULL | 작성할 글의 주제 |
| `title` | VARCHAR(500) | NULL | title 슬롯 commit 시 갱신 |
| `status` | ENUM | NOT NULL | `'in_progress'` / `'completed'` |
| `current_phase` | ENUM | NULL | `'intro'`/`'body'`/`'conclusion'`/`'title'`/`'done'` |
| `started_at` | TIMESTAMP | NOT NULL | 주차 도출 기준 (ISO week) |
| `last_updated` | TIMESTAMP | NOT NULL | |
| | | CHECK | `(mode='full' AND focus_part IS NULL) OR (mode='focused' AND focus_part IS NOT NULL)` |

- 주차 비교: `EXTRACT(YEAR FROM started_at)` + `EXTRACT(WEEK FROM started_at)`로 자동 도출.
- 팀 명단: `SELECT DISTINCT owner_member_id FROM slot WHERE work_session_id=?`.

### 3.3 `slot` — `(phase, paragraph_idx)` 단위 작성 슬롯

| 컬럼 | 타입 | 제약 | 비고 |
|---|---|---|---|
| `id` | SERIAL | PK | |
| `work_session_id` | VARCHAR(20) | FK work_session ON DELETE CASCADE | |
| `phase` | ENUM | NOT NULL | `'intro'`/`'body'`/`'conclusion'`/`'title'` |
| `paragraph_idx` | SMALLINT | NOT NULL | intro/conclusion/title=0 |
| `owner_member_id` | CHAR(8) | FK members NULL | NULL = skipped (집중모드 미사용 슬롯, 팀 패스) |
| `timer_started_at` | TIMESTAMP | NULL | C4 정본. active 진입 시 기록 |
| `time_used_sec` | INTEGER | NULL | submit 시 갱신 (= NOW − timer_started_at) |
| `overrun_sec` | INTEGER | NULL | submit 시 = max(0, time_used_sec − 420) |
| `status` | ENUM | NOT NULL | `'pending'`/`'active'`/`'submitted'`/`'committed'`/`'skipped'` |
| `committed_draft_id` | INTEGER | FK draft NULL | |
| `committed_at` | TIMESTAMP | NULL | |
| | | UNIQUE (work_session_id, phase, paragraph_idx) | |
| | | TRIGGER (C5) | `status='committed'` 후 owner_member_id UPDATE 거부 |

- title 슬롯은 `time_budget_sec` 컬럼 없이도 application 로직에서 타이머 미적용 (phase='title' 체크).

### 3.4 `draft` — 원고 모든 버전

| 컬럼 | 타입 | 제약 | 비고 |
|---|---|---|---|
| `id` | SERIAL | PK | |
| `slot_id` | INTEGER | FK slot ON DELETE CASCADE | |
| `content` | TEXT | NOT NULL | |
| `content_hash` | CHAR(16) | NOT NULL | 변경 감지·dedup |
| `source` | ENUM | NOT NULL | `'student_write'`/`'student_revise'`/`'committed'` |
| `preceding_turn_id` | INTEGER | FK turn NULL | 이 draft 작성을 유발한 AI 발화 (있으면) |
| `timestamp` | TIMESTAMP | NOT NULL | |

- 학생이 키 입력 단위로 만든 모든 버전 저장. 수정·재작성 누락 없음.

### 3.5 `turn` — 대화 (학생·AI 통합, calibration 흡수)

| 컬럼 | 타입 | 제약 | 비고 |
|---|---|---|---|
| `id` | SERIAL | PK | |
| `slot_id` | INTEGER | FK slot ON DELETE CASCADE | |
| `idx_in_session` | INTEGER | NOT NULL | 세션 내 순서 |
| `role` | ENUM | NOT NULL | `'student'`/`'assistant'` |
| `content` | TEXT | NOT NULL | |
| `triggered_by` | VARCHAR(20) | NOT NULL | `'submit'`/`'help'` |
| `help_domain` | VARCHAR(20) | NULL | 학생 turn에서: 요청 유형 |
| `related_draft_id` | INTEGER | FK draft NULL | 이 turn이 참조한 학생 draft |
| `tone` | ENUM | NULL | assistant: `'less-annoying'`/`'annoying'` |
| `domain` | ENUM | NULL | assistant: `'writing'`/`'idea'` |
| `signals_json` | JSONB | NULL | **assistant**: 5평가요소 + 행동 신호 |
| `curriculum_signals_json` | JSONB | NULL | **assistant**: 교육과정 신호 |
| `weakest_violation_label` | VARCHAR(50) | NULL | **assistant**: 가장 약한 평가요소 |
| `timestamp` | TIMESTAMP | NOT NULL | |

- 기존 v2.0의 `calibration` 테이블을 흡수 — assistant turn마다 1:1 매핑이어서 별도 분리 불필요.
- 학생 turn에선 assistant 전용 컬럼은 NULL (single-table inheritance).

### 3.6 `closure` — AI 설득 결과

| 컬럼 | 타입 | 제약 | 비고 |
|---|---|---|---|
| `id` | SERIAL | PK | |
| `work_session_id` | VARCHAR(20) | FK work_session ON DELETE CASCADE | |
| `scope` | ENUM | NOT NULL | `'individual'`/`'team_aggregate'`/`'team_per_member'` |
| `member_id` | CHAR(8) | FK members NULL | |
| `closure_type` | ENUM | NOT NULL | `'full'`/`'partial'`/`'impasse'` |
| `persuasion_pct` | SMALLINT | NOT NULL | 0–100 |
| `agent_message` | TEXT | NOT NULL | |
| `rationale_json` | JSONB | NOT NULL | structure/content/feedback 평가 |
| `created_at` | TIMESTAMP | NOT NULL | |
| | | CHECK | `(scope='team_aggregate' AND member_id IS NULL) OR (scope IN ('individual','team_per_member') AND member_id IS NOT NULL)` |

---

## 4. 모드 통합 — Slot Ownership 패턴

| UI 모드 | `work_session` | slot 배치 |
|---|---|---|
| 전체 × 혼자 | mode=full, team_kind=solo | 모든 slot owner = 동일 학생 |
| 집중(본론) × 혼자 | mode=focused, focus_part=body, team_kind=solo | body slot만 owner, 나머지 skipped |
| 전체 × 팀 (OREO) | mode=full, team_kind=team | intro/body/conclusion 슬롯 owner 다름 |
| 집중(본론) × 팀 (1·2·3 분담) | mode=focused, focus_part=body, team_kind=team | body/0·1·2 owner 다름, 나머지 skipped |

**박재현의 누적 활동 조회**:
```sql
SELECT s.*, d.content, t.signals_json
FROM slot s
LEFT JOIN draft d ON d.id = s.committed_draft_id
LEFT JOIN turn t ON t.slot_id = s.id AND t.role = 'assistant' AND t.triggered_by = 'submit'
WHERE s.owner_member_id = '20260015'
ORDER BY s.id;
```

**주차별 비교** (W19 vs W18):
```sql
SELECT EXTRACT(WEEK FROM ws.started_at) AS week,
       AVG((t.signals_json->>'claim_clarity')::FLOAT) AS avg_claim
FROM work_session ws
JOIN slot s ON s.work_session_id = ws.id
JOIN turn t ON t.slot_id = s.id AND t.role='assistant'
WHERE s.owner_member_id = '20260015'
  AND EXTRACT(YEAR FROM ws.started_at) = 2026
  AND EXTRACT(WEEK FROM ws.started_at) IN (18, 19)
GROUP BY week;
```

---

## 5. Closure 정책

- **개인 (solo)**: `closure` 1행, `scope='individual'`, `member_id=`학생. 기존 v2.0 로직 그대로.
- **팀 (team)**: 동시 산출
  1. `scope='team_aggregate'` (1행, member_id=NULL) — 채워진 모든 슬롯 종합
  2. `scope='team_per_member'` (N행) — 팀원별 owner 슬롯만 평가
- **집중모드**: `focus_part` 슬롯만 평가. 해당 part의 5평가요소 신호만 적용.

---

## 6. Timer 정책

```
slot.status: pending
  ↓ (작성자 확인, C1 — UX만)
slot.status: active
  ↓ slot.timer_started_at = NOW()
  ↓
  [7분 경과] → 클라이언트에서 비교: NOW() − timer_started_at >= 420
              → UI "+N분 ⏰" 표시 (DB 이벤트 없음)
  ↓ (학생 submit)
slot.status: submitted
  ↓ slot.time_used_sec = NOW() − timer_started_at
  ↓ slot.overrun_sec = max(0, time_used_sec − 420)
  ↓ (commit)
slot.status: committed   ← 이후 owner_member_id immutable (C5)
```

**새로고침 복원** (C4): active 슬롯이면 `slot.timer_started_at`에서 elapsed 재계산.

---

## 7. 학생 앱 UX 흐름

```
[1] 로비   "오늘 뭐 연습할 거야?"
    [ 전체 글쓰기 ]   [ 골라서 연습 ]                ← mode

[2] (집중) "어디 연습할 거야?"
    [ 서론 ]  [ 본론 ]  [ 결론 ]                    ← focus_part

[3] "이 글은 누가 쓸 거야?"
    [ 혼자 😊 ]    [ 친구들이랑 👥 ]                ← team_kind

[4-a 혼자] "이름이 뭐야?"
    → active 회원 자동완성 드롭다운
    → 명단 외 이름 → status='pending'으로 자동 생성

[4-b 팀]   "오늘 같이 쓸 친구 다 골라줘!"
    → 다중 선택 (active + 즉시 pending 생성 가능)
    "어디 어디 맡을 거야?"
    → 슬롯 박스에 이름 카드 드래그
        서론 → [박재현]  본론1 → [김민지]
        본론2 → [이준영]  본론3 → 패스 ✗
        결론 → 패스 ✗   제목 → [박재현]

[5] 주제 입력 → 작성 시작
    슬롯 진입 시 (C1):
      이전 슬롯과 owner 다르면:
        "지금은 김민지 차례야! 🪄  [시작하기]"
        → slot.status='active', timer_started_at=NOW()
      같으면 자동 패스

[6] 작성 중 — 이벤트 기반 저장 (auto-save 폐기)
    "같이 고민해줘" 클릭 → draft 저장 + turn(triggered_by='help', help_domain) + assistant turn
    "친구 설득하기" 클릭 → draft 저장 + turn(triggered_by='submit') + assistant turn (signals_json 포함)
    "다음으로" 클릭 → draft 저장 (다음 슬롯 진입 직전 현 슬롯 마지막 상태 보존)
    그 외 키 입력만으로는 저장하지 않음

[7] 슬롯 commit → 다음 슬롯 또는 closure
```

**저장 정책**: v3부터 debounced auto-save 폐기. 위 3개 이벤트(help / submit / next)에서만 `draft` 행 추가. 결과적으로 draft 행이 "학생의 의도적 상태 변경"을 의미하며, 키 입력 단위 noise가 제거됨.

**"다시 쓰기" 흐름 (C5)**:
- committed 슬롯에서 "다시 쓰기" 버튼
- 경고: "박재현이 쓴 본론1 기록은 다 사라져. 진짜 다시 쓸 거야?"
- 확정 시: slot.status='pending', drafts/turns CASCADE DELETE

---

## 8. JSON v3.0 스키마

```json
{
  "schema_version": "3.0",
  "exported_at": "2026-05-09T08:09:55.000Z",

  "session": {
    "id": "_YqsDZGXS7j5",
    "mode": "focused",
    "focus_part": "body",
    "team_kind": "team",
    "team_members": ["박재현", "김민지", "이준영"],
    "topic": "피부색이나 겉모습 등으로 첫 인상을 빠르게 정할수록 좋다.",
    "title": "피부나 겉모습으로 첫 인상을 정하지 말자!",
    "grade": 6,
    "started_at": "2026-05-09T08:04:00.470Z",
    "last_updated": "2026-05-09T08:09:54.949Z",
    "status": "completed",
    "current_phase": "done"
  },

  "slots": [
    {
      "phase": "body", "paragraph_idx": 0,
      "owner_persona_name": "박재현",
      "timer_started_at": "2026-05-09T08:04:58.000Z",
      "time_used_sec": 248, "overrun_sec": 0,
      "status": "committed",
      "committed_at": "2026-05-09T08:07:56.419Z"
    },
    {
      "phase": "intro", "paragraph_idx": 0,
      "owner_persona_name": null,
      "status": "skipped"
    }
  ],

  "drafts": [/* slot_ref = phase+paragraph_idx, 모든 수정 버전 포함 */],

  "turns": [
    {"idx":0,"slot_ref":{"phase":"body","paragraph_idx":0},
     "role":"student","content":"...","triggered_by":"submit","timestamp":"..."},
    {"idx":1,"slot_ref":{"phase":"body","paragraph_idx":0},
     "role":"assistant","content":"...","triggered_by":"submit",
     "tone":"annoying","domain":"writing",
     "signals_json":{"claim_clarity":0.7,...},
     "curriculum_signals_json":{...},
     "weakest_violation_label":"표현 적절성",
     "timestamp":"..."}
  ],

  "closures": [
    {"scope":"team_aggregate","closure_type":"partial","persuasion_pct":58,"agent_message":"...","rationale":{...}},
    {"scope":"team_per_member","member_persona_name":"박재현","closure_type":"partial","persuasion_pct":62,...}
  ]
}
```

### v2.0 → v3.0 변경점

| 영역 | 변경 |
|---|---|
| `schema_version` | `"2.0"` → `"3.0"` |
| `session.mode` / `focus_part` / `team_kind` / `team_members` | 신규 |
| `slots` | 신규 — 명시적 slot 배열 (owner, timer 포함) |
| `phase_commits` | 삭제 (slots에 흡수) |
| `calibrations` | 삭제 (turns에 흡수 — signals_json 등 컬럼으로) |
| `closure` 단수 | `closures` 배열 |

---

## 9. Admin UI

```
1. JSON 업로드 (드래그)
2. 시스템 파싱:
   - session.id 중복이면 차단 (C3)
   - persona_name 추출 → 회원 후보 표시 (자동매칭 X)
3. 교수자 매칭 화면:
   ┌──────────────────────────────────────┐
   │ 박재현 → ◉ 20260015 (6학년 B반)     │
   │           ○ 20260042 (5학년 A반)     │
   │           ○ 새 회원 등록              │
   │ 김민지 → ◉ 20260023                 │
   │ [확인하여 저장]                        │
   └──────────────────────────────────────┘
4. 확인 시: work_session/slot/draft/turn/closure 일괄 INSERT
   slot.owner_member_id = 매칭된 회원
5. 잘못 매칭됐을 때: 세션 삭제 후 재업로드
```

### 9.1 Danger Zone (위험 작업)

관리자 페이지 별도 탭. 두 작업 모두 **추가 비밀번호 확인** 후에만 실행:

```
┌──────────────────────────────────────────────┐
│  ⚠ 위험 작업                                  │
├──────────────────────────────────────────────┤
│                                              │
│  ▸ 선택 세션 삭제                            │
│    세션 목록에서 선택 → [삭제]               │
│    → 비밀번호 입력 모달                       │
│    → 확정 시 work_session CASCADE DELETE     │
│      (해당 슬롯·draft·turn·closure 모두 삭제)│
│                                              │
│  ▸ 전체 세션 데이터 일괄 삭제                │
│    모든 work_session 및 하위 데이터 삭제      │
│    (members는 보존 — 회원 명단은 자산이므로)  │
│    → 비밀번호 입력 모달                       │
│    → 확정 시 work_session 전체 CASCADE DELETE│
└──────────────────────────────────────────────┘
```

**비밀번호 확인 모달**:
```
┌────────────────────────────────────┐
│  ⚠ 이 작업은 되돌릴 수 없어.        │
│                                    │
│  비밀번호: [____________]           │
│                                    │
│         [취소]      [실행]          │
└────────────────────────────────────┘
```

- V1 비밀번호: 환경 변수 `ADMIN_DANGER_PASSWORD` (기본값 `kks0507`)
- 비밀번호 검증 실패 시 작업 미실행, 토스트 알림
- 실행 성공 시: 삭제된 행 수 표시 ("작업 12건 + 슬롯 84건 + draft 421건 + ... 삭제 완료")
- 작업 로그는 별도 테이블 없이 백엔드 stdout/파일 로그에만 기록 (감사 인프라 미도입)

**구현 메모**:
- 1차 비밀번호 = admin 페이지 로그인. 이는 그것 위의 2차 검증.
- "전체 삭제" 버튼은 빨간 배경 + "정말로?" 1초 hold 클릭 등 추가 의도 확인 권장.
- members 포함 전체 삭제는 V1 범위 외 (필요해지면 OQ로 다시 결정).

---

## 10. 교수자 대시보드

회원 클릭 → 주차별 활동 (started_at의 ISO week로 그루핑).

```
박재현 (20260015) · 6학년 B반
─────────────────────────────────
주차별 활동 (2026-W19 vs W18)
  5평가요소 평균 변화 (delta) — turn.signals_json에서 집계
  자기수정 횟수 — draft (source='student_revise') count
  help 요청 횟수 — turn (triggered_by='help') count
  설득률 — closure.persuasion_pct (전체모드 세션만)
  tone 분포 — turn.tone 빈도

팀 활동: team_kind='team' 세션은 별도 그룹 + 팀 합산
```

권장 인덱스:
- `slot(owner_member_id)`
- `work_session(started_at)`
- `closure(member_id, scope)`
- `turn(slot_id, role)`

---

## 11. v2.0 → v3.0 마이그레이션

v2.0 JSON 임포트 시:
- `mode='full'`, `team_kind='solo'`로 변환
- `slots` 자동 재구성 — `(phase, paragraph_idx)` UNIQUE → slot 행. owner_member_id = 매칭된 회원.
- 기존 `calibrations` 행 → 해당 assistant turn의 컬럼들로 흡수
- 단수 `closure` → `closures` 배열 (length=1, scope='individual')
- 타이머 정보 없음 → 관련 컬럼 모두 NULL

---

## 12. 정규화 결과

| 항목 | 상태 |
|---|---|
| 6개 테이블 모두 | 3NF/BCNF |
| `slot.time_used_sec`, `overrun_sec` | submit 시 갱신 (denormalized) |
| `slot.timer_started_at` | C4 정본 |
| `draft.content_hash` | content 해시 (변경 감지) |
| `turn`의 NULL 컬럼 | single-table inheritance (role별 조건부) — calibration 흡수 결과 |
| JSON 컬럼 (signals/curriculum/rationale) | pragmatic 1NF (가변 스키마) |

**최종 테이블 수: 6개**

---

## 13. 미해결 항목

| # | 항목 |
|---|---|
| OQ1 | 7분 경고 알림 반복 정책 (1회 vs 매 5분) — 1차 테스트 후 |
| OQ2 | 임시회원 자동 등록 vs 진입 차단 — 운영 1주차 후 |
| OQ3 | 회원 ID 9999명 도달 시 시퀀스 정책 — 2026년 말 |
| OQ4 | 학생 IndexedDB 한도 도달 시 처리 — 누적 1MB 이상 시 |
| OQ5 | Admin 매칭 실수 정정 절차 (현재: 세션 삭제 후 재업로드) — 첫 사례 시 정책화 |
| OQ6 | Danger Zone 비밀번호 관리 — V1은 환경변수 평문(`kks0507`). 운영 안정화 후 해시 + 교수자별 권한 분리 검토 |
| OQ7 | "회원까지 포함한 전체 DB wipe" 필요해지면 별도 버튼 추가 — 현재는 sessions만 삭제, members 보존 |

---

## 14. 후속 작업

1. **DDL 스크립트** — PostgreSQL/SQLite용 6개 CREATE TABLE
2. **학생 앱 마이그레이션** — IndexedDB 스키마, v3.0 export 구현, 타이머 UI, 모드 선택 UX
3. **Admin UI** — 업로드 → 매칭 → 저장 단일 화면, 대시보드
4. **JSON 스키마 검증기** — v2.0/v3.0 자동 판별
5. **시뮬레이션 페르소나 업데이트** — ICCE 2026의 LLM-simulated learners를 v3.0 모드(집중·팀)에 맞춰 확장

— 끝 —
