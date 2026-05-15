# Pedagogy Enhancement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** v3 위에 (A1) 논증 방법 실시간 인지 피드백, (A2) 결과 페이지 메타인지 회고 카드, (A3) 반박–재반박 추적, (B1) `/details` 상세 분석 라우트, (B2) 관리자가 발급하는 A4 보호자·교사 리포트를 추가한다.

**Architecture:** 데이터 변경은 최소(컬럼 1개 추가 + closure JSON 필드 2개 확장). 신규 룰 모듈(`argument_method_recognizer`)과 분리된 persona 디렉토리(`lib/persona/*`)로 비대한 `lib/persona.ts`(540줄)를 쪼개고, 리포트는 `aggregator`(데이터)와 `template`(표현) 분리. 모든 새 자연어 문장은 closure LLM이 1회 생성·DB 저장 — 리포트 다운로드 시 LLM 재호출 없음.

**Tech Stack:** Next.js 16.2.6 (App Router, `proxy.ts`), React 19, Tailwind 4, Turso(LibSQL, SQLite 호환), Anthropic SDK v0.95, `node --test`.

**Spec:** `docs/superpowers/specs/2026-05-15-pedagogy-enhancement-design.md`

---

## File Map

### 신규
- `lib/argument_method_recognizer.ts` — body curriculum signal → `{label, appropriate, hint}`. 룰 함수, LLM 호출 없음.
- `lib/persona/system_prompt.ts` — 기존 `buildSystemPrompt` 이전.
- `lib/persona/closure_prompt.ts` — 기존 `buildClosurePrompt` 이전 + `learner_summary`/`parent_summary` 산출 지시 추가.
- `lib/persona/argument_hints.ts` — 친구의 인정/two-option 발화 지시 라인 빌더.
- `lib/reports/aggregator.ts` — 세션 1건의 데이터 → 리포트 슬롯 구조.
- `lib/reports/template.tsx` — A4 HTML 템플릿 (서버 컴포넌트).
- `app/result/[sessionId]/details/page.tsx` — 상세 분석 페이지 (admin 게이트).
- `app/admin/sessions/[id]/report/page.tsx` — 인쇄용 A4 리포트 페이지 (admin 게이트).
- `scripts/db-migrate-responds-to.mjs` — `turn.responds_to_turn_id` 컬럼 추가.
- `tests/argument_method_recognizer.test.mjs`
- `tests/persona_argument_hints.test.mjs`
- `tests/calibrator_argument_method.test.mjs`
- `tests/closure_parser_summaries.test.mjs`
- `tests/turn_responds_to.test.mjs`
- `tests/reports_aggregator.test.mjs`
- `tests/schema_responds_to.test.mjs`

### 변경
- `lib/persona.ts` — 분리 후 re-export shim. (호환 유지)
- `lib/calibrator.ts` — `CalibrationOutput`에 `recognizedArgumentMethod` 필드 추가, 본론 페이즈에서 호출.
- `lib/closure.ts` — 신규 두 자연어 필드 파싱.
- `lib/types.ts` — `ClosureRationale`에 `learner_summary`, `parent_summary` 두 필드 추가.
- `lib/queries_v3.ts` — `insertStudentTurn`에 `respondsToTurnId` 옵션 + 라우트용 `getLatestAssistantTurnInSlot` 헬퍼 추가.
- `app/api/sessions/[id]/turn/route.ts` — `responds_to_turn_id` 자동 추론 + `argumentMethodRecognizer` → persona 한 줄 주입.
- `app/api/sessions/[id]/closure/route.ts` — LLM 응답에서 두 신규 자연어 필드 보존 (closure.ts 파서가 처리, 라우트는 그대로 저장).
- `app/result/[sessionId]/page.tsx` — `ArgumentMethodCard`, `RebuttalChainCard`, `DetailsEntryCard` 3카드 삽입.
- `app/admin/members/[memberId]/page.tsx` — 세션 행에 "상세 분석" / "보고서 PDF" 버튼 추가.
- `data/schema.sql` — `turn` 테이블 정의에 컬럼 추가 + 인덱스.
- `proxy.ts` — `/result/:sessionId/details` 매처 추가 (admin 인증 강제).

---

## Task 1: 스키마에 `turn.responds_to_turn_id` 컬럼 추가

**Files:**
- Modify: `data/schema.sql:98-122` (turn 테이블)
- Create: `scripts/db-migrate-responds-to.mjs`
- Create: `tests/schema_responds_to.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/schema_responds_to.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, listColumns } from './_setup.mjs';

describe('turn.responds_to_turn_id 컬럼', () => {
  test('스키마에 컬럼이 존재한다', async () => {
    const db = await createTestDb();
    const cols = await listColumns(db, 'turn');
    assert.ok(cols.includes('responds_to_turn_id'), `expected responds_to_turn_id in ${cols.join(',')}`);
  });

  test('NULL 허용 + INTEGER 타입', async () => {
    const db = await createTestDb();
    // members → work_session → slot → turn 최소 chain
    await db.execute(`INSERT INTO members(member_id, real_name, grade, status, created_at) VALUES('20260001','테스트',5,'active',datetime('now'))`);
    await db.execute(`INSERT INTO work_session(id, mode, team_kind, topic, status, current_phase, started_at, last_updated) VALUES('s1','full','solo','t','in_progress','intro',datetime('now'),datetime('now'))`);
    await db.execute(`INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status) VALUES('s1','intro',0,'20260001','active')`);
    const slotR = await db.execute(`SELECT id FROM slot WHERE work_session_id='s1'`);
    const slotId = Number(slotR.rows[0].id);
    // 첫 turn — NULL 허용
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, responds_to_turn_id, timestamp) VALUES(?,?,?,?,?,?,datetime('now'))`,
      args: [slotId, 0, 'student', 'hello', 'submit', null],
    });
    // 두번째 turn — FK 가능 (먼저 assistant turn 1개 만들고 그걸 가리킴)
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, tone, domain, timestamp) VALUES(?,?,?,?,?,?,?,datetime('now'))`,
      args: [slotId, 1, 'assistant', 'ai reply', 'submit', 'less-annoying', 'idea'],
    });
    const aR = await db.execute(`SELECT id FROM turn WHERE idx_in_session=1`);
    const assistantId = Number(aR.rows[0].id);
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, responds_to_turn_id, timestamp) VALUES(?,?,?,?,?,?,datetime('now'))`,
      args: [slotId, 2, 'student', 'reply to ai', 'submit', assistantId],
    });
    const r = await db.execute(`SELECT responds_to_turn_id FROM turn WHERE idx_in_session=2`);
    assert.equal(Number(r.rows[0].responds_to_turn_id), assistantId);
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/schema_responds_to.test.mjs
```
Expected: 두 테스트 모두 FAIL (컬럼 미존재).

- [ ] **Step 3: schema.sql 수정**

`data/schema.sql:98-122`의 `CREATE TABLE turn` 블록 내 `weakest_violation_label TEXT,` 다음, `timestamp TEXT NOT NULL,` 앞에 한 줄 추가:

```sql
  responds_to_turn_id INTEGER,                      -- 직전 assistant challenge에 응답하는 student turn이면 그 id (Pedagogy 2026-05-15)
```

같은 블록 끝의 `FOREIGN KEY (related_draft_id) REFERENCES draft(id)` 다음에:

```sql
  ,FOREIGN KEY (responds_to_turn_id) REFERENCES turn(id)
```

(앞 줄 끝에 콤마가 필요하므로 패치 시 콤마 포함하여 작성)

그리고 인덱스 추가 — `CREATE INDEX IF NOT EXISTS idx_turn_slot ...` 줄 바로 다음:

```sql
CREATE INDEX IF NOT EXISTS idx_turn_responds_to ON turn(responds_to_turn_id);
```

- [ ] **Step 4: 테스트 재실행 — 통과 확인**

```
node --test tests/schema_responds_to.test.mjs
```
Expected: PASS (2건).

- [ ] **Step 5: 운영 DB 마이그레이션 스크립트 작성**

Create `scripts/db-migrate-responds-to.mjs`:

```js
import { createClient } from '@libsql/client';

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url) {
  console.error('❌ TURSO_DATABASE_URL is not set. Run with --env-file=.env.local');
  process.exit(1);
}

const db = createClient({ url, authToken });

console.log(`\n⚠️  Adding turn.responds_to_turn_id on:\n   ${url}\n`);

// 기존 컬럼 검사
const r = await db.execute(`PRAGMA table_info(turn)`);
const has = r.rows.some((row) => row.name === 'responds_to_turn_id');
if (has) {
  console.log('   ✓ turn.responds_to_turn_id already exists — skipping');
} else {
  await db.execute(`ALTER TABLE turn ADD COLUMN responds_to_turn_id INTEGER REFERENCES turn(id)`);
  console.log('   ✓ ALTER TABLE turn ADD COLUMN responds_to_turn_id');
  await db.execute(`CREATE INDEX IF NOT EXISTS idx_turn_responds_to ON turn(responds_to_turn_id)`);
  console.log('   ✓ CREATE INDEX idx_turn_responds_to');
}

console.log('\n✅ Migration complete.\n');
```

`package.json`의 scripts에 한 줄 추가:

```diff
   "db:migrate-v3": "node --env-file=.env.local scripts/db-migrate-v3.mjs",
+  "db:migrate-responds-to": "node --env-file=.env.local scripts/db-migrate-responds-to.mjs",
```

- [ ] **Step 6: 전체 테스트 실행**

```
node --test tests/*.test.mjs
```
Expected: 모든 테스트 PASS.

- [ ] **Step 7: 커밋**

```
git add data/schema.sql scripts/db-migrate-responds-to.mjs package.json tests/schema_responds_to.test.mjs
git commit -m "feat(schema): add turn.responds_to_turn_id for rebuttal pairing"
```

---

## Task 2: `lib/argument_method_recognizer.ts` 작성

**Files:**
- Create: `lib/argument_method_recognizer.ts`
- Create: `tests/argument_method_recognizer.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/argument_method_recognizer.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { recognizeArgumentMethod } from '../lib/argument_method_recognizer.ts';

describe('recognizeArgumentMethod', () => {
  test('null curriculum 시 null', () => {
    assert.equal(recognizeArgumentMethod(null), null);
  });

  test('body 페이즈 아닐 때 null', () => {
    const r = recognizeArgumentMethod({
      phase: 'intro', thesis_present: true, thesis_singular: true, thesis_assertive_form: true, intro_method_label: '문제상황',
    });
    assert.equal(r, null);
  });

  test('argument_method_identifiable=false 시 null', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: false,
      argument_method_label: null,
      appropriateness_to_thesis: 0.8,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.equal(r, null);
  });

  test('appropriateness_to_thesis >= 0.7 → reinforce', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: true,
      argument_method_label: '예증',
      appropriateness_to_thesis: 0.7,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.deepEqual(r, { label: '예증', appropriate: true, hint: 'reinforce' });
  });

  test('appropriateness_to_thesis < 0.7 → two_option', () => {
    const r = recognizeArgumentMethod({
      phase: 'body', paragraph_idx: 0,
      topic_sentence_present: true,
      argument_method_identifiable: true,
      argument_method_label: '인과',
      appropriateness_to_thesis: 0.55,
      appropriateness_to_preceding: 0.8,
      link_word_used: true,
    });
    assert.deepEqual(r, { label: '인과', appropriate: false, hint: 'two_option' });
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/argument_method_recognizer.test.mjs
```
Expected: 모듈 미존재로 import 실패.

- [ ] **Step 3: 구현**

Create `lib/argument_method_recognizer.ts`:

```ts
import type { BodyCurriculumSignals, CurriculumSignals } from './types';

export type ArgumentMethodLabel = '부연' | '예증' | '비유' | '방법 제시' | '인과';

export interface RecognizedArgument {
  label: ArgumentMethodLabel;
  /** appropriateness_to_thesis ≥ 0.7 이면 true */
  appropriate: boolean;
  /** 친구가 발화할 두 분기: 'reinforce' = 단순 인정 / 'two_option' = 현재 보완 + 대안 추가 */
  hint: 'reinforce' | 'two_option';
}

const VALID_LABELS: readonly ArgumentMethodLabel[] = [
  '부연', '예증', '비유', '방법 제시', '인과',
];

export function recognizeArgumentMethod(
  cur: CurriculumSignals | null
): RecognizedArgument | null {
  if (!cur || cur.phase !== 'body') return null;
  const body = cur as BodyCurriculumSignals;
  if (!body.argument_method_identifiable) return null;
  const label = body.argument_method_label;
  if (!label || !VALID_LABELS.includes(label as ArgumentMethodLabel)) return null;
  const appropriate = body.appropriateness_to_thesis >= 0.7;
  return {
    label: label as ArgumentMethodLabel,
    appropriate,
    hint: appropriate ? 'reinforce' : 'two_option',
  };
}
```

- [ ] **Step 4: 테스트 통과 확인**

```
node --test tests/argument_method_recognizer.test.mjs
```
Expected: PASS (5건).

- [ ] **Step 5: 커밋**

```
git add lib/argument_method_recognizer.ts tests/argument_method_recognizer.test.mjs
git commit -m "feat(lib): argument method recognizer — body signal → reinforce|two_option"
```

---

## Task 3: `lib/persona.ts` 분리

`persona.ts` 본문 540줄을 두 파일로 쪼개고, `persona.ts`는 re-export shim으로 남긴다. 이 단계는 *동작 변경 없음* — 컴파일·기존 테스트 통과만 확인하면 된다.

**Files:**
- Create: `lib/persona/system_prompt.ts`
- Create: `lib/persona/closure_prompt.ts`
- Modify: `lib/persona.ts` (re-export shim으로 축소)

- [ ] **Step 1: `lib/persona/system_prompt.ts` 생성**

기존 `lib/persona.ts:1-223` 구간(import + `PersonaContext` 인터페이스 + 상수 + `buildPrecedingSection`/`buildHelpDomainOverride` + `buildSystemPrompt`) 전체를 새 파일 `lib/persona/system_prompt.ts`로 그대로 옮긴다. import 경로의 `'./types'`·`'./curriculum'`은 `'../types'`·`'../curriculum'`으로 한 단계 위 디렉토리로 수정.

- [ ] **Step 2: `lib/persona/closure_prompt.ts` 생성**

기존 `lib/persona.ts:225-541` 구간(`ClosurePromptContext` 인터페이스 + 상수 + `buildClosurePrompt`)을 새 파일 `lib/persona/closure_prompt.ts`로 옮긴다. import 경로는 마찬가지로 `'../types'`·`'../curriculum'`.

- [ ] **Step 3: `lib/persona.ts` 를 shim으로 교체**

`lib/persona.ts` 전체를 다음으로 덮어쓴다:

```ts
// Re-export shim. 실제 구현은 lib/persona/* 에 있다.
// 신규 코드는 분할된 경로를 직접 import 하되, 기존 import는 호환 유지.
export {
  buildSystemPrompt,
  type PersonaContext,
} from './persona/system_prompt';

export {
  buildClosurePrompt,
} from './persona/closure_prompt';
```

(현재 import 사용처 — `app/api/sessions/[id]/turn/route.ts:19` `buildSystemPrompt`, `app/api/sessions/[id]/closure/route.ts:15` `buildClosurePrompt` — 둘 다 변경 없이 그대로 동작.)

- [ ] **Step 4: 빌드·테스트 확인**

```
npx tsc --noEmit
node --test tests/*.test.mjs
```
Expected: 타입 에러·테스트 에러 모두 없음.

- [ ] **Step 5: 커밋**

```
git add lib/persona.ts lib/persona/system_prompt.ts lib/persona/closure_prompt.ts
git commit -m "refactor(persona): split into lib/persona/{system_prompt,closure_prompt}.ts"
```

---

## Task 4: `lib/persona/argument_hints.ts` 작성 + `system_prompt.ts`에 주입

**Files:**
- Create: `lib/persona/argument_hints.ts`
- Modify: `lib/persona/system_prompt.ts`
- Create: `tests/persona_argument_hints.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/persona_argument_hints.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildArgumentHintLine } from '../lib/persona/argument_hints.ts';

describe('buildArgumentHintLine', () => {
  test('null 입력 시 빈 문자열', () => {
    assert.equal(buildArgumentHintLine(null), '');
  });

  test('reinforce 분기 — 인정 + 명명 키워드 포함', () => {
    const out = buildArgumentHintLine({ label: '예증', appropriate: true, hint: 'reinforce' });
    assert.match(out, /예증/);
    assert.match(out, /인정/);
    assert.doesNotMatch(out, /두 가지 길/);
  });

  test('two_option 분기 — 보완 + 대안 추가 키워드 포함', () => {
    const out = buildArgumentHintLine({ label: '인과', appropriate: false, hint: 'two_option' });
    assert.match(out, /인과/);
    assert.match(out, /두 가지 길/);
    assert.match(out, /보완/);
    assert.match(out, /추가/);
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/persona_argument_hints.test.mjs
```
Expected: import 실패.

- [ ] **Step 3: 구현**

Create `lib/persona/argument_hints.ts`:

```ts
import type { RecognizedArgument } from '../argument_method_recognizer';

export function buildArgumentHintLine(rec: RecognizedArgument | null): string {
  if (!rec) return '';
  if (rec.hint === 'reinforce') {
    return `\n## 논증 방법 인지 (단순 인정)
학생이 이 문단에서 **${rec.label}** 방법을 적절히 사용했다.
친구 어투로 그 방법을 한 번 명명하며 인정해라. 예: "오, 사례를 가져왔네? 이런 게 '${rec.label}'이야." 또는 "${rec.label} 썼구나?".
새로운 도전·반박은 이번 응답에서 자제. 이미 잘한 부분의 인정 + 다음 단계 권유 정도면 충분.`;
  }
  return `\n## 논증 방법 인지 (보완 + 대안 추가)
학생이 이 문단에서 **${rec.label}** 방법을 시도했으나 주장과의 정합성이 약하다.
"방식을 갈아치우라"는 인상이 들지 않게 *두 가지 길*을 함께 제시해라:
1) 지금 쓴 **${rec.label}**을 보완하는 길 (예: 사례를 더 구체적으로 / 까닭을 더 또렷이)
2) 다른 방법을 *추가*하는 길 (부연·예증·비유·방법 제시·인과 중 학생 글에 어울리는 1개)
어느 쪽이 좋겠냐고 친구 어투로 되묻는다. 정답을 주지 마라.`;
}
```

- [ ] **Step 4: 테스트 통과 확인**

```
node --test tests/persona_argument_hints.test.mjs
```
Expected: PASS (3건).

- [ ] **Step 5: `system_prompt.ts`에 주입**

`lib/persona/system_prompt.ts`에서 다음 두 곳 수정.

(1) 상단 import에 추가:
```ts
import { buildArgumentHintLine } from './argument_hints';
import type { RecognizedArgument } from '../argument_method_recognizer';
```

(2) `PersonaContext` 인터페이스에 필드 한 줄 추가:
```ts
  /** 본론 페이즈에서 인식된 논증 방법 — calibrator 출력. null이면 미주입. */
  recognizedArgumentMethod?: RecognizedArgument | null;
```

(3) `buildSystemPrompt` 함수 안, `readyForNextNote` 변수 선언 *다음*에 한 줄:
```ts
  const argumentHintNote = buildArgumentHintLine(ctx.recognizedArgumentMethod ?? null);
```

(4) 함수의 큰 template literal 안, `${readyForNextNote}${precedingSection}` 부분을 다음으로 교체:
```ts
${readyForNextNote}${argumentHintNote}${precedingSection}
```

- [ ] **Step 6: 빌드 확인**

```
npx tsc --noEmit
```
Expected: 에러 없음.

- [ ] **Step 7: 커밋**

```
git add lib/persona/argument_hints.ts lib/persona/system_prompt.ts tests/persona_argument_hints.test.mjs
git commit -m "feat(persona): argument hint line injected into system prompt"
```

---

## Task 5: `lib/calibrator.ts` 출력에 `recognizedArgumentMethod` 추가

**Files:**
- Modify: `lib/calibrator.ts`
- Create: `tests/calibrator_argument_method.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/calibrator_argument_method.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { calibrate } from '../lib/calibrator.ts';

describe('calibrate — recognizedArgumentMethod', () => {
  test('본론·식별 가능·적합 → reinforce', () => {
    const out = calibrate({
      phase: 'body',
      paragraphIdx: 0,
      signals: { claim_clarity: 0.8, evidence_appropriateness: 0.8 },
      curriculumSignals: {
        phase: 'body', paragraph_idx: 0,
        topic_sentence_present: true,
        argument_method_identifiable: true,
        argument_method_label: '예증',
        appropriateness_to_thesis: 0.85,
        appropriateness_to_preceding: 0.8,
        link_word_used: true,
      },
    });
    assert.deepEqual(out.recognizedArgumentMethod, { label: '예증', appropriate: true, hint: 'reinforce' });
  });

  test('본론·식별 가능·정합성 약함 → two_option', () => {
    const out = calibrate({
      phase: 'body',
      paragraphIdx: 0,
      signals: { claim_clarity: 0.5 },
      curriculumSignals: {
        phase: 'body', paragraph_idx: 0,
        topic_sentence_present: true,
        argument_method_identifiable: true,
        argument_method_label: '인과',
        appropriateness_to_thesis: 0.5,
        appropriateness_to_preceding: 0.6,
        link_word_used: false,
      },
    });
    assert.deepEqual(out.recognizedArgumentMethod, { label: '인과', appropriate: false, hint: 'two_option' });
  });

  test('서론 페이즈 → null', () => {
    const out = calibrate({
      phase: 'intro',
      signals: { claim_clarity: 0.7 },
      curriculumSignals: {
        phase: 'intro', thesis_present: true, thesis_singular: true, thesis_assertive_form: true, intro_method_label: '문제상황',
      },
    });
    assert.equal(out.recognizedArgumentMethod, null);
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/calibrator_argument_method.test.mjs
```
Expected: `recognizedArgumentMethod`가 undefined → assertion FAIL.

- [ ] **Step 3: `CalibrationOutput` 인터페이스 확장**

`lib/calibrator.ts:34-43` 의 `CalibrationOutput` 인터페이스 안, `readyForNext: boolean;` *바로 다음 줄*에 추가:

```ts
  /** 본론 페이즈에서 인식된 논증 방법 (그 외 페이즈에서는 null) */
  recognizedArgumentMethod: import('./argument_method_recognizer').RecognizedArgument | null;
```

- [ ] **Step 4: `calibrate` 함수 본문 수정**

`lib/calibrator.ts` 상단 import 블록에 추가:

```ts
import { recognizeArgumentMethod } from './argument_method_recognizer';
```

함수 끝부분의 `return { nextTone, ... readyForNext };` 직전에 한 줄 추가:

```ts
  const recognizedArgumentMethod = recognizeArgumentMethod(curriculumSignals);
```

그리고 return 객체에 필드 추가:

```diff
   return {
     nextTone,
     nextDomain,
     weakestViolationLabel: weakestLabel,
     reason,
     studentScore: Math.round(composite * 100),
     readyForNext,
+    recognizedArgumentMethod,
   };
```

- [ ] **Step 5: 테스트 통과 확인**

```
node --test tests/calibrator_argument_method.test.mjs
```
Expected: PASS (3건).

- [ ] **Step 6: 전체 테스트**

```
node --test tests/*.test.mjs
```
Expected: 모든 테스트 PASS.

- [ ] **Step 7: 커밋**

```
git add lib/calibrator.ts tests/calibrator_argument_method.test.mjs
git commit -m "feat(calibrator): expose recognizedArgumentMethod in output"
```

---

## Task 6: `turn.responds_to_turn_id` 자동 추론 + insert 헬퍼 확장

**Files:**
- Modify: `lib/queries_v3.ts`
- Modify: `app/api/sessions/[id]/turn/route.ts`
- Create: `tests/turn_responds_to.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/turn_responds_to.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './_setup.mjs';

describe('responds_to_turn_id 추론 로직', () => {
  async function fixture(db) {
    await db.execute(`INSERT INTO members(member_id, real_name, grade, status, created_at) VALUES('20260001','테스트',5,'active',datetime('now'))`);
    await db.execute(`INSERT INTO work_session(id, mode, team_kind, topic, status, current_phase, started_at, last_updated) VALUES('s1','full','solo','t','in_progress','intro',datetime('now'),datetime('now'))`);
    await db.execute(`INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status) VALUES('s1','intro',0,'20260001','active')`);
    const r = await db.execute(`SELECT id FROM slot WHERE work_session_id='s1'`);
    return Number(r.rows[0].id);
  }

  test('직전 assistant turn 없으면 NULL', async () => {
    const db = await createTestDb();
    const slotId = await fixture(db);
    const last = await db.execute({
      sql: `SELECT id FROM turn WHERE slot_id=? AND role='assistant' ORDER BY idx_in_session DESC LIMIT 1`,
      args: [slotId],
    });
    assert.equal(last.rows.length, 0);
  });

  test('학생→AI→학생 순일 때 두 번째 학생 turn은 직전 AI turn id를 가리킨다', async () => {
    const db = await createTestDb();
    const slotId = await fixture(db);
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, timestamp) VALUES(?,0,'student','글1','submit',datetime('now'))`,
      args: [slotId],
    });
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, tone, domain, timestamp) VALUES(?,1,'assistant','피드백1','submit','less-annoying','idea',datetime('now'))`,
      args: [slotId],
    });
    const aR = await db.execute({
      sql: `SELECT id FROM turn WHERE slot_id=? AND role='assistant' ORDER BY idx_in_session DESC LIMIT 1`,
      args: [slotId],
    });
    const lastAssistantId = Number(aR.rows[0].id);
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, responds_to_turn_id, timestamp) VALUES(?,2,'student','글2','submit',?,datetime('now'))`,
      args: [slotId, lastAssistantId],
    });
    const r = await db.execute({
      sql: `SELECT responds_to_turn_id FROM turn WHERE slot_id=? AND idx_in_session=2`,
      args: [slotId],
    });
    assert.equal(Number(r.rows[0].responds_to_turn_id), lastAssistantId);
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/turn_responds_to.test.mjs
```
Expected: 두 테스트 모두 PASS (Task 1에서 컬럼이 이미 추가됨). 본 테스트는 *컬럼 존재 + INSERT/SELECT 정상 동작*만 확인. 라우트 통합 동작은 Step 3 이후에서 검증.

- [ ] **Step 3: `insertStudentTurn`에 `respondsToTurnId` 옵션 추가**

`lib/queries_v3.ts:510-535` 의 `InsertStudentTurnInput` 인터페이스와 함수를 다음과 같이 수정.

인터페이스:
```diff
 export interface InsertStudentTurnInput {
   slotId: number;
   idxInSession: number;
   content: string;
   triggeredBy: V3TriggeredBy;
   helpDomain?: V3HelpDomain;
   relatedDraftId?: number | null;
+  respondsToTurnId?: number | null;
 }
```

함수 본문 SQL과 args 수정:
```ts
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
```

- [ ] **Step 4: `getLatestAssistantTurnInSlot` 헬퍼 추가**

`lib/queries_v3.ts`에서 `listTurns` 함수 *바로 다음*에 추가:

```ts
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
```

- [ ] **Step 5: 라우트에서 자동 추론 + 저장**

`app/api/sessions/[id]/turn/route.ts:17`의 import에 추가:
```ts
import {
  // ... 기존
  getLatestAssistantTurnInSlot,
} from '@/lib/queries_v3';
```

`app/api/sessions/[id]/turn/route.ts:147` 의 `insertStudentTurn` 호출 *바로 앞*에 추가:
```ts
  const respondsToTurnId = await getLatestAssistantTurnInSlot(slot.id);
```

그리고 `insertStudentTurn` 호출 인자에 한 줄 추가:
```diff
   const studentTurn = await insertStudentTurn({
     slotId: slot.id,
     idxInSession: studentIdx,
     content: studentContent,
     triggeredBy: trigger as 'submit' | 'help',
     helpDomain: trigger === 'help' ? (helpDomain ?? undefined) : undefined,
     relatedDraftId: latestDraftId,
+    respondsToTurnId,
   });
```

- [ ] **Step 6: 빌드·테스트**

```
npx tsc --noEmit
node --test tests/*.test.mjs
```
Expected: 모두 PASS.

- [ ] **Step 7: 커밋**

```
git add lib/queries_v3.ts app/api/sessions/[id]/turn/route.ts tests/turn_responds_to.test.mjs
git commit -m "feat(turn): auto-infer responds_to_turn_id on student insert"
```

---

## Task 7: `argumentMethodRecognizer` → persona 한 줄 주입 (라우트)

**Files:**
- Modify: `app/api/sessions/[id]/turn/route.ts`

- [ ] **Step 1: 라우트에서 calibrator 출력 흘려주기**

`app/api/sessions/[id]/turn/route.ts` 의 변수 선언 블록 (`weakestViolationLabel`, `signals` 등이 있는 곳, line 184~189 부근)에 한 줄 추가:
```ts
  let recognizedArgumentMethod:
    | import('@/lib/argument_method_recognizer').RecognizedArgument | null = null;
```

`calibrate(...)` 호출 결과를 받는 블록 (line 231 부근)에서 readyForNext 다음 줄에 추가:
```ts
    recognizedArgumentMethod = calib.recognizedArgumentMethod;
```

- [ ] **Step 2: `buildSystemPrompt` 호출에 필드 한 줄 추가**

`app/api/sessions/[id]/turn/route.ts:294`의 `buildSystemPrompt({...})` 호출에서 `readyForNext` *바로 다음*에 한 줄:
```diff
     readyForNext,
+    recognizedArgumentMethod,
```

- [ ] **Step 3: 빌드 확인**

```
npx tsc --noEmit
```
Expected: 에러 없음.

- [ ] **Step 4: 수동 회귀 — 본론 페이즈 1회 submit**

`.env.local`이 세팅된 상태에서:
```
npm run dev
```
브라우저로 새 세션을 본론까지 진행해 한 문단 submit. 친구의 응답이 친구 어투로 논증 방법 명명을 포함하는지 1회만 시각 확인 (예: "예증 썼네?"). 정밀 자동화 어려움 — 수동 1회로 충분.

- [ ] **Step 5: 커밋**

```
git add app/api/sessions/[id]/turn/route.ts
git commit -m "feat(turn): wire recognizedArgumentMethod → persona system prompt"
```

---

## Task 8: `lib/closure.ts` — `learner_summary`/`parent_summary` 파싱

**Files:**
- Modify: `lib/types.ts` (interface 확장)
- Modify: `lib/closure.ts`
- Create: `tests/closure_parser_summaries.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/closure_parser_summaries.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseClosureResponse } from '../lib/closure.ts';

describe('parseClosureResponse — learner_summary, parent_summary', () => {
  test('두 필드 모두 있는 경우 보존', () => {
    const raw = '```json\n' + JSON.stringify({
      closure_type: 'partial',
      persuasion_pct: 70,
      agent_message: '대충 인정.',
      rationale: {
        structure_assessment: { score: 70, comment: 'ok' },
        content_assessment:   { score: 75, comment: 'ok' },
        feedback_acceptance:  { score: 65, comment: 'ok' },
        persuasion_hook: '결론적으로 나는 네 주장에 70% 확신이 들었어.',
        learner_summary: '주장은 또렷했고 본론 근거도 잘 들었어. 결론을 조금만 다듬자.',
        parent_summary: '철수가 자기 글을 여러 번 다듬는 모습이 보였습니다. 가정에서 짧게 "왜 그렇게 썼니"를 물어봐 주세요.',
        reasoning: 'partial',
      },
    }) + '\n```';
    const out = parseClosureResponse(raw);
    assert.match(out.rationale.learner_summary ?? '', /주장은 또렷/);
    assert.match(out.rationale.parent_summary ?? '', /철수가/);
  });

  test('두 필드 누락 시 빈 문자열 폴백', () => {
    const raw = '```json\n' + JSON.stringify({
      closure_type: 'partial', persuasion_pct: 60, agent_message: 'x',
      rationale: { reasoning: 'r' },
    }) + '\n```';
    const out = parseClosureResponse(raw);
    assert.equal(out.rationale.learner_summary, '');
    assert.equal(out.rationale.parent_summary, '');
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/closure_parser_summaries.test.mjs
```
Expected: 첫 테스트는 undefined → assertion 실패, 두 번째도 undefined != '' 으로 실패.

- [ ] **Step 3: `ClosureRationale` 인터페이스 확장**

`lib/types.ts:180-199` 의 `ClosureRationale` 인터페이스 안, `reasoning?: string;` *바로 앞*에 두 줄 추가:

```ts
  /** v3 신규 — closure 시점 LLM이 생성한 학생용 학습 요약 (3-5문장) */
  learner_summary?: string;
  /** v3 신규 — closure 시점 LLM이 생성한 보호자 단락 (2-3문장) */
  parent_summary?: string;
```

- [ ] **Step 4: `lib/closure.ts` 파서 확장**

`lib/closure.ts:129-138` 의 `rationale` 객체 빌드 직후 두 줄 추가:

```diff
   const rationale: ClosureRationale = {
     structure_assessment: structure,
     content_assessment: content,
     feedback_acceptance: feedback,
     persuasion_hook: persuasionHook,
+    learner_summary:
+      typeof rationaleObj.learner_summary === 'string'
+        ? rationaleObj.learner_summary.trim()
+        : '',
+    parent_summary:
+      typeof rationaleObj.parent_summary === 'string'
+        ? rationaleObj.parent_summary.trim()
+        : '',
     // 호환 필드 — 예전 포맷이 들어오면 그대로
     passed: asStringArray(rationaleObj.passed),
     failed: asStringArray(rationaleObj.failed),
     reasoning: typeof rationaleObj.reasoning === 'string' ? rationaleObj.reasoning : undefined,
   };
```

- [ ] **Step 5: 테스트 통과 확인**

```
node --test tests/closure_parser_summaries.test.mjs
```
Expected: PASS (2건).

- [ ] **Step 6: 커밋**

```
git add lib/types.ts lib/closure.ts tests/closure_parser_summaries.test.mjs
git commit -m "feat(closure): parse learner_summary and parent_summary from rationale"
```

---

## Task 9: `closure_prompt.ts` — LLM 산출 지시 추가

**Files:**
- Modify: `lib/persona/closure_prompt.ts`

- [ ] **Step 1: 세 분기 모두에 산출 지시 추가**

`lib/persona/closure_prompt.ts`에는 세 군데의 `rationale` JSON 스키마 정의가 있다 (team_per_member / team_aggregate / focused / individual). 각 JSON 블록의 `"persuasion_hook": ...` 다음 줄에 두 필드를 추가한다.

individual (default) 분기 — 함수 끝부분의 큰 template literal 안 `"persuasion_hook": "..."` 다음에:

```diff
     "persuasion_hook": "결론적으로 나는 네 주장에 N% 확신이 들었어. 형식의 한 문장 — 위 'Persuasion 훅' 가이드 참고",
+    "learner_summary": "학생용 학습 요약 3-5문장. 강점·보강점 종합. 학습체 어투. raw 점수·헌법 조항·신호 라벨 노출 금지. 비교 표현(또래·이전 자기) 금지.",
+    "parent_summary": "보호자께 드리는 2-3문장. 가정에서의 짧은 대화 제안 1개 포함. 등급·비교 표현 금지. 학생을 평가하기보다 가정 연계의 힌트를 준다.",
     "reasoning": "내가 왜 이 closure_type을 골랐는지 짧게 (1문장 한국어)"
```

focused 분기에도 동일 두 줄 추가 — `"persuasion_hook": "결론적으로 나는 이 ${partLabel}에 N% 확신이 들었어. (한 문장)"` 다음.

team_aggregate 분기에도 동일 — `"persuasion_hook": "팀 글에 대한 % 한 문장"` 다음.

team_per_member 분기에도 동일 — `"persuasion_hook": "이 부분에 대한 % 한 문장"` 다음. 단 이 분기에서는 `parent_summary`는 *팀 결과 메타*로 의미가 약하므로 다음 변형 라벨을 사용:
```diff
+    "learner_summary": "${memberLabel}이 쓴 부분에 대한 학습 요약 2-4문장.",
+    "parent_summary": "${memberLabel}의 보호자/교사께 드리는 한두 문장. 가정 연계 힌트 1개."
```

- [ ] **Step 2: 빌드·전체 테스트**

```
npx tsc --noEmit
node --test tests/*.test.mjs
```
Expected: PASS.

- [ ] **Step 3: 수동 회귀 — closure 1회 실행**

`.env.local`에 `ANTHROPIC_API_KEY`가 있다면 dev 서버에서 1회 세션 끝까지 마쳐 closure 호출 → `closure.rationale_json` 안에 `learner_summary` / `parent_summary` 둘 다 비어있지 않은지 admin 페이지 또는 DB 콘솔로 1회 확인. 비어 있으면 LLM이 누락한 것이므로 프롬프트 강조 강화 검토.

- [ ] **Step 4: 커밋**

```
git add lib/persona/closure_prompt.ts
git commit -m "feat(closure-prompt): instruct LLM to produce learner_summary and parent_summary"
```

---

## Task 10: `<ArgumentMethodCard />` 컴포넌트

**Files:**
- Create: `components/result/ArgumentMethodCard.tsx`

- [ ] **Step 1: 구현 (UI 컴포넌트는 TDD 생략, 시각 확인)**

Create `components/result/ArgumentMethodCard.tsx`:

```tsx
'use client';

interface BodyParagraphArgument {
  paragraphIdx: number;     // 0-based
  label: string | null;     // '예증' | '부연' | '비유' | '방법 제시' | '인과' | null
}

const LABEL_GLOSS: Record<string, string> = {
  '예증': '사례 들기',
  '부연': '풀어쓰기',
  '비유': '빗대기',
  '방법 제시': '방법 보이기',
  '인과': '까닭 쓰기',
};

const ALL_LABELS = ['부연', '예증', '비유', '방법 제시', '인과'] as const;

export function ArgumentMethodCard({
  paragraphs,
}: {
  paragraphs: BodyParagraphArgument[];
}) {
  const used = new Set(paragraphs.map((p) => p.label).filter(Boolean));
  const unused = ALL_LABELS.filter((l) => !used.has(l));
  if (paragraphs.length === 0) return null;

  return (
    <section className="rounded-3xl border-2 border-amber-200 bg-amber-50 px-5 py-4 mb-6 fade-in">
      <h3 className="font-display text-lg text-amber-800 mb-3">📝 내가 쓴 글쓰기 방법</h3>
      <p className="text-sm text-stone-700 mb-2">본론에서 이런 논증 방법을 썼어:</p>
      <div className="flex flex-wrap gap-2">
        {paragraphs.map((p) => (
          <div
            key={p.paragraphIdx}
            className="rounded-xl bg-white border border-amber-200 px-3 py-1.5 text-sm"
          >
            {p.paragraphIdx + 1}문단 · <b>{p.label ?? '분류 불가'}</b>
            {p.label && LABEL_GLOSS[p.label] ? (
              <span className="text-stone-500 ml-1">({LABEL_GLOSS[p.label]})</span>
            ) : null}
          </div>
        ))}
      </div>
      {unused.length > 0 && (
        <p className="text-xs text-stone-500 mt-3 pt-2 border-t border-dashed border-amber-200">
          다음번에 써볼 만한 방법: {unused.join(', ')}
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 2: 타입체크**

```
npx tsc --noEmit
```
Expected: 에러 없음.

- [ ] **Step 3: 커밋**

```
git add components/result/ArgumentMethodCard.tsx
git commit -m "feat(ui): ArgumentMethodCard for result page metacognitive recap"
```

---

## Task 11: `<RebuttalChainCard />` 컴포넌트

**Files:**
- Create: `components/result/RebuttalChainCard.tsx`

- [ ] **Step 1: 구현**

Create `components/result/RebuttalChainCard.tsx`:

```tsx
'use client';

export interface RebuttalItem {
  /** 친구가 짚어준 한 줄 요약 (assistant turn 직전의 weakest_violation_label 기반) */
  challenge: string;
  /** 받아들였는지 여부 — true: ✓, false: · (미반영), null: 분류 불가 */
  resolved: boolean | null;
}

export function RebuttalChainCard({ items }: { items: RebuttalItem[] }) {
  if (items.length === 0) return null;
  const total = items.filter((i) => i.resolved !== null).length;
  const accepted = items.filter((i) => i.resolved === true).length;

  return (
    <section className="rounded-3xl border-2 border-amber-200 bg-amber-50 px-5 py-4 mb-6 fade-in">
      <h3 className="font-display text-lg text-amber-800 mb-3">💬 친구가 짚어준 부분 · 내가 다듬은 것</h3>
      <ul className="space-y-2">
        {items.map((it, i) => (
          <li
            key={i}
            className="bg-white border border-amber-200 rounded-xl px-3 py-2 text-sm"
          >
            <span
              className={
                it.resolved === true
                  ? 'text-emerald-700 font-bold mr-2'
                  : it.resolved === false
                    ? 'text-rose-700 font-bold mr-2'
                    : 'text-stone-400 mr-2'
              }
            >
              {it.resolved === true ? '✓' : it.resolved === false ? '·' : '?'}
            </span>
            {it.challenge}
          </li>
        ))}
      </ul>
      {total > 0 && (
        <p className="text-xs text-stone-600 mt-3 pt-2 border-t border-dashed border-amber-200">
          친구가 {total}번 짚어줬고, 그중 {accepted}번을 받아들여서 글이 좋아졌어.
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 2: 타입체크**

```
npx tsc --noEmit
```

- [ ] **Step 3: 커밋**

```
git add components/result/RebuttalChainCard.tsx
git commit -m "feat(ui): RebuttalChainCard for challenge↔response summary"
```

---

## Task 12: 결과 페이지에 3카드 + `<DetailsEntryCard />` 통합

**Files:**
- Create: `components/result/DetailsEntryCard.tsx`
- Modify: `app/result/[sessionId]/page.tsx`
- Modify: `lib/queries_v3.ts` (per-session 신규 aggregator 쿼리)

- [ ] **Step 1: `<DetailsEntryCard />` 생성**

Create `components/result/DetailsEntryCard.tsx`:

```tsx
'use client';

export function DetailsEntryCard({ sessionId }: { sessionId: string }) {
  return (
    <section className="rounded-3xl border-2 border-sky-200 bg-sky-50 px-5 py-4 mb-6 fade-in">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-lg text-sky-900">🔍 자세한 분석</h3>
          <p className="text-sm text-sky-800 mt-0.5">
            평가 기준별 세부 내용 보기 · 인쇄용 카드
          </p>
          <p className="text-xs text-stone-500 mt-1">
            관리자/교사가 열 경우 추가 정보가 보입니다.
          </p>
        </div>
        <a
          href={`/result/${sessionId}/details`}
          className="rounded-2xl bg-sky-600 hover:bg-sky-700 text-white px-4 py-2 text-sm font-bold whitespace-nowrap"
        >
          자세히 보기 →
        </a>
      </div>
    </section>
  );
}
```

- [ ] **Step 2: 데이터 추출 — turn API 응답에 충분한 정보가 있는지 확인**

`/api/sessions/[id]` 응답에는 `turns: TurnRow[]` 가 이미 포함 (route line 31-33). turn에는 `phase`, `paragraph_idx`, `role`, `triggered_by`, `weakest_violation_label`, `curriculum_signals_json`이 있어 클라이언트에서 다음 두 가지 계산 가능:
1. 본론 paragraph별 `argument_method_label` — committed body turn의 assistant turn 중 `curriculum_signals_json.argument_method_label` 읽기.
2. Rebuttal 체인 — 본론 페이즈의 submit-trigger assistant turn 시퀀스에서 `weakest_violation_label`이 *다음* assistant turn에서 변하면 resolved=true, 같으면 resolved=false.

별도 API 추가 없이 *클라이언트에서 파생*. 추가 쿼리 없음.

- [ ] **Step 3: 결과 페이지 통합**

`app/result/[sessionId]/page.tsx` 상단 import에 추가:
```ts
import { ArgumentMethodCard } from '@/components/result/ArgumentMethodCard';
import { RebuttalChainCard, type RebuttalItem } from '@/components/result/RebuttalChainCard';
import { DetailsEntryCard } from '@/components/result/DetailsEntryCard';
```

기존 component 내, `closureMeta = ...` 라인 *바로 다음*에 헬퍼 계산 추가:

```ts
  // ─── 신규 카드용 파생 데이터 ───
  const bodyParaArgs = (() => {
    const out: { paragraphIdx: number; label: string | null }[] = [];
    const seen = new Set<number>();
    for (const t of data.turns) {
      if (t.phase !== 'body' || t.role !== 'assistant' || t.triggered_by !== 'submit') continue;
      const pidx = t.paragraph_idx ?? 0;
      if (seen.has(pidx)) continue;
      let label: string | null = null;
      const raw = (t as unknown as { curriculum_signals_json?: string | null }).curriculum_signals_json;
      if (raw) {
        try {
          const cur = JSON.parse(raw);
          if (cur?.phase === 'body' && typeof cur.argument_method_label === 'string') {
            label = cur.argument_method_label;
          }
        } catch { /* ignore */ }
      }
      out.push({ paragraphIdx: pidx, label });
      seen.add(pidx);
    }
    return out.sort((a, b) => a.paragraphIdx - b.paragraphIdx);
  })();

  const rebuttalItems: RebuttalItem[] = (() => {
    const list: RebuttalItem[] = [];
    const bodyAssistant = data.turns
      .filter((t) => t.phase === 'body' && t.role === 'assistant' && t.triggered_by === 'submit')
      .map((t) => ({
        label: (t as unknown as { weakest_violation_label?: string | null }).weakest_violation_label ?? null,
      }));
    for (let i = 0; i < bodyAssistant.length - 1; i++) {
      const cur = bodyAssistant[i].label;
      const next = bodyAssistant[i + 1].label;
      if (!cur) continue;
      let resolved: boolean | null = null;
      if (next === null) resolved = null;
      else if (next === cur) resolved = false;
      else resolved = true;
      list.push({ challenge: cur, resolved });
    }
    return list;
  })();
```

기존 3축 평가 `<section>` 닫힘 *바로 뒤* (즉 팀모드 per_member 섹션 시작 전)에 두 카드 삽입:

```tsx
        {/* 신규 — 메타인지 회고 */}
        <ArgumentMethodCard paragraphs={bodyParaArgs} />
        <RebuttalChainCard items={rebuttalItems} />
```

그리고 기존 "📜 네가 쓴 글" 섹션 *바로 뒤*, 하단 persuasion 훅 *앞*에 `<DetailsEntryCard sessionId={sessionId} />` 삽입.

- [ ] **Step 4: dev 서버에서 시각 확인**

```
npm run dev
```
완료된 기존 세션 1건의 `/result/<id>` 페이지에서 세 카드가 보이는지 확인. 본론 0문단 세션이면 두 카드 자동 숨김 검증.

- [ ] **Step 5: 커밋**

```
git add components/result/DetailsEntryCard.tsx app/result/[sessionId]/page.tsx
git commit -m "feat(result): insert argument method, rebuttal chain, details entry cards"
```

---

## Task 13: `/result/[sessionId]/details` 페이지 + proxy 게이트

**Files:**
- Create: `app/result/[sessionId]/details/page.tsx`
- Modify: `proxy.ts`

- [ ] **Step 1: proxy 매처 확장**

`proxy.ts:40-41` 의 `matcher` 배열에 한 줄 추가:

```diff
 export const config = {
-  matcher: ['/admin/:path*', '/api/admin/:path*'],
+  matcher: ['/admin/:path*', '/api/admin/:path*', '/result/:sessionId/details'],
 };
```

그리고 `proxy` 함수 안 `isAdminPath` 판정에 한 줄 추가:
```diff
   const isAdminPath =
-    pathname.startsWith('/admin') || pathname.startsWith('/api/admin');
+    pathname.startsWith('/admin')
+    || pathname.startsWith('/api/admin')
+    || /^\/result\/[^/]+\/details$/.test(pathname);
   if (!isAdminPath) return NextResponse.next();
```

- [ ] **Step 2: details 페이지 생성**

Create `app/result/[sessionId]/details/page.tsx`:

```tsx
'use client';

import { use, useEffect, useState } from 'react';
import type { TurnRow } from '@/lib/types';

interface SessionResponse {
  session: { id: string; topic: string; persona_name?: string; grade?: number };
  turns: TurnRow[];
  closure: { rationale_json: string; agent_message: string; persuasion_pct: number | null } | null;
}

export default function DetailsPage({ params }: { params: Promise<{ sessionId: string }> }) {
  const { sessionId } = use(params);
  const [data, setData] = useState<SessionResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/sessions/${sessionId}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? '세션 로드 실패');
        if (!cancelled) setData(body);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { cancelled = true; };
  }, [sessionId]);

  if (err) return <main className="p-8 text-rose-600 text-sm">{err}</main>;
  if (!data) return <main className="p-8 text-stone-500 text-sm">불러오는 중…</main>;

  const bodyAssistant = data.turns.filter(
    (t) => t.phase === 'body' && t.role === 'assistant' && t.triggered_by === 'submit'
  );

  return (
    <main className="p-6 max-w-4xl mx-auto bg-stone-50 min-h-screen">
      <h1 className="font-display text-2xl text-stone-800 mb-4">🔍 자세한 분석</h1>
      <p className="text-sm text-stone-600 mb-6">
        세션 ID <code className="font-mono">{sessionId}</code> · 관리자/교사 전용
      </p>

      <section className="bg-white rounded-2xl border border-stone-200 p-5 mb-6">
        <h2 className="font-bold text-stone-800 mb-3">본론 문단별 논증 분석</h2>
        <table className="w-full text-sm">
          <thead className="text-xs text-stone-500">
            <tr><th className="text-left py-1">문단</th><th className="text-left py-1">논증 방법</th><th className="text-left py-1">정합성(주제)</th><th className="text-left py-1">정합성(앞 문단)</th></tr>
          </thead>
          <tbody>
            {bodyAssistant.map((t, i) => {
              let label = '—', a = '—', b = '—';
              const raw = (t as unknown as { curriculum_signals_json?: string | null }).curriculum_signals_json;
              if (raw) {
                try {
                  const cur = JSON.parse(raw);
                  if (cur?.phase === 'body') {
                    label = cur.argument_method_label ?? '분류 불가';
                    a = typeof cur.appropriateness_to_thesis === 'number' ? cur.appropriateness_to_thesis.toFixed(2) : '—';
                    b = typeof cur.appropriateness_to_preceding === 'number' ? cur.appropriateness_to_preceding.toFixed(2) : '—';
                  }
                } catch { /* ignore */ }
              }
              return (
                <tr key={t.id ?? i} className="border-t border-stone-100">
                  <td className="py-1">{(t.paragraph_idx ?? 0) + 1}문단</td>
                  <td className="py-1">{label}</td>
                  <td className="py-1 tabular-nums">{a}</td>
                  <td className="py-1 tabular-nums">{b}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="bg-white rounded-2xl border border-stone-200 p-5 mb-6">
        <h2 className="font-bold text-stone-800 mb-3">친구 짚음 ↔ 학생 대응 (turn chain)</h2>
        <ol className="text-sm space-y-2">
          {data.turns
            .filter((t) => t.phase === 'body')
            .map((t) => (
              <li key={t.id} className="border-l-4 border-stone-200 pl-3">
                <div className="text-xs text-stone-500">
                  #{t.idx} · {t.role} · {t.triggered_by ?? '—'}
                  {(t as unknown as { weakest_violation_label?: string | null }).weakest_violation_label
                    ? ` · 약점: ${(t as unknown as { weakest_violation_label: string }).weakest_violation_label}`
                    : ''}
                </div>
                <div className="text-stone-700 whitespace-pre-wrap">{t.content}</div>
              </li>
            ))}
        </ol>
      </section>

      <section className="bg-white rounded-2xl border border-stone-200 p-5 mb-6">
        <h2 className="font-bold text-stone-800 mb-3">Closure rationale (raw)</h2>
        <pre className="bg-stone-100 p-3 rounded text-xs overflow-x-auto whitespace-pre-wrap">
{data.closure ? JSON.stringify(JSON.parse(data.closure.rationale_json), null, 2) : '(없음)'}
        </pre>
      </section>
    </main>
  );
}
```

- [ ] **Step 3: dev 서버 회귀**

```
npm run dev
```
비로그인 상태에서 `/result/<id>/details` 접근 → `/admin/login`으로 redirect 되는지 확인. 로그인 후 페이지가 보이는지 확인.

- [ ] **Step 4: 커밋**

```
git add proxy.ts app/result/[sessionId]/details/page.tsx
git commit -m "feat(result): admin-gated /result/[id]/details page"
```

---

## Task 14: `lib/reports/aggregator.ts`

**Files:**
- Create: `lib/reports/aggregator.ts`
- Create: `tests/reports_aggregator.test.mjs`

- [ ] **Step 1: 실패 테스트 작성**

Create `tests/reports_aggregator.test.mjs`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('lib/reports/aggregator', () => {
  test('함수 export 존재', async () => {
    const mod = await import('../lib/reports/aggregator.ts');
    assert.equal(typeof mod.aggregateSessionReport, 'function');
  });

  test('빈 turns/closure에서도 안전한 기본값 반환', async () => {
    const { computeReportSlots } = await import('../lib/reports/aggregator.ts');
    const out = computeReportSlots({
      session: { id: 's1', topic: 'T', started_at: '2026-05-15T00:00:00Z', last_updated: '2026-05-15T00:00:00Z' },
      member: { real_name: '테스트', nickname: null, grade: 5 },
      turns: [],
      drafts: [],
      slots: [],
      closure: null,
    });
    assert.equal(out.helpRequestCount, 0);
    assert.equal(out.revisionCount, 0);
    assert.equal(out.bodyParagraphArgumentCounts['예증'] ?? 0, 0);
    assert.equal(out.rebuttalChain.length, 0);
    assert.equal(out.learnerSummary, '');
    assert.equal(out.parentSummary, '');
    assert.equal(out.canRenderPage2, false);
  });

  test('본론 2문단 + 도움 1회면 canRenderPage2=true', async () => {
    const { computeReportSlots } = await import('../lib/reports/aggregator.ts');
    const out = computeReportSlots({
      session: { id: 's1', topic: 'T', started_at: '2026-05-15T00:00:00Z', last_updated: '2026-05-15T00:30:00Z' },
      member: { real_name: '테스트', nickname: null, grade: 5 },
      turns: [
        { phase: 'body', paragraph_idx: 0, role: 'student', triggered_by: 'help', id: 1, slot_id: 1, idx_in_session: 0, content: '', timestamp: '' },
      ],
      drafts: [],
      slots: [
        { phase: 'body', paragraph_idx: 0, status: 'committed' },
        { phase: 'body', paragraph_idx: 1, status: 'committed' },
      ],
      closure: null,
    });
    assert.equal(out.bodyParagraphCount, 2);
    assert.equal(out.helpRequestCount, 1);
    assert.equal(out.canRenderPage2, true);
  });
});
```

- [ ] **Step 2: 테스트 실행 — 실패 확인**

```
node --test tests/reports_aggregator.test.mjs
```
Expected: 모듈 미존재로 실패.

- [ ] **Step 3: 구현**

Create `lib/reports/aggregator.ts`:

```ts
import { db } from '@/lib/db';
import {
  getWorkSession,
  listAllTurnsForSession,
  getCommittedDraftsAll,
  listClosures,
} from '@/lib/queries_v3';
import type { TurnRow, ClosureRationale } from '@/lib/types';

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
      if (cur?.phase === 'body' && typeof cur.argument_method_label === 'string' && ALL_LABELS.includes(cur.argument_method_label)) {
        argCounts[cur.argument_method_label] = (argCounts[cur.argument_method_label] ?? 0) + 1;
      }
    } catch { /* ignore */ }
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
    } catch { /* ignore */ }
  }

  const canRenderPage2 =
    bodyParagraphCount > 1
    || helpRequestCount > 0
    || rebuttalChain.length > 0;

  return {
    sessionId: session.id,
    topic: session.topic,
    studentName: member.nickname ?? member.real_name,
    grade: member.grade,
    startedAt: session.started_at,
    durationMinutes: totalTimeMinutes,
    draft: { intro: '', body: '', conclusion: '', title: undefined },  // aggregator()에서 채움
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

/** DB에서 데이터를 모아 computeReportSlots에 흘려준다. 라우트가 호출. */
export async function aggregateSessionReport(sessionId: string): Promise<ReportSlots | null> {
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
  const ownerRow = ownerR.rows[0] as unknown as { real_name?: string; nickname?: string | null; grade?: number } | undefined;
  const draft = await getCommittedDraftsAll(sessionId);

  const slots = computeReportSlots({
    session: {
      id: session.id, topic: session.topic,
      started_at: session.started_at, last_updated: session.last_updated,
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
          persuasion_pct: closure.persuasion_pct,
          agent_message: closure.agent_message,
          rationale_json: closure.rationale_json,
        }
      : null,
  });
  slots.draft = { ...draft };
  return slots;
}
```

- [ ] **Step 4: 테스트 통과 확인**

```
node --test tests/reports_aggregator.test.mjs
```
Expected: PASS (3건).

- [ ] **Step 5: 전체 테스트**

```
node --test tests/*.test.mjs
```
Expected: PASS.

- [ ] **Step 6: 커밋**

```
git add lib/reports/aggregator.ts tests/reports_aggregator.test.mjs
git commit -m "feat(reports): session aggregator — pure compute + DB fetch"
```

---

## Task 15: `lib/reports/template.tsx` + `/admin/sessions/[id]/report` 페이지

**Files:**
- Create: `lib/reports/template.tsx`
- Create: `app/admin/sessions/[id]/report/page.tsx`

- [ ] **Step 1: 템플릿 생성**

Create `lib/reports/template.tsx`:

```tsx
import type { ReportSlots } from './aggregator';

export function ReportTemplate({ slots }: { slots: ReportSlots }) {
  return (
    <>
      <style>{`
        @page { size: A4; margin: 18mm; }
        body { font-family: 'Noto Sans KR', system-ui, sans-serif; color: #1c1917; }
        .report-page { width: 100%; min-height: calc(297mm - 36mm); page-break-after: always; font-size: 11px; line-height: 1.6; }
        .report-page:last-child { page-break-after: auto; }
        .rb-section { margin-bottom: 14px; }
        .rb-h1 { font-size: 18px; font-weight: 700; }
        .rb-h2 { font-size: 11px; font-weight: 700; border-left: 4px solid #292524; padding-left: 6px; margin-bottom: 6px; }
        .rb-card { background: #fff; border: 1px solid #d6d3d1; border-radius: 6px; padding: 10px; }
        .rb-bar { background: #e7e5e4; height: 5px; border-radius: 3px; margin: 4px 0; overflow: hidden; }
        .rb-bar > div { height: 100%; border-radius: 3px; }
        .rb-grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; font-size: 9px; }
        .rb-grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 6px; font-size: 9px; }
        .rb-table { width: 100%; font-size: 9px; border-collapse: collapse; }
        .rb-table th, .rb-table td { padding: 4px 6px; border-top: 1px solid #e7e5e4; text-align: left; }
        .rb-footer { border-top: 1px solid #d6d3d1; margin-top: 14px; padding-top: 6px; font-size: 8px; color: #a8a29e; text-align: center; }
        .rb-screen-only { display: block; }
        @media print { .rb-screen-only { display: none; } }
      `}</style>

      {/* Page 1 */}
      <div className="report-page">
        <div className="rb-section" style={{ borderBottom: '2px solid #292524', paddingBottom: 10 }}>
          <div style={{ fontSize: 9, color: '#78716c', letterSpacing: 1 }}>CLASSMATES · 글쓰기 학습 분석</div>
          <div className="rb-h1">주장글쓰기 학습 보고서</div>
        </div>

        <div className="rb-grid-4 rb-section" style={{ fontSize: 10 }}>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>학생</div><b>{slots.studentName}</b></div>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>학년</div>{slots.grade}학년</div>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>작성일</div>{slots.startedAt.slice(0, 10)}</div>
          <div><div style={{ fontSize: 8, color: '#78716c' }}>소요 시간</div>{slots.totalTimeMinutes}분</div>
        </div>

        <div className="rb-section" style={{ background: '#fef3c7', borderLeft: '3px solid #ca8a04', padding: '8px 10px' }}>
          <div style={{ fontSize: 8, color: '#92400e' }}>주제</div>
          <b>{slots.topic}</b>
        </div>

        <div className="rb-section">
          <div className="rb-h2">📝 학습 요약</div>
          <p>{slots.learnerSummary || '(요약이 생성되지 않았습니다.)'}</p>
        </div>

        <div className="rb-section">
          <div className="rb-h2">📊 평가 영역별 결과</div>
          <div className="rb-grid-3">
            <ScoreCard label="글의 짜임" score={slots.structureScore} color="#0369a1" comment={slots.structureComment} />
            <ScoreCard label="아이디어·내용" score={slots.contentScore} color="#047857" comment={slots.contentComment} />
            <ScoreCard label="피드백 수용" score={slots.feedbackScore} color="#a16207" comment={slots.feedbackComment} />
          </div>
          <div style={{ fontSize: 9, color: '#57534e', marginTop: 6, padding: '6px 8px', background: '#f5f5f4', borderRadius: 4 }}>
            <b>AI 친구의 최종 코멘트</b> · {slots.agentMessage || '(코멘트 없음)'}
          </div>
        </div>

        <div className="rb-section">
          <div className="rb-h2">📜 학생이 쓴 글</div>
          <div className="rb-card" style={{ fontSize: 9, lineHeight: 1.7 }}>
            {slots.draft.title && <div style={{ textAlign: 'center', fontWeight: 700, fontSize: 11, marginBottom: 6 }}>{slots.draft.title}</div>}
            <div style={{ color: '#78716c', fontSize: 8 }}>서론</div>
            <div style={{ marginBottom: 4, whiteSpace: 'pre-wrap' }}>{slots.draft.intro}</div>
            <div style={{ color: '#78716c', fontSize: 8 }}>본론</div>
            <div style={{ marginBottom: 4, whiteSpace: 'pre-wrap' }}>{slots.draft.body}</div>
            <div style={{ color: '#78716c', fontSize: 8 }}>결론</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{slots.draft.conclusion}</div>
          </div>
        </div>

        <div className="rb-footer">Page 1{slots.canRenderPage2 ? ' / 2' : ''} · 본 보고서는 AI 평가 결과를 바탕으로 자동 생성되었습니다.</div>
      </div>

      {/* Page 2 (optional) */}
      {slots.canRenderPage2 && (
        <div className="report-page">
          <div className="rb-section" style={{ borderBottom: '1px solid #d6d3d1', paddingBottom: 6 }}>
            <div style={{ fontSize: 9, color: '#78716c' }}>CLASSMATES · 학습 보고서 — 세부 분석</div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>{slots.studentName} · {slots.topic}</div>
          </div>

          <div className="rb-section">
            <div className="rb-h2">🚶 글쓰기 여정</div>
            <div className="rb-grid-4">
              <Kpi label="총 작성 시간" value={`${slots.totalTimeMinutes}분`} />
              <Kpi label="수정 횟수" value={`${slots.revisionCount}회`} />
              <Kpi label="도움 요청" value={`${slots.helpRequestCount}회`} />
              <Kpi label="본론 문단" value={`${slots.bodyParagraphCount}문단`} />
            </div>
          </div>

          <div className="rb-section">
            <div className="rb-h2">📝 본론에서 쓴 논증 방법</div>
            <div className="rb-card">
              {(['부연','예증','비유','방법 제시','인과'] as const).map((label) => {
                const count = slots.bodyParagraphArgumentCounts[label] ?? 0;
                const used = count > 0;
                const pct = used ? Math.max(20, count * 30) : 0;
                return (
                  <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 9, opacity: used ? 1 : 0.5, marginBottom: 4 }}>
                    <div style={{ width: 60 }}>{label}</div>
                    <div className="rb-bar" style={{ flex: 1 }}>
                      <div style={{ background: '#0284c7', width: `${pct}%` }} />
                    </div>
                    <div style={{ width: 30, textAlign: 'right' }}>{used ? `${count}회` : '—'}</div>
                  </div>
                );
              })}
              {slots.argumentMethodsUnused.length > 0 && (
                <div style={{ fontSize: 8, color: '#57534e', marginTop: 8, paddingTop: 6, borderTop: '1px dashed #e7e5e4' }}>
                  다음 글쓰기에서 시도해볼 만한 방법: <b>{slots.argumentMethodsUnused.join(', ')}</b>
                </div>
              )}
            </div>
          </div>

          <div className="rb-section">
            <div className="rb-h2">💬 AI 친구의 짚음과 학생의 대응</div>
            <table className="rb-table">
              <thead style={{ background: '#f5f5f4' }}>
                <tr><th>친구가 짚어준 부분</th><th>학생의 대응</th></tr>
              </thead>
              <tbody>
                {slots.rebuttalChain.map((r, i) => (
                  <tr key={i}>
                    <td>{r.challenge}</td>
                    <td style={{ color: r.resolved === true ? '#047857' : r.resolved === false ? '#9f1239' : '#a8a29e' }}>
                      {r.resolved === true ? '✓ 받아들임' : r.resolved === false ? '· 미반영' : '— 분류 불가'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rb-section" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <div style={{ background: '#ecfeff', border: '1px solid #67e8f9', borderRadius: 6, padding: 10 }}>
              <div style={{ fontSize: 9, fontWeight: 700, color: '#155e75' }}>🎯 다음 글쓰기 제안</div>
              <div style={{ fontSize: 9, color: '#164e63', marginTop: 4 }}>{slots.learnerSummary || '(요약 없음)'}</div>
            </div>
            <div style={{ background: '#fef3c7', border: '1px solid #fde047', borderRadius: 6, padding: 10 }}>
              <div style={{ fontSize: 9, fontWeight: 700, color: '#713f12' }}>👨‍👩‍👧 보호자께</div>
              <div style={{ fontSize: 9, color: '#713f12', marginTop: 4 }}>{slots.parentSummary || '(요약 없음)'}</div>
            </div>
          </div>

          <div className="rb-footer">Page 2 / 2 · 본 보고서는 학생 학습 자료입니다.</div>
        </div>
      )}
    </>
  );
}

function ScoreCard({ label, score, color, comment }: { label: string; score: number | null; color: string; comment: string }) {
  return (
    <div className="rb-card">
      <div style={{ fontWeight: 700 }}>{label}</div>
      <div className="rb-bar"><div style={{ background: color, width: `${score ?? 0}%` }} /></div>
      <div style={{ fontSize: 8, color: '#57534e' }}>{comment || '—'}</div>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rb-card">
      <div style={{ color: '#78716c', fontSize: 7 }}>{label}</div>
      <b style={{ fontSize: 13 }}>{value}</b>
    </div>
  );
}
```

- [ ] **Step 2: 리포트 라우트 생성**

Create `app/admin/sessions/[id]/report/page.tsx`:

```tsx
import { aggregateSessionReport } from '@/lib/reports/aggregator';
import { ReportTemplate } from '@/lib/reports/template';
import { notFound } from 'next/navigation';

export default async function ReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const slots = await aggregateSessionReport(id);
  if (!slots) notFound();

  return (
    <main className="bg-white">
      <div className="rb-screen-only" style={{ padding: 24, borderBottom: '1px solid #e7e5e4', background: '#f5f5f4' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', maxWidth: 800, margin: '0 auto' }}>
          <div>
            <h1 style={{ fontWeight: 700 }}>A4 학습 보고서 미리보기</h1>
            <p style={{ fontSize: 12, color: '#57534e' }}>"🖨 인쇄·PDF로 저장" 버튼을 누르면 인쇄 대화상자가 열립니다.</p>
          </div>
          <button
            type="button"
            id="rb-print-btn"
            style={{ background: '#2563eb', color: '#fff', padding: '8px 16px', borderRadius: 8, fontSize: 14, fontWeight: 700 }}
          >
            🖨 인쇄·PDF로 저장
          </button>
        </div>
      </div>
      <div style={{ maxWidth: '210mm', margin: '0 auto', padding: 24 }}>
        <ReportTemplate slots={slots} />
      </div>
      <script dangerouslySetInnerHTML={{ __html: `
        document.addEventListener('DOMContentLoaded', () => {
          const btn = document.getElementById('rb-print-btn');
          if (btn) btn.addEventListener('click', () => window.print());
        });
      `}} />
    </main>
  );
}
```

- [ ] **Step 3: 빌드·dev 회귀**

```
npx tsc --noEmit
npm run dev
```
완료된 세션 1건의 `/admin/sessions/<id>/report` 접속 — admin 로그인 후 두 페이지 A4 미리보기 보이는지, "인쇄·PDF로 저장" 클릭 시 print dialog 뜨는지 확인.

- [ ] **Step 4: 커밋**

```
git add lib/reports/template.tsx app/admin/sessions/[id]/report/page.tsx
git commit -m "feat(reports): A4 print template + admin report route"
```

---

## Task 16: admin 회원 상세 페이지에 "상세 분석" / "보고서 PDF" 버튼

**Files:**
- Modify: `app/admin/members/[memberId]/page.tsx`

- [ ] **Step 1: 현재 페이지 구조 확인**

```
grep -n "sessions\|button\|Link" app/admin/members/[memberId]/page.tsx | head -30
```

세션 리스트 렌더링 부분을 찾는다(보통 `sessions.map` 블록).

- [ ] **Step 2: 세션 행에 두 버튼 삽입**

세션 한 행을 렌더하는 JSX 블록 안, 기존 "결과 보기" 또는 유사 버튼 옆에 두 링크 추가:

```tsx
              <a
                href={`/result/${s.id}/details`}
                target="_blank"
                rel="noopener"
                className="rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 px-3 py-1 text-xs font-bold"
              >
                상세 분석
              </a>
              <a
                href={`/admin/sessions/${s.id}/report`}
                target="_blank"
                rel="noopener"
                className="rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 px-3 py-1 text-xs font-bold"
              >
                보고서 PDF
              </a>
```

(둘 다 새 탭 — 학생 화면 흐름을 가리지 않기 위함.)

- [ ] **Step 3: dev 회귀**

```
npm run dev
```
관리자 로그인 후 `/admin/members/<memberId>` 접속 → 각 세션 행에 두 버튼 보이고 새 탭으로 정상 열리는지 확인.

- [ ] **Step 4: 전체 테스트**

```
node --test tests/*.test.mjs
```
Expected: PASS.

- [ ] **Step 5: 커밋**

```
git add app/admin/members/[memberId]/page.tsx
git commit -m "feat(admin): add details and PDF report buttons to member sessions"
```

---

## Self-Review (작성자용 체크리스트)

스펙 항목별 매핑 — 빠진 게 있으면 작업을 추가하라.

| 스펙 항목 | 구현 위치 |
|---|---|
| §0 A1 논증 방식 실시간 인지 | Task 2 (recognizer), Task 4 (hint), Task 5 (calibrator), Task 7 (라우트 와이어링) |
| §0 A2 메타인지 회고 카드 | Task 10·11·12 |
| §0 A3 반박–재반박 추적 | Task 1 (스키마), Task 6 (라우트 자동 추론) |
| §0 B1 `/details` 라우트 | Task 13 |
| §0 B2 A4 리포트 | Task 14 (aggregator), Task 15 (template+route), Task 16 (admin 버튼) |
| §1 UX 라이팅 헌법 | Task 10·11·14 카피 + Task 9 LLM 프롬프트 지시 |
| §2.1 컬럼 추가 | Task 1 |
| §2.2 closure JSON 확장 | Task 8 (파서), Task 9 (프롬프트) |
| §4.1 인지 로직 | Task 2 |
| §4.2 persona 지시 라인 | Task 4 |
| §4.3 responds_to_turn_id 자동 추론 | Task 6 |
| §4.4 closure 프롬프트 확장 | Task 9 |
| §4.5 결과 페이지 카드 배치 | Task 12 |
| §4.6 `/details` 페이지 | Task 13 |
| §4.7 `/admin/sessions/[id]/report` | Task 15 |
| §5.1 신규 카드 카피 | Task 10·11·12 |
| §6 발급·인증 흐름 | Task 13 (proxy), Task 16 (버튼) |
| §8 마이그레이션 | Task 1 |
| §9 범위 외 | 명시적으로 *작업 없음* (확인) |

플레이스홀더 스캔: "TBD"/"TODO"/"…will be"/"add appropriate"/"similar to" 패턴 부재 확인.

타입 일관성: `RecognizedArgument`(Task 2), `CalibrationOutput.recognizedArgumentMethod`(Task 5), `PersonaContext.recognizedArgumentMethod`(Task 4), `ClosureRationale.learner_summary`/`parent_summary`(Task 8) — 이름이 모든 태스크에서 동일함을 확인.

---

## 실행 안내

스펙 §10에 명시된 결정 사항이 모두 본 계획의 태스크에 반영되어 있습니다. 두 가지 실행 옵션을 제안합니다.

**1. Subagent-Driven (권장)** — 태스크마다 새 서브에이전트 발사, 사이에 리뷰. 빠른 반복.

**2. Inline Execution** — 본 세션에서 일괄 실행, 체크포인트마다 리뷰.

어느 방식으로 진행할까요?
