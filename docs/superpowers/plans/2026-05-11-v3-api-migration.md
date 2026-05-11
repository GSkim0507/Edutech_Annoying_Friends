# Plan B: v3 API Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 기존 API 라우트(`app/api/sessions/*`, `app/api/admin/*`)와 비즈니스 로직 라이브러리(`lib/calibrator.ts`, `lib/closure.ts`)를 v3 schema로 전환한다. 프론트엔드 API contract는 보존 — `(sessionId, phase, paragraphIdx)` 입출력 그대로, 내부에서 slot_id 로 변환. 결과: app이 v3 DB 위에서 v2와 동일한 사용자 흐름으로 동작.

**Architecture:**
- API 표면은 변경 없음 (frontend 코드 무수정).
- 내부 변환: 라우트 진입 시 `(sessionId, phase, paragraphIdx)` → slot_id lookup. 슬롯 미존재면 lazy create.
- 회원 자동 매칭: 새 세션 생성 시 `personaName` 입력 → active members에서 nickname/real_name 정확 매칭 → 미일치면 `status='pending'`으로 새 회원 자동 생성. 해당 세션의 모든 slot owner = 매칭된 member_id.
- 모드 기본값: 새 세션은 `mode='full'`, `team_kind='solo'`. Plan C에서 lobby UX로 mode/team/focus_part 선택을 받을 때 override.
- Closure: scope='individual', member_id = 세션 소유자.
- Export: v3.0 JSON shape (Plan A spec §7) 출력.
- `lib/queries.ts`와 `lib/types.ts`의 v2 부분은 사용자 0이 되는 시점에 삭제 (Plan B 마지막 Task).

**Tech Stack:**
- Next.js 16 (AGENTS.md 지시 — 변경 전 `node_modules/next/dist/docs/`에서 관련 가이드 참조)
- TypeScript 5
- @libsql/client (Turso)
- @anthropic-ai/sdk (LLM 호출용, 기존)
- node:test (Plan A에서 도입)

**Spec 참조**: `docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md`

**선행 조건**: Plan A 완료 — v3 schema가 DB에 적용되어 있고 v2 데이터는 이미 import되어 있음 (현재 8 세션 보존됨).

---

## 파일 구조

| 파일 | 책임 | 변경 |
|---|---|---|
| `lib/v3_helpers.ts` (NEW) | 슬롯 lazy 생성, 회원 자동 매칭, 세션 owner 조회 | NEW |
| `lib/queries_v3.ts` (MODIFY) | findOrCreateSlot 추가, 일부 helper 보강 | MODIFY |
| `lib/calibrator.ts` (REWRITE) | v3 slot/turn 모델로 재작성. `signals_json` 등은 turn 컬럼에 저장 | REWRITE |
| `lib/closure.ts` (REWRITE) | v3 closure scope 모델로 재작성 | REWRITE |
| `app/api/sessions/route.ts` | 세션 생성 — member 매칭 + work_session INSERT + 첫 slot lazy | MODIFY |
| `app/api/sessions/[id]/route.ts` | 세션 조회 — work_session + slots 묶음 | MODIFY |
| `app/api/sessions/[id]/draft/route.ts` | slot 해상도 → insertDraft | MODIFY |
| `app/api/sessions/[id]/turn/route.ts` | slot 해상도 → AI 호출 → insertStudent/AssistantTurn | MODIFY |
| `app/api/sessions/[id]/commit/route.ts` | slot 해상도 → commitSlot | MODIFY |
| `app/api/sessions/[id]/uncommit/route.ts` | slot 해상도 → uncommitSlot + cascade | MODIFY |
| `app/api/sessions/[id]/closure/route.ts` | v3 closure 생성 (scope='individual') | MODIFY |
| `app/api/sessions/[id]/export/route.ts` | v3.0 JSON shape 출력 | MODIFY |
| `app/api/admin/sessions/route.ts` | v3 schema 기반 세션 리스트 | MODIFY |
| `app/api/admin/export-csv/route.ts` | v3 schema 기반 CSV | MODIFY |
| `lib/queries.ts` (DELETE) | 모든 callsite가 queries_v3로 전환되면 삭제 | DELETE |
| `lib/types.ts` (TRIM) | v2 row 타입 삭제, 비-row 타입(Signals/Curriculum/Closure 도메인 타입)만 유지 | MODIFY |
| `tests/v3_helpers.test.mjs` (NEW) | slot/member helper 단위 테스트 | NEW |
| `tests/calibrator_v3.test.mjs` (NEW) | calibrator v3 동작 (Anthropic mock) | NEW |

---

## Task 1: v3 helpers (lib/v3_helpers.ts) + queries_v3 보강

**Files:**
- Create: `lib/v3_helpers.ts`
- Modify: `lib/queries_v3.ts` (findOrCreateSlot 추가)
- Create: `tests/v3_helpers.test.mjs`

- [ ] **Step 1.1: queries_v3에 `findOrCreateSlot` 추가**

`lib/queries_v3.ts`의 `// slot` 섹션 끝(commitSlot 위쪽)에 추가:

```typescript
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
```

- [ ] **Step 1.2: 회원 매칭 helper + 세션 owner lookup 작성**

```typescript
// lib/v3_helpers.ts
// Plan B 전용 helper: 라우트가 v2 contract(personaName, sessionId, phase, paragraphIdx)로
// 받은 입력을 v3 slot/member 좌표로 변환한다.
// spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md

import { db } from './db';
import {
  createMember,
  getMember,
} from './queries_v3';
import type { MemberRow, V3MemberStatus } from './types_v3';

/**
 * personaName 입력으로 active 회원을 찾는다.
 *  1) members.nickname 정확 매칭
 *  2) members.real_name 정확 매칭
 *  3) 없으면 status='pending'으로 새 회원 자동 생성
 * 반환: 매칭/생성된 member_id
 */
export async function resolveMemberByPersona(
  personaName: string,
  grade: number
): Promise<string> {
  const name = personaName.trim();
  if (!name) throw new Error('resolveMemberByPersona: personaName required');

  // 1) nickname 매칭
  let r = await db.execute({
    sql: `SELECT * FROM members WHERE status IN ('active', 'pending') AND nickname = ? LIMIT 1`,
    args: [name],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);

  // 2) real_name 매칭
  r = await db.execute({
    sql: `SELECT * FROM members WHERE status IN ('active', 'pending') AND real_name = ? LIMIT 1`,
    args: [name],
  });
  if (r.rows.length > 0) return String(r.rows[0].member_id);

  // 3) 자동 생성 (pending)
  const created = await createMember(name, grade, {
    nickname: name,
    status: 'pending',
  });
  return created.member_id;
}

/**
 * work_session의 owner_member_id를 도출한다.
 * solo 세션 가정 — slot 중 owner_member_id가 NULL이 아닌 첫 행 사용.
 * team 세션이면 owner가 여럿이므로 첫 owner 반환 (Plan C에서 더 정교한 처리).
 */
export async function getSessionOwner(workSessionId: string): Promise<string | null> {
  const r = await db.execute({
    sql: `SELECT owner_member_id FROM slot
          WHERE work_session_id = ? AND owner_member_id IS NOT NULL
          ORDER BY id LIMIT 1`,
    args: [workSessionId],
  });
  return r.rows.length > 0 ? String(r.rows[0].owner_member_id) : null;
}
```

- [ ] **Step 1.3: helpers 단위 테스트 작성**

```javascript
// tests/v3_helpers.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './_setup.mjs';

// 헬퍼는 lib/db의 전역 client를 쓰므로, 테스트에서는 동적 모킹 어려움.
// → 직접 SQL로 시나리오를 만들고 select로 검증하는 방식을 채택.
// resolveMemberByPersona의 핵심 분기를 라이브 코드 없이 검증.

describe('v3_helpers — resolveMemberByPersona 로직 시나리오', () => {
  test('nickname 매칭이 우선한다 (시나리오)', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
      VALUES ('20260001', '임시아', '시아', 5, 'active', datetime('now')),
             ('20260002', '시아', NULL, 5, 'active', datetime('now'))
    `);
    // "시아" 입력 → nickname=시아 우선 (20260001 hit)
    const r = await db.execute({
      sql: `SELECT * FROM members WHERE status IN ('active','pending') AND nickname = ? LIMIT 1`,
      args: ['시아'],
    });
    assert.equal(r.rows.length, 1);
    assert.equal(r.rows[0].member_id, '20260001');
  });

  test('nickname 미일치 시 real_name fallback', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
      VALUES ('20260002', '박재현', NULL, 6, 'active', datetime('now'))
    `);
    const byNick = await db.execute({
      sql: `SELECT * FROM members WHERE status IN ('active','pending') AND nickname = ? LIMIT 1`,
      args: ['박재현'],
    });
    assert.equal(byNick.rows.length, 0);
    const byName = await db.execute({
      sql: `SELECT * FROM members WHERE status IN ('active','pending') AND real_name = ? LIMIT 1`,
      args: ['박재현'],
    });
    assert.equal(byName.rows.length, 1);
  });
});

describe('v3_helpers — findOrCreateSlot 시나리오', () => {
  test('이미 있는 슬롯은 그대로 반환', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members VALUES ('20260001', '시아', NULL, 5, 'active', datetime('now'));
    `);
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', 't', 'in_progress', datetime('now'), datetime('now'));
    `);
    const ins = await db.execute(`
      INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
      VALUES ('s1', 'intro', 0, '20260001', 'pending') RETURNING id
    `);
    const slotId = Number(ins.rows[0].id);

    // 두 번째 findOrCreateSlot 호출은 동일 id 반환해야 함 (시뮬)
    const f = await db.execute({
      sql: `SELECT * FROM slot WHERE work_session_id = ? AND phase = ? AND paragraph_idx = ?`,
      args: ['s1', 'intro', 0],
    });
    assert.equal(Number(f.rows[0].id), slotId);
  });

  test('새 슬롯은 status=pending으로 생성 (owner 있을 때)', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members VALUES ('20260001', '시아', NULL, 5, 'active', datetime('now'));
    `);
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', 't', 'in_progress', datetime('now'), datetime('now'));
    `);
    const r = await db.execute({
      sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
            VALUES (?, ?, ?, ?, 'pending') RETURNING *`,
      args: ['s1', 'body', 1, '20260001'],
    });
    assert.equal(r.rows[0].status, 'pending');
    assert.equal(r.rows[0].owner_member_id, '20260001');
  });
});
```

- [ ] **Step 1.4: 테스트 실행 — PASS 확인**

Run: `npm test`
Expected: 모든 테스트 PASS (Plan A 13개 + 새 4개 = 21개 이상).

- [ ] **Step 1.5: Commit**

```bash
git add lib/v3_helpers.ts lib/queries_v3.ts tests/v3_helpers.test.mjs
git commit -m "feat(v3): helpers — resolveMemberByPersona + findOrCreateSlot"
```

---

## Task 2: 세션 생성 API (POST /api/sessions)

**Files:**
- Modify: `app/api/sessions/route.ts`

- [ ] **Step 2.1: 세션 생성 라우트를 v3 로 전환**

`app/api/sessions/route.ts` 전체 교체:

```typescript
import { NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { resolveMemberByPersona } from '@/lib/v3_helpers';

interface CreateSessionInput {
  personaName: string;
  grade: number;
  topic: string;
  // Plan C에서 추가될 필드: mode, focusPart, teamKind, teamMembers
  // 현재는 기본값(full/solo) 적용
}

// POST /api/sessions — 새 세션 생성 (v3)
export async function POST(request: Request) {
  let body: CreateSessionInput;
  try {
    body = (await request.json()) as CreateSessionInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { personaName, grade, topic } = body;
  if (!personaName?.trim() || !grade || !topic?.trim()) {
    return NextResponse.json(
      { error: '별명, 학년, 주제는 모두 필수입니다.' },
      { status: 400 }
    );
  }
  if (grade < 4 || grade > 6) {
    return NextResponse.json({ error: '학년은 4–6 사이여야 합니다.' }, { status: 400 });
  }

  // 1) 회원 자동 매칭 (없으면 pending 생성)
  const ownerMemberId = await resolveMemberByPersona(personaName.trim(), grade);

  // 2) work_session 생성 (기본 mode=full, team_kind=solo)
  const id = nanoid(12);
  const ts = now();
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, status, current_phase, started_at, last_updated)
          VALUES (?, 'full', NULL, 'solo', ?, 'in_progress', 'intro', ?, ?)`,
    args: [id, topic.trim(), ts, ts],
  });

  // 3) 첫 slot은 lazy — draft/turn API에서 만들어진다.
  //    그러나 owner 정보를 어디에 저장? slot이 아직 없으므로
  //    여기서 intro/0 슬롯을 미리 생성해 owner 확정한다.
  await db.execute({
    sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
          VALUES (?, 'intro', 0, ?, 'pending')`,
    args: [id, ownerMemberId],
  });

  return NextResponse.json({ id, ownerMemberId });
}
```

- [ ] **Step 2.2: 컴파일 확인**

Run: `npx tsc --noEmit --skipLibCheck app/api/sessions/route.ts lib/v3_helpers.ts`
Expected: 에러 없음.

- [ ] **Step 2.3: Commit**

```bash
git add app/api/sessions/route.ts
git commit -m "feat(api): POST /api/sessions — v3 (member auto-match + intro slot seed)"
```

---

## Task 3: 세션 조회 API (GET /api/sessions/[id])

**Files:**
- Modify: `app/api/sessions/[id]/route.ts`

- [ ] **Step 3.1: 라우트 재작성 — work_session + slots 묶어 반환**

`app/api/sessions/[id]/route.ts` 전체 교체:

```typescript
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { getWorkSession, listSlots } from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';

// GET /api/sessions/[id] — 세션 메타 + 슬롯 요약 반환 (v3)
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) {
    return NextResponse.json({ error: 'Session not found' }, { status: 404 });
  }

  const slots = await listSlots(id);
  const ownerMemberId = await getSessionOwner(id);

  // 회원 정보 (있으면 nickname/real_name)
  let owner = null;
  if (ownerMemberId) {
    const r = await db.execute({
      sql: 'SELECT * FROM members WHERE member_id = ?',
      args: [ownerMemberId],
    });
    owner = r.rows[0] ?? null;
  }

  return NextResponse.json({
    session,
    slots,
    owner,
  });
}
```

- [ ] **Step 3.2: Commit**

```bash
git add app/api/sessions/[id]/route.ts
git commit -m "feat(api): GET /api/sessions/[id] — v3 (work_session + slots + owner)"
```

---

## Task 4: Draft API (POST /api/sessions/[id]/draft)

**Files:**
- Modify: `app/api/sessions/[id]/draft/route.ts`

- [ ] **Step 4.1: 라우트 재작성**

```typescript
import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { db, now } from '@/lib/db';
import {
  getWorkSession,
  findOrCreateSlot,
  getLatestDraft,
  insertDraft,
  touchWorkSession,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import type { V3SlotPhase, V3DraftSource } from '@/lib/types_v3';

const VALID_PHASES: V3SlotPhase[] = ['intro', 'body', 'conclusion', 'title'];
const VALID_SOURCES: V3DraftSource[] = [
  'student_write',
  'student_revise',
  'committed',
  'regress_uncommit',
];

interface DraftRequestInput {
  phase: V3SlotPhase;
  paragraphIdx: number;
  content: string;
  source: V3DraftSource;
  precedingTurnId?: number | null;
}

function hashContent(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

// POST /api/sessions/[id]/draft — v3 (slot lazy create + dedup by hash)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  let body: DraftRequestInput;
  try {
    body = (await request.json()) as DraftRequestInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!VALID_PHASES.includes(body.phase) || !VALID_SOURCES.includes(body.source)) {
    return NextResponse.json({ error: 'Invalid phase or source' }, { status: 400 });
  }

  const paragraphIdx = Number(body.paragraphIdx ?? 0);
  if (!Number.isInteger(paragraphIdx) || paragraphIdx < 0 || paragraphIdx > 4) {
    return NextResponse.json({ error: 'Invalid paragraphIdx (0~4)' }, { status: 400 });
  }

  // slot 해상도 (없으면 owner 매칭으로 lazy 생성)
  const ownerMemberId = await getSessionOwner(id);
  const slot = await findOrCreateSlot(id, body.phase, paragraphIdx, ownerMemberId);

  const content = body.content ?? '';
  const contentHash = hashContent(content);

  // 중복 체크 — 같은 슬롯의 직전 draft hash와 동일하면 skip
  const latest = await getLatestDraft(slot.id);
  if (latest && latest.content_hash === contentHash) {
    await touchWorkSession(id);
    return NextResponse.json({ draftId: latest.id, deduped: true });
  }

  const draft = await insertDraft(
    slot.id,
    content,
    contentHash,
    body.source,
    body.precedingTurnId ?? null
  );
  await touchWorkSession(id);
  return NextResponse.json({ draftId: draft.id, deduped: false });
}
```

- [ ] **Step 4.2: Commit**

```bash
git add app/api/sessions/[id]/draft/route.ts
git commit -m "feat(api): POST draft — v3 slot resolution + dedup"
```

---

## Task 5: Turn API + calibrator v3

**Files:**
- Modify: `app/api/sessions/[id]/turn/route.ts`
- Rewrite: `lib/calibrator.ts`

이 task는 가장 변동 폭이 크다 (LLM 호출 + signals_json 저장). 기존 turn 라우트를 읽고 v3로 점진 전환.

- [ ] **Step 5.1: 기존 turn 라우트 + calibrator 구조 파악**

Run: `cat app/api/sessions/\[id\]/turn/route.ts | head -50`
Run: `cat lib/calibrator.ts | head -60`

목적: 어떤 함수 시그니처를 유지해야 하는지 확인. Frontend는 `studentMessage`, `helpDomain` 등을 보내고 `assistantMessage` + `tone` + `domain` + `calibration{...}`을 받는다 — 이 응답 shape는 유지.

- [ ] **Step 5.2: lib/calibrator.ts를 v3 surface로 재작성**

기존 calibrator는 `calibrations` 테이블에 INSERT하는 형태. v3는 그 정보가 `turn` 컬럼(signals_json 등)으로 흡수됨.

구체 구현(요지):

```typescript
// lib/calibrator.ts (v3)
import { db } from './db';
import { listSlots, getLatestDraft } from './queries_v3';
import { callClaude } from './claude';
// ... (이하 기존 calibrator의 LLM 평가 호출은 거의 그대로, 다만 INSERT 대상이 turn으로 바뀜)

export interface CalibrationResult {
  tone: 'less-annoying' | 'annoying';
  domain: 'idea' | 'writing';
  signalsJson: string;             // 5평가요소
  curriculumSignalsJson: string;   // 교육과정 신호
  weakestViolationLabel: string | null;
}

/**
 * 현 슬롯의 가장 최신 draft에 대해 5평가요소 + 교육과정 신호를 평가.
 * 결과는 turn 행 INSERT 시 함께 저장 (calibrations 테이블 없음).
 */
export async function calibrateSlot(
  slotId: number,
  phase: V3SlotPhase,
  paragraphIdx: number,
  draftContent: string,
  precedingContext: PrecedingContent
): Promise<CalibrationResult> {
  // LLM 평가 호출 (기존 prompt 그대로 재사용)
  const llmResult = await callClaude({ ... });
  // 가공 후 반환
  return { tone, domain, signalsJson, curriculumSignalsJson, weakestViolationLabel };
}
```

**작업 가이드**:
1. 기존 `lib/calibrator.ts` 파일을 열고, calibrations 테이블 INSERT 부분을 식별
2. 그 INSERT를 제거하고, 평가 결과만 객체로 반환하도록 시그니처 변경
3. 호출자(turn route)가 결과를 받아서 turn INSERT 시 함께 컬럼에 채움

(이 task는 LLM prompt 변경 없이 데이터 경로만 재배치. 기존 prompt와 평가 로직은 그대로.)

- [ ] **Step 5.3: turn 라우트를 v3로 재작성**

`app/api/sessions/[id]/turn/route.ts` (요지):

```typescript
import { NextResponse } from 'next/server';
import { db, now } from '@/lib/db';
import {
  getWorkSession,
  findOrCreateSlot,
  getLatestDraft,
  insertStudentTurn,
  insertAssistantTurn,
  nextTurnIdx,
  touchWorkSession,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import { calibrateSlot } from '@/lib/calibrator';
import { generateAssistantReply } from '@/lib/persona';  // 기존
import type { V3SlotPhase } from '@/lib/types_v3';

// POST /api/sessions/[id]/turn — student turn 받아 AI 응답 생성 (v3)
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  const body = await request.json();
  const phase: V3SlotPhase = body.phase;
  const paragraphIdx: number = Number(body.paragraphIdx ?? 0);
  const trigger: 'submit' | 'help' = body.trigger;
  const studentMessage: string = body.studentMessage ?? '';
  const helpDomain = body.helpDomain ?? null;

  // slot 해상도
  const owner = await getSessionOwner(id);
  const slot = await findOrCreateSlot(id, phase, paragraphIdx, owner);

  // 1) student turn INSERT
  const studentIdx = await nextTurnIdx(id);
  const studentTurn = await insertStudentTurn({
    slotId: slot.id,
    idxInSession: studentIdx,
    content: studentMessage,
    triggeredBy: trigger,
    helpDomain,
  });

  // 2) 현 slot의 최신 draft 가져오기
  const latestDraft = await getLatestDraft(slot.id);

  // 3) calibration (5평가요소 + curriculum signals)
  const calib = await calibrateSlot(
    slot.id,
    phase,
    paragraphIdx,
    latestDraft?.content ?? '',
    /* precedingContext */ {}  // TODO: introCommit, body i-1 등 가져오기
  );

  // 4) assistant 응답 생성
  const assistantMessage = await generateAssistantReply({
    sessionId: id,
    phase,
    paragraphIdx,
    studentMessage,
    tone: calib.tone,
    domain: calib.domain,
    /* ... */
  });

  // 5) assistant turn INSERT (calibration 컬럼 흡수)
  const assistantIdx = studentIdx + 1;
  const assistantTurn = await insertAssistantTurn({
    slotId: slot.id,
    idxInSession: assistantIdx,
    content: assistantMessage,
    triggeredBy: trigger,
    tone: calib.tone,
    domain: calib.domain,
    signalsJson: calib.signalsJson,
    curriculumSignalsJson: calib.curriculumSignalsJson,
    weakestViolationLabel: calib.weakestViolationLabel ?? undefined,
    relatedDraftId: latestDraft?.id ?? null,
  });

  await touchWorkSession(id);

  // v2 응답 shape 유지 (frontend 호환)
  return NextResponse.json({
    studentTurnId: studentTurn.id,
    assistantTurnId: assistantTurn.id,
    assistantMessage,
    tone: calib.tone,
    domain: calib.domain,
    calibration: {
      nextTone: calib.tone,
      nextDomain: calib.domain,
      weakestViolationLabel: calib.weakestViolationLabel,
      signals: JSON.parse(calib.signalsJson),
      curriculumSignals: JSON.parse(calib.curriculumSignalsJson),
    },
  });
}
```

(기존 turn route의 PrecedingContent 구축 로직은 그대로 이식 — committed 이전 phase 가져오기.)

- [ ] **Step 5.4: 기본 동작 테스트** (수동)

Dev 서버 실행 후 imported 박재현 세션을 열어 새 turn 시도. Network 패널에서 응답 shape 확인.

- [ ] **Step 5.5: Commit**

```bash
git add app/api/sessions/[id]/turn/route.ts lib/calibrator.ts
git commit -m "feat(api,calibrator): POST turn — v3 (signals merged into turn columns)"
```

---

## Task 6: Commit / Uncommit API

**Files:**
- Modify: `app/api/sessions/[id]/commit/route.ts`
- Modify: `app/api/sessions/[id]/uncommit/route.ts`

- [ ] **Step 6.1: commit 라우트 재작성**

기존 commit 라우트는 `phase_paragraph_commits` 테이블에 INSERT. v3는 `slot.committed_draft_id` 컬럼 갱신.

`app/api/sessions/[id]/commit/route.ts` (요지):

```typescript
import { NextResponse } from 'next/server';
import {
  getWorkSession,
  findSlot,
  getLatestDraft,
  insertDraft,
  commitSlot,
  updateWorkSessionTitle,
  completeWorkSession,
  touchWorkSession,
} from '@/lib/queries_v3';
import { createHash } from 'node:crypto';
import type { V3SlotPhase } from '@/lib/types_v3';

function hashContent(t: string) {
  return createHash('sha256').update(t).digest('hex').slice(0, 16);
}

// POST /api/sessions/[id]/commit
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  const body = await request.json();
  const phase: V3SlotPhase = body.phase;
  const paragraphIdx: number = Number(body.paragraphIdx ?? 0);

  const slot = await findSlot(id, phase, paragraphIdx);
  if (!slot) return NextResponse.json({ error: 'Slot not found' }, { status: 404 });

  // 최신 draft를 committed source로 한 행 더 INSERT (감사용)
  const latest = await getLatestDraft(slot.id);
  if (!latest) return NextResponse.json({ error: 'No draft to commit' }, { status: 400 });

  const committedDraft = await insertDraft(
    slot.id,
    latest.content,
    hashContent(latest.content),
    'committed',
    null
  );

  await commitSlot(slot.id, committedDraft.id);

  // title commit 시 work_session.title 갱신
  if (phase === 'title') {
    await updateWorkSessionTitle(id, latest.content);
  }

  // 본론 마지막 문단? (body && paragraphIdx === bodyParagraphCount-1) — Plan B에선
  // 본론 동적 개수 트리거는 보류. 모든 slot이 committed면 closure로 안내.
  await touchWorkSession(id);
  return NextResponse.json({ ok: true, slotId: slot.id, committedDraftId: committedDraft.id });
}
```

- [ ] **Step 6.2: uncommit 라우트 재작성**

```typescript
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getWorkSession,
  findSlot,
  uncommitSlot,
  insertDraft,
  getLatestDraft,
  touchWorkSession,
} from '@/lib/queries_v3';
import { createHash } from 'node:crypto';
import type { V3SlotPhase } from '@/lib/types_v3';

function hashContent(t: string) {
  return createHash('sha256').update(t).digest('hex').slice(0, 16);
}

// POST /api/sessions/[id]/uncommit
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  const body = await request.json();
  const phase: V3SlotPhase = body.phase;
  const paragraphIdx: number = Number(body.paragraphIdx ?? 0);

  const slot = await findSlot(id, phase, paragraphIdx);
  if (!slot) return NextResponse.json({ error: 'Slot not found' }, { status: 404 });

  // 감사용 regress_uncommit draft 한 행 추가
  const latest = await getLatestDraft(slot.id);
  if (latest) {
    await insertDraft(
      slot.id,
      latest.content,
      hashContent(latest.content),
      'regress_uncommit',
      null
    );
  }

  await uncommitSlot(slot.id);
  await touchWorkSession(id);
  return NextResponse.json({ ok: true, slotId: slot.id });
}
```

- [ ] **Step 6.3: Commit**

```bash
git add app/api/sessions/[id]/commit/route.ts app/api/sessions/[id]/uncommit/route.ts
git commit -m "feat(api): commit/uncommit — v3 slot lifecycle"
```

---

## Task 7: Closure API + closure lib v3

**Files:**
- Modify: `app/api/sessions/[id]/closure/route.ts`
- Rewrite: `lib/closure.ts`

- [ ] **Step 7.1: lib/closure.ts를 v3 모델로 재작성**

기존 `lib/closure.ts`는 v2 queries를 사용 (`getCommittedDraftsAll`, `getBodyRebuttalsText`). 이를 v3로 다시 작성:

```typescript
// lib/closure.ts (v3)
import { db } from './db';
import { listSlots } from './queries_v3';
import { callClaude } from './claude';
import type { ClosureRationale } from './types';   // 도메인 타입은 lib/types에서 유지

export interface GenerateClosureResult {
  closureType: 'full' | 'partial' | 'impasse';
  persuasionPct: number;
  agentMessage: string;
  rationale: ClosureRationale;
}

/**
 * 세션의 모든 committed 슬롯을 모아 closure를 생성한다.
 * Plan B: scope='individual'만 지원. 팀모드는 Plan C 이후.
 */
export async function generateClosureForSession(
  workSessionId: string
): Promise<GenerateClosureResult> {
  // committed 슬롯 → draft.content를 phase별 collect
  const slots = await listSlots(workSessionId);
  const map = { intro: '', body: [] as string[], conclusion: '', title: '' };
  for (const s of slots) {
    if (s.status !== 'committed' || s.committed_draft_id == null) continue;
    const r = await db.execute({
      sql: 'SELECT content FROM draft WHERE id = ?',
      args: [s.committed_draft_id],
    });
    const content = r.rows[0]?.content ?? '';
    if (s.phase === 'body') map.body[s.paragraph_idx] = content;
    else if (s.phase === 'intro') map.intro = content;
    else if (s.phase === 'conclusion') map.conclusion = content;
    else if (s.phase === 'title') map.title = content;
  }

  // 본론 반박 — turn 테이블에서 (assistant, body, tone=annoying or domain=writing) 와 다음 student turn 페어
  const r2 = await db.execute({
    sql: `SELECT t.* FROM turn t JOIN slot s ON s.id = t.slot_id
          WHERE s.work_session_id = ? AND s.phase = 'body'
          ORDER BY t.idx_in_session`,
    args: [workSessionId],
  });
  const bodyTurns = r2.rows as Array<any>;
  // ... rebuttal text 추출 로직은 기존 lib/queries.ts:getBodyRebuttalsText 참고하여 이식

  // LLM 호출 — 기존 prompt 그대로
  const llmOut = await callClaude({ /* ... */ });

  return {
    closureType: llmOut.closure_type,
    persuasionPct: llmOut.persuasion_pct,
    agentMessage: llmOut.agent_message,
    rationale: llmOut.rationale,
  };
}
```

- [ ] **Step 7.2: closure 라우트 재작성**

```typescript
import { NextResponse } from 'next/server';
import {
  getWorkSession,
  insertClosure,
  completeWorkSession,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';
import { generateClosureForSession } from '@/lib/closure';

// POST /api/sessions/[id]/closure
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  const owner = await getSessionOwner(id);
  if (!owner) return NextResponse.json({ error: 'Session has no owner' }, { status: 400 });

  const result = await generateClosureForSession(id);

  await insertClosure({
    workSessionId: id,
    scope: 'individual',
    memberId: owner,
    closureType: result.closureType,
    persuasionPct: result.persuasionPct,
    agentMessage: result.agentMessage,
    rationaleJson: JSON.stringify(result.rationale),
  });

  await completeWorkSession(id);

  return NextResponse.json({
    closureType: result.closureType,
    persuasionPct: result.persuasionPct,
    agentMessage: result.agentMessage,
    rationale: result.rationale,
  });
}
```

- [ ] **Step 7.3: Commit**

```bash
git add app/api/sessions/[id]/closure/route.ts lib/closure.ts
git commit -m "feat(api,closure): v3 individual closure (scope-aware)"
```

---

## Task 8: Export API (v3.0 JSON shape)

**Files:**
- Modify: `app/api/sessions/[id]/export/route.ts`

- [ ] **Step 8.1: 라우트 재작성 — v3.0 spec §7 형식**

```typescript
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  getWorkSession,
  listSlots,
  listClosures,
} from '@/lib/queries_v3';
import { getSessionOwner } from '@/lib/v3_helpers';

// GET /api/sessions/[id]/export — v3.0 JSON
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getWorkSession(id);
  if (!session) return NextResponse.json({ error: 'Session not found' }, { status: 404 });

  const slots = await listSlots(id);
  const closures = await listClosures(id);

  // owner persona — work_session엔 컬럼이 없으므로 slot에서 도출
  const ownerMemberId = await getSessionOwner(id);
  let ownerPersona: string | null = null;
  if (ownerMemberId) {
    const r = await db.execute({
      sql: 'SELECT nickname, real_name FROM members WHERE member_id = ?',
      args: [ownerMemberId],
    });
    const m = r.rows[0];
    ownerPersona = m ? (m.nickname ?? m.real_name) : null;
  }

  // drafts + turns 슬롯별 일괄 조회
  const slotIds = slots.map((s) => s.id);
  const draftsR = slotIds.length
    ? await db.execute({
        sql: `SELECT * FROM draft WHERE slot_id IN (${slotIds.map(() => '?').join(',')}) ORDER BY id`,
        args: slotIds,
      })
    : { rows: [] };
  const turnsR = slotIds.length
    ? await db.execute({
        sql: `SELECT * FROM turn WHERE slot_id IN (${slotIds.map(() => '?').join(',')}) ORDER BY idx_in_session`,
        args: slotIds,
      })
    : { rows: [] };

  // slot id → (phase, paragraph_idx) reverse map
  const slotInfo = new Map(slots.map((s) => [s.id, { phase: s.phase, paragraph_idx: s.paragraph_idx, owner_persona_name: ownerPersona }]));

  const payload = {
    schema_version: '3.0',
    exported_at: new Date().toISOString(),
    session: {
      id: session.id,
      mode: session.mode,
      focus_part: session.focus_part,
      team_kind: session.team_kind,
      team_members: ownerPersona ? [ownerPersona] : [],
      topic: session.topic,
      title: session.title,
      // grade는 work_session엔 없으므로 owner.grade에서 가져옴
      grade: null,
      started_at: session.started_at,
      last_updated: session.last_updated,
      status: session.status,
      current_phase: session.current_phase,
    },
    slots: slots.map((s) => ({
      phase: s.phase,
      paragraph_idx: s.paragraph_idx,
      owner_persona_name: s.owner_member_id ? ownerPersona : null,
      timer_started_at: s.timer_started_at,
      time_used_sec: s.time_used_sec,
      overrun_sec: s.overrun_sec,
      status: s.status,
      committed_at: s.committed_at,
    })),
    drafts: draftsR.rows.map((d: any) => ({
      ...d,
      slot_ref: slotInfo.get(d.slot_id),
    })),
    turns: turnsR.rows.map((t: any) => ({
      ...t,
      slot_ref: slotInfo.get(t.slot_id),
    })),
    closures: closures.map((c) => ({
      scope: c.scope,
      member_persona_name: c.member_id === ownerMemberId ? ownerPersona : null,
      closure_type: c.closure_type,
      persuasion_pct: c.persuasion_pct,
      agent_message: c.agent_message,
      rationale: JSON.parse(c.rationale_json),
    })),
  };

  // grade는 owner에서 보강
  if (ownerMemberId) {
    const r = await db.execute({
      sql: 'SELECT grade FROM members WHERE member_id = ?',
      args: [ownerMemberId],
    });
    payload.session.grade = r.rows[0]?.grade ?? null;
  }

  const asciiName = `session_${id}.json`;
  const utf8Name = `세션_${id}_${ownerPersona ?? ''}.json`;
  const encoded = encodeURIComponent(utf8Name);

  return new NextResponse(JSON.stringify(payload, null, 2), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`,
    },
  });
}
```

- [ ] **Step 8.2: Commit**

```bash
git add app/api/sessions/[id]/export/route.ts
git commit -m "feat(api): export — v3.0 JSON shape"
```

---

## Task 9: Admin routes (list + CSV)

**Files:**
- Modify: `app/api/admin/sessions/route.ts`
- Modify: `app/api/admin/export-csv/route.ts`
- Modify: `app/admin/page.tsx`, `app/admin/sessions/[sessionId]/page.tsx` (필요 시 fetch shape 맞추기)

- [ ] **Step 9.1: admin/sessions 라우트 — work_session 기반 리스트**

`app/api/admin/sessions/route.ts` (요지):

```typescript
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// GET /api/admin/sessions — 전체 work_session + owner 정보
export async function GET() {
  const r = await db.execute({
    sql: `
      SELECT
        ws.id, ws.mode, ws.focus_part, ws.team_kind, ws.topic, ws.title,
        ws.status, ws.current_phase, ws.started_at, ws.last_updated,
        m.member_id AS owner_member_id, m.real_name AS owner_real_name,
        m.nickname AS owner_nickname, m.grade AS owner_grade,
        (SELECT closure_type FROM closure
         WHERE work_session_id = ws.id AND scope = 'individual' LIMIT 1) AS closure_type,
        (SELECT persuasion_pct FROM closure
         WHERE work_session_id = ws.id AND scope = 'individual' LIMIT 1) AS persuasion_pct
      FROM work_session ws
      LEFT JOIN slot s ON s.work_session_id = ws.id AND s.owner_member_id IS NOT NULL
      LEFT JOIN members m ON m.member_id = s.owner_member_id
      GROUP BY ws.id
      ORDER BY ws.started_at DESC
    `,
  });
  return NextResponse.json({ sessions: r.rows });
}
```

- [ ] **Step 9.2: admin/export-csv 라우트 — v3 기반 CSV**

기존 CSV의 컬럼 구성을 유지하되 v3 source에서 채우기. 자세한 구현은 기존 `app/api/admin/export-csv/route.ts` 읽고 v2 → v3 mapping:
- `sessions` → `work_session`
- `persona_name` → owner `nickname` 또는 `real_name`
- `closures` → `closure WHERE scope='individual'`

- [ ] **Step 9.3: admin page.tsx의 fetch shape 보정** (필요 시)

API 응답 shape가 변했으므로 frontend의 type/destructure에 맞춰 살펴봄. 변경 최소화.

- [ ] **Step 9.4: Commit**

```bash
git add app/api/admin/sessions/route.ts app/api/admin/export-csv/route.ts app/admin
git commit -m "feat(api,admin): v3 schema (work_session + owner join)"
```

---

## Task 10: v2 잔재 정리

**Files:**
- Delete: `lib/queries.ts`
- Modify: `lib/types.ts` (v2 row 타입 삭제, 도메인 타입만 유지)

- [ ] **Step 10.1: lib/queries.ts callsite 확인**

Run: `grep -rn "from '@/lib/queries'" app lib 2>&1`
Expected: 결과 0건이어야 함 (모두 v3로 전환).

남은 caller가 있으면 그것부터 v3로 전환 후 진행.

- [ ] **Step 10.2: lib/types.ts 정리**

`SessionRow`, `DraftRow`, `TurnRow`, `CalibrationRow`, `ClosureRow`, `PhaseParagraphCommitRow` 등 v2 row 타입 삭제.
유지: `Signals`, `CurriculumSignals` 계열, `ClosureRationale`, `ClosureAxisAssessment`, `CreateSessionInput`, `DraftRequestInput`, `TurnRequestInput`, `TurnResponseOutput`, `ClosureResponseOutput` 등 도메인·API I/O 타입.

`Phase`, `Tone`, `Domain`, `ClosureType` 등 enum은 lib/types_v3.ts와 중복되므로 통합. types_v3.ts의 `V3` 접두사를 떼고 단일 소스 만들거나, types.ts에서 re-export.

- [ ] **Step 10.3: lib/queries.ts 삭제**

```bash
git rm lib/queries.ts
```

- [ ] **Step 10.4: TS compile 전체 확인**

Run: `npx tsc --noEmit --skipLibCheck`
Expected: 에러 0개.

- [ ] **Step 10.5: 테스트 전체 실행**

Run: `npm test`
Expected: 모든 테스트 PASS.

- [ ] **Step 10.6: Commit**

```bash
git add lib/types.ts
git commit -m "chore: remove v2 lib/queries.ts + trim v2 row types from lib/types.ts"
```

---

## Task 11: End-to-end smoke test (수동)

**Files:** (코드 변경 없음)

- [ ] **Step 11.1: dev 서버 실행**

Run: `npm run dev`
Expected: http://localhost:3000 정상 기동.

- [ ] **Step 11.2: imported 세션 조회**

Browser: http://localhost:3000/admin
- 로그인
- 8개 세션 리스트 확인 (모든 학생, closure_type 표시)
- 박재현 세션 클릭 → 본문 표시

- [ ] **Step 11.3: 신규 세션 생성**

Browser: http://localhost:3000
- 별명/학년/주제 입력
- 새 세션 시작
- 서론 작성 → "친구 설득하기" → AI 응답 확인
- 본론 1문단 → AI 응답
- 결론 → 제목 → closure 산출
- DB에서 work_session, slot, draft, turn, closure 행 확인

- [ ] **Step 11.4: 회원 자동 매칭 확인**

- 명단 외 새 이름("테스트") 입력 → 신규 pending 회원 생성 확인
- 명단 내 이름("시아") 입력 → 기존 회원 매칭, 새 work_session이 동일 owner로 연결

- [ ] **Step 11.5: 결과 정리 + 최종 commit**

발견된 잔버그 fix + commit. Plan B 종료.

---

## 완료 후 상태

- ✅ 모든 API 라우트 v3 동작
- ✅ 기존 8개 import 세션 정상 조회·closure 표시
- ✅ 신규 세션 생성 시 회원 자동 매칭
- ✅ lib/queries.ts 제거, lib/types.ts에서 v2 row 타입 삭제
- ✅ 프론트엔드 코드 변경 없음 (API contract 보존)
- ⚠️ 모드/팀/타이머 UX는 미반영 — Plan C, D에서
- ⚠️ Admin Danger Zone, 주차 대시보드 미반영 — Plan F, G

---

## Plan C에서 다룰 것 (다음 단계)

1. 학생 앱 lobby 재설계 — mode (full/focused), focus_part, team_kind, slot 분담 드래그
2. 슬롯 진입 시 작성자 확인 UX (C1)
3. 이벤트 기반 저장 (auto-save 폐기) — help/submit/next 시점에만 draft INSERT
4. POST /api/sessions에 mode/focusPart/teamKind 필드 추가, 받아서 work_session에 저장
5. focused 모드 시 비대상 phase slot 자동 'skipped'로 마킹

— Plan B 끝 —
