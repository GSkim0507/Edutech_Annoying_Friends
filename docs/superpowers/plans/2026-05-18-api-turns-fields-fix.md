# API turns enrichment fix — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/api/sessions/[id]` 응답의 turns에 `curriculum_signals_json`·`weakest_violation_label` 두 필드를 보강하여 `/result`·`/details` 페이지가 운영 DB의 실제 데이터를 표시하도록 한다.

**Architecture:** route 핸들러 안의 inline 매핑을 단일 책임 pure helper (`lib/serializers/turn_for_api.ts`)로 추출해 직접 단위 테스트한다. 회귀 테스트가 한 번 누락된 필드를 영구히 감지하도록 한다. 클라이언트 코드는 변경하지 않는다.

**Tech Stack:** Next.js 16.2.6 App Router, `node:test`, Turso(libSQL), TypeScript strict, 기존 `tests/_setup.mjs` 컨벤션 재사용.

**Spec:** `docs/superpowers/specs/2026-05-18-api-turns-fields-fix-design.md`

**Diagnostic evidence:** `qa/QA-QC-REPORT-DIAGNOSTIC-KIM.html`

---

## File Map

### 신규
- `lib/serializers/turn_for_api.ts` — `mapTurnRowForApi(row, slotMeta, sessionId)` 순수 함수. DB row → API DTO 매핑.
- `tests/api_turn_serializer.test.mjs` — 3 케이스: body assistant 턴 두 필드 보존 / NULL 값 보존 / phase·paragraph_idx 슬롯 메타에서 조립.

### 변경
- `app/api/sessions/[id]/route.ts:73-92` — inline 매핑 제거, 새 helper 호출. calibrations와의 의도된 중복 주석 1줄 추가.
- `lib/types.ts:51-66` — `TurnRow`에 `curriculum_signals_json?: string | null`, `weakest_violation_label?: string | null` 두 optional 필드 추가.

### 검증 산출물 (Task 3에서 생성)
- `qa/screenshots-kim-after/` — 동일 진단 크롤러 재실행. 카드 표시 후 스크린샷 5장.
- `qa/diagnostic-evidence-after.json` — DOM 텍스트.

---

## Task 1: pure helper + 회귀 테스트 (RED → GREEN)

**Files:**
- Create: `tests/api_turn_serializer.test.mjs`
- Create: `lib/serializers/turn_for_api.ts`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/api_turn_serializer.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mapTurnRowForApi } from '../lib/serializers/turn_for_api.ts';

describe('mapTurnRowForApi', () => {
  test('body assistant turn — curriculum_signals_json과 weakest_violation_label 두 필드를 보존한다', () => {
    const row = {
      id: 100,
      slot_id: 17,
      idx_in_session: 3,
      role: 'assistant',
      content: 'feedback text',
      triggered_by: 'submit',
      help_domain: null,
      related_draft_id: 15,
      signals_json: '{"claim_clarity":0.8}',
      curriculum_signals_json: '{"phase":"body","argument_method_label":"인과","argument_method_identifiable":true}',
      weakest_violation_label: '연결어 사용',
      tone: 'less-annoying',
      domain: 'writing',
      timestamp: '2026-05-13T06:28:00Z',
    };
    const slotMeta = new Map([[17, { phase: 'body', paragraph_idx: 0 }]]);
    const out = mapTurnRowForApi(row, slotMeta, 'sess-A');

    assert.equal(out.curriculum_signals_json, row.curriculum_signals_json);
    assert.equal(out.weakest_violation_label, '연결어 사용');
    assert.equal(out.phase, 'body');
    assert.equal(out.paragraph_idx, 0);
    assert.equal(out.role, 'assistant');
    assert.equal(out.triggered_by, 'submit');
    assert.equal(out.calibration_id, 100); // assistant + signals_json present → turn.id
    assert.equal(out.session_id, 'sess-A');
    assert.equal(out.idx, 3);
  });

  test('NULL 값도 그대로 직렬화한다 (위반 없는 정상 케이스)', () => {
    const row = {
      id: 101,
      slot_id: 18,
      idx_in_session: 7,
      role: 'assistant',
      content: 'feedback',
      triggered_by: 'submit',
      help_domain: null,
      related_draft_id: 16,
      signals_json: '{}',
      curriculum_signals_json: null,
      weakest_violation_label: null,
      tone: 'annoying',
      domain: 'idea',
      timestamp: '2026-05-13T06:30:00Z',
    };
    const slotMeta = new Map([[18, { phase: 'body', paragraph_idx: 2 }]]);
    const out = mapTurnRowForApi(row, slotMeta, 'sess-A');

    assert.equal(out.curriculum_signals_json, null);
    assert.equal(out.weakest_violation_label, null);
    assert.equal(out.phase, 'body');
    assert.equal(out.paragraph_idx, 2);
  });

  test('student turn — signals_json 없을 때 calibration_id가 null이다', () => {
    const row = {
      id: 99,
      slot_id: 17,
      idx_in_session: 2,
      role: 'student',
      content: 'student text',
      triggered_by: 'submit',
      help_domain: null,
      related_draft_id: null,
      signals_json: null,
      curriculum_signals_json: null,
      weakest_violation_label: null,
      tone: null,
      domain: null,
      timestamp: '2026-05-13T06:27:00Z',
    };
    const slotMeta = new Map([[17, { phase: 'body', paragraph_idx: 0 }]]);
    const out = mapTurnRowForApi(row, slotMeta, 'sess-A');

    assert.equal(out.calibration_id, null);
    assert.equal(out.role, 'student');
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
cd /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement
node --test tests/api_turn_serializer.test.mjs
```
Expected: 세 테스트 모두 FAIL — 모듈 `../lib/serializers/turn_for_api.ts` 미존재.

- [ ] **Step 3: helper 구현**

Create `lib/serializers/turn_for_api.ts`:

```ts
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
```

- [ ] **Step 4: 테스트 실행 — 통과 확인**

```
node --test tests/api_turn_serializer.test.mjs
```
Expected: 3/3 PASS.

- [ ] **Step 5: 커밋**

```bash
git -C /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement \
  add lib/serializers/turn_for_api.ts tests/api_turn_serializer.test.mjs && \
git -C /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement \
  commit -m "$(cat <<'EOF'
feat(api): extract mapTurnRowForApi helper with regression test

Pure function preserves curriculum_signals_json and weakest_violation_label —
both currently dropped by /api/sessions/[id] turns mapping. Helper is unit-
testable without touching the Turso singleton.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: route 와이어링 + TurnRow 타입 보강

**Files:**
- Modify: `app/api/sessions/[id]/route.ts:73-92`
- Modify: `lib/types.ts:51-66`

- [ ] **Step 1: TurnRow 타입에 두 optional 필드 추가**

`lib/types.ts:51-66`의 `TurnRow` 인터페이스를 다음과 같이 수정 — `timestamp: string;` 라인 바로 위에 두 줄 추가:

```ts
export interface TurnRow {
  id: number;
  session_id: string;
  idx: number;
  phase: Phase;
  paragraph_idx: number | null;          // NEW
  role: TurnRole;
  content: string;
  triggered_by: TurnTrigger | null;
  help_domain: HelpDomain | null;        // NEW
  related_draft_id: number | null;
  calibration_id: number | null;         // NEW
  tone: Tone | null;
  domain: Domain | null;
  curriculum_signals_json?: string | null;  // NEW 2026-05-18 (pedagogy fix)
  weakest_violation_label?: string | null;  // NEW 2026-05-18 (pedagogy fix)
  timestamp: string;
}
```

Optional(`?`)인 이유: 기존 TurnRow를 생성하는 다른 경로(타입 단언, mock 등)에 영향을 주지 않기 위함. 응답에서는 항상 포함된다.

- [ ] **Step 2: route 매핑을 helper 호출로 교체**

`app/api/sessions/[id]/route.ts:1-5` 영역의 import에 다음 라인 추가:

```ts
import { mapTurnRowForApi } from '@/lib/serializers/turn_for_api';
```

`app/api/sessions/[id]/route.ts:73-92`의 매핑 블록을 통째로 교체:

기존:
```ts
  const turns = turnsR.rows.map((t) => {
    const meta = slotMeta.get(Number(t.slot_id)) ?? { phase: '', paragraph_idx: 0 };
    return {
      id: t.id,
      session_id: id,
      idx: t.idx_in_session,
      phase: meta.phase,
      paragraph_idx: meta.paragraph_idx,
      role: t.role,
      content: t.content,
      triggered_by: t.triggered_by,
      help_domain: t.help_domain,
      related_draft_id: t.related_draft_id,
      // v3에서 calibration_id는 turn 자체에 흡수됨 → 같은 turn.id를 reference로 노출
      calibration_id: t.role === 'assistant' && t.signals_json ? t.id : null,
      tone: t.tone,
      domain: t.domain,
      timestamp: t.timestamp,
    };
  });
```

수정 후:
```ts
  // /result·/details 페이지는 turns에서 직접 curriculum_signals_json·weakest_violation_label을
  // 읽어 카드를 그린다 (calibrations 배열에도 같은 값이 있지만 페이지 컨벤션은 turns 기반).
  // 두 필드를 빠뜨리면 ArgumentMethodCard·RebuttalChainCard가 빈 화면으로 노출되므로 helper 사용.
  const turns = turnsR.rows.map((t) => mapTurnRowForApi(t, slotMeta, id));
```

- [ ] **Step 3: 전체 회귀 테스트 실행**

```
cd /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement
npm test
```
Expected: 직전 사이클의 44 + Task 1의 3 = 47개 모두 PASS.

- [ ] **Step 4: TypeScript 확인**

```
npx tsc --noEmit
```
Expected: 0 errors. (TurnRow에 optional 필드 추가는 기존 호출처를 깨지 않음)

- [ ] **Step 5: 커밋**

```bash
git -C /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement \
  add app/api/sessions/\[id\]/route.ts lib/types.ts && \
git -C /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement \
  commit -m "$(cat <<'EOF'
fix(api): include curriculum_signals_json/weakest_violation_label in turns response

/result and /details consume these two fields directly from data.turns to render
ArgumentMethodCard and RebuttalChainCard. The previous turns mapping stripped
them, so both cards rendered as "분류 불가" / hidden despite 96%/77% DB
population. Routes the mapping through the new mapTurnRowForApi helper which
is regression-tested in tests/api_turn_serializer.test.mjs.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: 시각 회귀 검증 — before/after 진단 크롤러 재실행

**Files:**
- Modify: `qa/scripts/diagnostic-crawl-kim.mjs` (출력 디렉토리만 변경)
- Create: `qa/screenshots-kim-after/` (5 스크린샷)
- Create: `qa/diagnostic-evidence-after.json`

- [ ] **Step 1: dev 서버 가동**

```bash
cd /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement
npm run dev &
sleep 4
curl -s -o /dev/null -w "HTTP %{http_code}\n" http://localhost:3000/
```
Expected: `HTTP 200`.

- [ ] **Step 2: 크롤러 출력 경로를 after로 분기**

`qa/scripts/diagnostic-crawl-kim.mjs`의 출력 디렉토리·증거 파일명을 한 번 변경한 채 재실행한다. 두 줄만 수정:

기존:
```js
const SCREENS = path.join(process.cwd(), 'qa/screenshots-kim');
...
const out = path.join(process.cwd(), 'qa/diagnostic-evidence.json');
```
수정 후:
```js
const SCREENS = path.join(process.cwd(), 'qa/screenshots-kim-after');
...
const out = path.join(process.cwd(), 'qa/diagnostic-evidence-after.json');
```

- [ ] **Step 3: 크롤러 실행**

```
node --env-file=.env.local qa/scripts/diagnostic-crawl-kim.mjs
```
Expected stdout:
- `📸 01-result-full.png — 학생 결과 페이지 전체`
- `✂️  02-result-argument-card.png`
- **`✂️  03-result-rebuttal-card.png`** ← 이번엔 발견되어야 함 (직전엔 hidden이었음)
- `📸 04-details-full.png`
- `📸 05-report-full.png`
- `📸 06-admin-member.png`

- [ ] **Step 4: DOM 텍스트로 카드 내용 확정**

```
node -e "const e=require('./qa/diagnostic-evidence-after.json'); console.log(e.domText.argument_card); console.log('---'); console.log(e.domText.rebuttal_card);"
```
Expected:
- `argument_card`에 `1문단 · 인과`, `2문단 · 부연`, `3문단 · 인과` 세 라벨이 포함될 것 (직전엔 모두 "분류 불가").
- `rebuttal_card`가 `__CARD_HIDDEN__`이 아니라 실제 텍스트 (`친구가 짚어준 부분 · 내가 다듬은 것 / 연결어 사용 ...`)를 포함.

- [ ] **Step 5: dev 서버 중단**

```
lsof -nP -iTCP:3000 -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {print $2}' | xargs -r kill -9 2>/dev/null
```

- [ ] **Step 6: 시각 산출물 커밋**

```bash
git -C /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement \
  add qa/scripts/diagnostic-crawl-kim.mjs qa/screenshots-kim-after qa/diagnostic-evidence-after.json && \
git -C /Users/ks.kim/Documents/kks/classmates-v3/.claude/worktrees/pedagogy-enhancement \
  commit -m "$(cat <<'EOF'
qa: capture after-fix evidence — argument card labels + rebuttal card visible

Re-runs diagnostic crawler against /result/i6O_WTwJbnUT after API enrichment.
ArgumentMethodCard now shows 인과/부연/인과 (was all "분류 불가").
RebuttalChainCard renders 연결어 사용 entries (was hidden).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Self-Review (계획 작성자 셀프 체크 — 실행 전 한 번 더 점검)

- **Spec coverage**:
  - "API 누락 해소" → Task 2 ✓
  - "회귀 테스트" → Task 1 ✓
  - "before/after 시각 검증" → Task 3 ✓
  - "타입 안정성" → Task 2 Step 1, 4 ✓
  - "v2-shape 응답 호환성" → optional 필드 추가로 보장 ✓
- **Placeholder 스캔**: TBD/TODO 없음. 모든 코드 블록 완비.
- **타입 일관성**: `mapTurnRowForApi(row, slotMeta, sessionId)` 시그니처가 Task 1·2에서 동일.
- **Definition of Done과 일치**:
  - "신규 회귀 테스트 PASS" → Task 1 Step 4 ✓
  - "기존 44 회귀 PASS" → Task 2 Step 3 ✓
  - "/result에 라벨 표시" → Task 3 Step 4 ✓
  - "반박 카드 표시" → Task 3 Step 4 ✓
  - "/admin/report 변경 없음" → Task 3에서 동일 크롤러가 05-report-full 캡처 ✓
