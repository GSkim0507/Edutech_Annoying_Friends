# Plan A: v3 DB Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** v3 데이터베이스 토대를 구축한다 — 새 스키마(6개 테이블), 타입, foundational 쿼리, v2 → v3 마이그레이션 스크립트, v2 JSON 임포트 유틸. 모두 격리된 환경에서 테스트로 검증.

**Architecture:** SQLite/libsql 위에 새 v3 스키마를 올리고, 기존 v2 테이블은 마이그레이션 스크립트로 DROP한다. SQLite는 ENUM이 없으므로 TEXT + CHECK 제약을 쓰고, C5(owner 불변)는 SQLite TRIGGER로 구현. TS 코드(`lib/types_v3.ts`, `lib/queries_v3.ts`)는 후속 Plan B+에서 API 라우트가 사용한다. 본 Plan에서는 컴파일 가능성만 확인. 테스트는 `node --test`로 `.mjs` 파일에서 실 DB에 직접 작동.

**Tech Stack:**
- Next.js 16 / TypeScript 5 (기존)
- @libsql/client (Turso/SQLite) (기존)
- node:test (Node 20+ 내장, 추가 설치 없음)
- 기존 마이그레이션 패턴 (`scripts/db-migrate-v2.mjs`)

**Spec 참조**: `docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md`

**중요**: 본 Plan 완료 후 기존 API 라우트(`app/api/sessions/...`)는 일시적으로 컴파일 에러를 가질 수 있다. 이는 Plan B(API 마이그레이션)에서 해소된다. Plan A의 합격 기준은 "DB 레이어 + 임포트 유틸이 테스트를 통과한다"이다.

---

## 파일 구조

| 파일 | 책임 |
|---|---|
| `data/schema.sql` (REPLACE) | v3 DDL — 6개 테이블 + CHECK + TRIGGER |
| `lib/types_v3.ts` (NEW) | v3 row 타입 + ENUM 리터럴 |
| `lib/queries_v3.ts` (NEW) | foundational 쿼리 (members/work_session/slot/draft/turn/closure) |
| `scripts/db-migrate-v3.mjs` (NEW) | v2 DROP + v3 CREATE (기존 db-migrate-v2 패턴) |
| `scripts/import-v2-json.mjs` (NEW) | v2 JSON 파일 → v3 INSERT |
| `tests/_setup.mjs` (NEW) | 테스트 DB 헬퍼 (file:./test-v3.db) |
| `tests/schema.test.mjs` (NEW) | 스키마·CHECK·TRIGGER 검증 |
| `tests/import-v2.test.mjs` (NEW) | 박재현 JSON 임포트 roundtrip |
| `package.json` (MODIFY) | `db:migrate-v3`, `db:import-v2-json`, `test` 스크립트 |

---

## Task 1: 테스트 인프라 + 첫 smoke test

**Files:**
- Create: `tests/_setup.mjs`
- Create: `tests/smoke.test.mjs`
- Modify: `package.json` (add `test` script)

- [ ] **Step 1.1: 테스트 헬퍼 작성**

```javascript
// tests/_setup.mjs
import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

/**
 * 매 테스트마다 깨끗한 in-memory DB를 만들고 schema.sql을 적용한다.
 * @returns {Promise<import('@libsql/client').Client>}
 */
export async function createTestDb() {
  const db = createClient({ url: ':memory:' });

  // SQLite는 PRAGMA foreign_keys를 명시적으로 켜야 한다
  await db.execute('PRAGMA foreign_keys = ON');

  const schemaPath = path.join(projectRoot, 'data/schema.sql');
  if (!fs.existsSync(schemaPath)) return db;  // schema 없을 때도 client는 반환

  const raw = fs.readFileSync(schemaPath, 'utf-8');
  const cleaned = raw.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
  const stmts = cleaned.split(';').map(s => s.trim()).filter(s => s.length > 0);

  for (const s of stmts) {
    await db.execute(s);
  }
  return db;
}

/**
 * 특정 테이블의 컬럼 목록을 반환한다 (SQLite PRAGMA).
 */
export async function listColumns(db, tableName) {
  const r = await db.execute(`PRAGMA table_info(${tableName})`);
  return r.rows.map(row => row.name);
}

/**
 * 특정 테이블이 존재하는지 확인한다.
 */
export async function tableExists(db, tableName) {
  const r = await db.execute({
    sql: `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
    args: [tableName],
  });
  return r.rows.length > 0;
}
```

- [ ] **Step 1.2: smoke test 작성**

```javascript
// tests/smoke.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './_setup.mjs';

test('libsql in-memory client works', async () => {
  const db = await createTestDb();
  const r = await db.execute('SELECT 1 AS n');
  assert.equal(r.rows[0].n, 1);
});
```

- [ ] **Step 1.3: package.json에 test 스크립트 추가**

`package.json`의 `"scripts"` 객체에 추가 (기존 스크립트는 유지):

```json
"test": "node --test tests/"
```

- [ ] **Step 1.4: 테스트 실행 — smoke 통과 확인**

Run: `npm test`
Expected: `# pass 1` 또는 비슷한 출력. 실패 없음.

- [ ] **Step 1.5: Commit**

```bash
git add tests/_setup.mjs tests/smoke.test.mjs package.json
git commit -m "test: add node:test infrastructure with libsql in-memory helper"
```

---

## Task 2: v3 스키마 — schema.test.mjs 부터

**Files:**
- Create: `tests/schema.test.mjs`
- Modify: `data/schema.sql` (REPLACE 전체)

- [ ] **Step 2.1: 6개 테이블 존재 검증 테스트**

```javascript
// tests/schema.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, tableExists, listColumns } from './_setup.mjs';

describe('v3 schema — 6 tables exist', () => {
  for (const t of ['members', 'work_session', 'slot', 'draft', 'turn', 'closure']) {
    test(`table ${t} exists`, async () => {
      const db = await createTestDb();
      assert.equal(await tableExists(db, t), true, `${t} should exist`);
    });
  }

  test('legacy v2 tables do not exist', async () => {
    const db = await createTestDb();
    for (const t of ['sessions', 'draft_revisions', 'turns', 'calibrations', 'phase_paragraph_commits', 'closures']) {
      assert.equal(await tableExists(db, t), false, `${t} should NOT exist`);
    }
  });
});
```

- [ ] **Step 2.2: 테스트 실행 — 실패 확인**

Run: `npm test`
Expected: schema.test.mjs의 모든 테스트가 FAIL (schema.sql이 아직 v2이므로).

- [ ] **Step 2.3: schema.sql 전체 REPLACE — v3 DDL 작성**

`data/schema.sql` 전체를 아래 내용으로 교체:

```sql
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
  created_at TEXT NOT NULL,
  CHECK (status IN ('active', 'pending', 'archived')),
  CHECK (length(member_id) = 8)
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
  timestamp TEXT NOT NULL,
  CHECK (role IN ('student', 'assistant')),
  CHECK (triggered_by IN ('submit', 'help')),
  CHECK (help_domain IS NULL OR help_domain IN ('idea', 'writing', 'both')),
  CHECK (tone IS NULL OR tone IN ('less-annoying', 'annoying')),
  CHECK (domain IS NULL OR domain IN ('idea', 'writing')),
  FOREIGN KEY (slot_id) REFERENCES slot(id) ON DELETE CASCADE,
  FOREIGN KEY (related_draft_id) REFERENCES draft(id)
);

CREATE INDEX IF NOT EXISTS idx_turn_slot ON turn(slot_id, idx_in_session);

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
```

- [ ] **Step 2.4: 테스트 재실행 — 모두 통과 확인**

Run: `npm test`
Expected: `tests/schema.test.mjs` PASS, smoke도 PASS.

- [ ] **Step 2.5: 컬럼 보존 검증 테스트 추가**

`tests/schema.test.mjs` 끝에 추가:

```javascript
describe('v3 schema — key columns present', () => {
  test('members has 8-digit id constraint', async () => {
    const db = await createTestDb();
    const cols = await listColumns(db, 'members');
    assert.ok(cols.includes('member_id'));
    assert.ok(cols.includes('status'));

    // 8자리 미만 ID 거부 확인
    await assert.rejects(
      db.execute({
        sql: `INSERT INTO members(member_id, real_name, grade, status, created_at)
              VALUES (?, ?, ?, ?, ?)`,
        args: ['1234567', '테스트', 6, 'active', '2026-05-11T00:00:00Z'],
      })
    );
  });

  test('work_session enforces mode/focus_part CHECK', async () => {
    const db = await createTestDb();
    // mode=focused면 focus_part 필수
    await assert.rejects(
      db.execute({
        sql: `INSERT INTO work_session(id, mode, focus_part, team_kind, topic, status, started_at, last_updated)
              VALUES (?, 'focused', NULL, 'solo', 't', 'in_progress', ?, ?)`,
        args: ['s1', '2026-05-11T00:00:00Z', '2026-05-11T00:00:00Z'],
      })
    );
    // mode=full이면 focus_part NULL이어야
    await assert.rejects(
      db.execute({
        sql: `INSERT INTO work_session(id, mode, focus_part, team_kind, topic, status, started_at, last_updated)
              VALUES (?, 'full', 'body', 'solo', 't', 'in_progress', ?, ?)`,
        args: ['s2', '2026-05-11T00:00:00Z', '2026-05-11T00:00:00Z'],
      })
    );
  });

  test('closure enforces scope/member_id consistency', async () => {
    const db = await createTestDb();
    // team_aggregate면 member_id NULL
    await assert.rejects(
      db.execute({
        sql: `INSERT INTO members(member_id, real_name, grade, status, created_at)
              VALUES ('20260001', '박재현', 6, 'active', '2026-05-11T00:00:00Z')`,
      }).then(() =>
        db.execute({
          sql: `INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
                VALUES ('s1', 'full', 'team', 't', 'in_progress', '2026-05-11T00:00:00Z', '2026-05-11T00:00:00Z')`,
        })
      ).then(() =>
        db.execute({
          sql: `INSERT INTO closure(work_session_id, scope, member_id, closure_type, persuasion_pct, agent_message, rationale_json, created_at)
                VALUES ('s1', 'team_aggregate', '20260001', 'full', 80, 'msg', '{}', '2026-05-11T00:00:00Z')`,
        })
      )
    );
  });
});
```

- [ ] **Step 2.6: 테스트 실행 — 모두 PASS 확인**

Run: `npm test`
Expected: 모두 PASS.

- [ ] **Step 2.7: Commit**

```bash
git add data/schema.sql tests/schema.test.mjs
git commit -m "feat(db): v3 schema — 6 tables + CHECK + C5 trigger"
```

---

## Task 3: C5 trigger 동작 테스트

**Files:**
- Modify: `tests/schema.test.mjs` (append)

- [ ] **Step 3.1: C5 trigger 동작 테스트 작성**

`tests/schema.test.mjs` 끝에 추가:

```javascript
describe('C5: slot owner immutable after committed', () => {
  async function seedCommittedSlot(db) {
    await db.execute(`
      INSERT INTO members(member_id, real_name, grade, status, created_at)
      VALUES ('20260001', '박재현', 6, 'active', '2026-05-11T00:00:00Z')
    `);
    await db.execute(`
      INSERT INTO members(member_id, real_name, grade, status, created_at)
      VALUES ('20260002', '김민지', 6, 'active', '2026-05-11T00:00:00Z')
    `);
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', '주제', 'in_progress', '2026-05-11T00:00:00Z', '2026-05-11T00:00:00Z')
    `);
    const r = await db.execute(`
      INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
      VALUES ('s1', 'intro', 0, '20260001', 'committed') RETURNING id
    `);
    return Number(r.rows[0].id);
  }

  test('UPDATE owner of committed slot is rejected', async () => {
    const db = await createTestDb();
    const slotId = await seedCommittedSlot(db);
    await assert.rejects(
      db.execute({
        sql: `UPDATE slot SET owner_member_id = ? WHERE id = ?`,
        args: ['20260002', slotId],
      }),
      /C5/
    );
  });

  test('UPDATE owner of pending slot is allowed', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, grade, status, created_at)
      VALUES ('20260001', '박재현', 6, 'active', '2026-05-11T00:00:00Z')
    `);
    await db.execute(`
      INSERT INTO members(member_id, real_name, grade, status, created_at)
      VALUES ('20260002', '김민지', 6, 'active', '2026-05-11T00:00:00Z')
    `);
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', '주제', 'in_progress', '2026-05-11T00:00:00Z', '2026-05-11T00:00:00Z')
    `);
    const r = await db.execute(`
      INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
      VALUES ('s1', 'intro', 0, '20260001', 'pending') RETURNING id
    `);
    const slotId = Number(r.rows[0].id);
    await db.execute({
      sql: `UPDATE slot SET owner_member_id = ? WHERE id = ?`,
      args: ['20260002', slotId],
    });
    const after = await db.execute({ sql: `SELECT owner_member_id FROM slot WHERE id = ?`, args: [slotId] });
    assert.equal(after.rows[0].owner_member_id, '20260002');
  });
});
```

- [ ] **Step 3.2: 테스트 실행 — 두 테스트 모두 PASS 확인**

Run: `npm test`
Expected: 모든 테스트 PASS.

- [ ] **Step 3.3: Commit**

```bash
git add tests/schema.test.mjs
git commit -m "test(db): verify C5 trigger behavior"
```

---

## Task 4: 마이그레이션 스크립트 (v2 → v3)

**Files:**
- Create: `scripts/db-migrate-v3.mjs`

- [ ] **Step 4.1: 마이그레이션 스크립트 작성**

기존 `scripts/db-migrate-v2.mjs` 패턴을 따라 작성:

```javascript
// scripts/db-migrate-v3.mjs
import { createClient } from '@libsql/client';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url) {
  console.error('❌ TURSO_DATABASE_URL is not set. Run with --env-file=.env.local');
  process.exit(1);
}

const db = createClient({ url, authToken });

// v1, v2 모든 테이블 + v3에서 새로 만들 테이블도 안전하게 DROP
const DROP_TABLES = [
  'closures',
  'calibrations',
  'phase_paragraph_commits',
  'phase_commits',
  'turns',
  'draft_revisions',
  'sessions',
  // v3 자체도 재실행 안전성 위해 drop
  'closure',
  'turn',
  'draft',
  'slot',
  'work_session',
  'members',
];

const DROP_TRIGGERS = ['trg_slot_owner_immutable'];

console.log(`\n⚠️  Migrating to v3 on:\n   ${url}\n`);

for (const trg of DROP_TRIGGERS) {
  try {
    await db.execute(`DROP TRIGGER IF EXISTS ${trg}`);
    console.log(`   ✓ DROP TRIGGER ${trg}`);
  } catch (e) {
    console.warn(`   ⚠ DROP TRIGGER ${trg}: ${e.message}`);
  }
}

for (const t of DROP_TABLES) {
  try {
    await db.execute(`DROP TABLE IF EXISTS ${t}`);
    console.log(`   ✓ DROP ${t}`);
  } catch (e) {
    console.warn(`   ⚠ DROP ${t}: ${e.message}`);
  }
}

const schemaPath = path.join(projectRoot, 'data/schema.sql');
const raw = fs.readFileSync(schemaPath, 'utf-8');
const cleaned = raw.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
const stmts = cleaned.split(';').map(s => s.trim()).filter(s => s.length > 0);

console.log(`\n🚀 Creating v3 schema (${stmts.length} statements)\n`);
let ok = 0;
for (const s of stmts) {
  try {
    await db.execute(s);
    const preview = s.replace(/\s+/g, ' ').slice(0, 70);
    console.log(`   ✓ ${preview}${s.length > 70 ? '...' : ''}`);
    ok++;
  } catch (e) {
    console.error(`   ✗ ${s.slice(0, 70)}\n     ${e.message}`);
    process.exit(1);
  }
}

console.log(`\n✅ Migrated ${ok} statements successfully.\n`);
```

- [ ] **Step 4.2: package.json에 스크립트 추가**

`"scripts"`에 추가:

```json
"db:migrate-v3": "node --env-file=.env.local scripts/db-migrate-v3.mjs"
```

- [ ] **Step 4.3: 실 DB에 마이그레이션 시험 실행**

(env.local에 TURSO_DATABASE_URL이 설정되어 있어야 함. 개발 DB여야 함 — 운영 DB이면 백업 먼저.)

Run: `npm run db:migrate-v3`
Expected: 모든 DROP/CREATE 메시지 ✓, 마지막에 `✅ Migrated N statements successfully.`

- [ ] **Step 4.4: Commit**

```bash
git add scripts/db-migrate-v3.mjs package.json
git commit -m "feat(db): db-migrate-v3 script (drop v2 + create v3)"
```

---

## Task 5: v3 TypeScript 타입 정의

**Files:**
- Create: `lib/types_v3.ts`

- [ ] **Step 5.1: 타입 파일 작성**

```typescript
// lib/types_v3.ts
// v3 schema와 1:1 대응. v2 lib/types.ts와 공존 (Plan B에서 통합 예정).
// spec: docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md

// ─── ENUM 리터럴 타입 ───
export type V3Phase = 'intro' | 'body' | 'conclusion' | 'title' | 'done';
export type V3SlotPhase = 'intro' | 'body' | 'conclusion' | 'title';  // slot에는 done 없음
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
export type V3DraftSource = 'student_write' | 'student_revise' | 'committed' | 'regress_uncommit';
export type V3ClosureType = 'full' | 'partial' | 'impasse';
export type V3ClosureScope = 'individual' | 'team_aggregate' | 'team_per_member';

// ─── DB row 타입 ───
export interface MemberRow {
  member_id: string;                // 8자리: YYYY + 4
  real_name: string;
  nickname: string | null;
  grade: number;
  status: V3MemberStatus;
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
```

- [ ] **Step 5.2: TypeScript 컴파일 검증**

Run: `npx tsc --noEmit`
Expected: `lib/types_v3.ts` 관련 에러 없음. (기존 `lib/types.ts`나 기타 v2 코드 에러는 무시 가능 — Plan B에서 해소.)

- [ ] **Step 5.3: Commit**

```bash
git add lib/types_v3.ts
git commit -m "feat(types): v3 row types + enum literals"
```

---

## Task 6: v3 foundational 쿼리 모듈

**Files:**
- Create: `lib/queries_v3.ts`

- [ ] **Step 6.1: 쿼리 모듈 작성 (members)**

```typescript
// lib/queries_v3.ts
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
  V3SlotStatus,
  V3MemberStatus,
  V3Role,
  V3TriggeredBy,
  V3HelpDomain,
  V3Tone,
  V3Domain,
  V3DraftSource,
  V3ClosureType,
  V3ClosureScope,
} from './types_v3';

// ─── members ───

/**
 * 다음 사용할 member_id를 생성한다.
 * format: YYYY + 4자리 (0001~9999)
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
  const r = await db.execute({ sql: `SELECT * FROM members WHERE member_id = ?`, args: [memberId] });
  return (r.rows[0] as unknown as MemberRow) ?? null;
}

export async function listActiveMembers(): Promise<MemberRow[]> {
  const r = await db.execute({ sql: `SELECT * FROM members WHERE status = 'active' ORDER BY member_id` });
  return r.rows as unknown as MemberRow[];
}

export async function activateMember(memberId: string): Promise<void> {
  await db.execute({
    sql: `UPDATE members SET status = 'active' WHERE member_id = ?`,
    args: [memberId],
  });
}
```

- [ ] **Step 6.2: work_session 쿼리 추가**

(같은 파일에 이어서)

```typescript
// ─── work_session ───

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
  const r = await db.execute({ sql: `SELECT * FROM work_session WHERE id = ?`, args: [id] });
  return (r.rows[0] as unknown as WorkSessionRow) ?? null;
}

export async function touchWorkSession(id: string): Promise<void> {
  await db.execute({ sql: `UPDATE work_session SET last_updated = ? WHERE id = ?`, args: [now(), id] });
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
```

- [ ] **Step 6.3: slot 쿼리 추가**

```typescript
// ─── slot ───

export async function createSlot(
  workSessionId: string,
  phase: V3SlotPhase,
  paragraphIdx: number,
  ownerMemberId: string | null
): Promise<SlotRow> {
  const r = await db.execute({
    sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
          VALUES (?, ?, ?, ?, ?) RETURNING *`,
    args: [workSessionId, phase, paragraphIdx, ownerMemberId, ownerMemberId === null ? 'skipped' : 'pending'],
  });
  return r.rows[0] as unknown as SlotRow;
}

export async function getSlot(slotId: number): Promise<SlotRow | null> {
  const r = await db.execute({ sql: `SELECT * FROM slot WHERE id = ?`, args: [slotId] });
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
  await db.execute({
    sql: `UPDATE slot SET status = 'committed', committed_draft_id = ?, committed_at = ? WHERE id = ?`,
    args: [draftId, now(), slotId],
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
```

- [ ] **Step 6.4: draft / turn / closure 쿼리 추가**

```typescript
// ─── draft ───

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

// ─── turn ───

export interface InsertStudentTurnInput {
  slotId: number;
  idxInSession: number;
  content: string;
  triggeredBy: V3TriggeredBy;
  helpDomain?: V3HelpDomain;
  relatedDraftId?: number | null;
}

export async function insertStudentTurn(input: InsertStudentTurnInput): Promise<TurnV3Row> {
  const r = await db.execute({
    sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by,
                           help_domain, related_draft_id, timestamp)
          VALUES (?, ?, 'student', ?, ?, ?, ?, ?) RETURNING *`,
    args: [input.slotId, input.idxInSession, input.content, input.triggeredBy,
           input.helpDomain ?? null, input.relatedDraftId ?? null, now()],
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
    args: [input.slotId, input.idxInSession, input.content, input.triggeredBy,
           input.relatedDraftId ?? null, input.tone, input.domain,
           input.signalsJson ?? null, input.curriculumSignalsJson ?? null,
           input.weakestViolationLabel ?? null, now()],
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

export async function nextTurnIdx(workSessionId: string): Promise<number> {
  const r = await db.execute({
    sql: `SELECT COALESCE(MAX(t.idx_in_session), -1) AS max_idx
          FROM turn t JOIN slot s ON s.id = t.slot_id
          WHERE s.work_session_id = ?`,
    args: [workSessionId],
  });
  return Number(r.rows[0].max_idx) + 1;
}

// ─── closure ───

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
    args: [input.workSessionId, input.scope, input.memberId, input.closureType,
           input.persuasionPct, input.agentMessage, input.rationaleJson, now()],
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
```

- [ ] **Step 6.5: TypeScript 컴파일 검증**

Run: `npx tsc --noEmit lib/queries_v3.ts lib/types_v3.ts lib/db.ts`

(전체 프로젝트는 v2 의존 코드 때문에 에러가 있을 수 있음 — Plan B에서 해결.)

Expected: `lib/queries_v3.ts` 자체의 타입 에러 없음.

- [ ] **Step 6.6: Commit**

```bash
git add lib/queries_v3.ts
git commit -m "feat(db): v3 foundational queries (members/session/slot/draft/turn/closure)"
```

---

## Task 7: v2 JSON → v3 import 유틸리티

**Files:**
- Create: `scripts/import-v2-json.mjs`
- Create: `tests/import-v2.test.mjs`
- Create: `tests/fixtures/v2-sample.json` (박재현 JSON 복사본)

- [ ] **Step 7.1: 픽스처 파일 준비**

Run:
```bash
mkdir -p tests/fixtures
cp /Users/ks.kim/Downloads/세션__YqsDZGXS7j5_박재현_3.json tests/fixtures/v2-sample.json
```

(Downloads에 없으면 사용자에게 요청. 본 예시는 `_YqsDZGXS7j5` 세션 ID, 박재현, 13개 drafts, 14개 turns, 7개 calibrations, 1개 closure.)

- [ ] **Step 7.2: import 함수 테스트부터 작성**

```javascript
// tests/import-v2.test.mjs
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDb } from './_setup.mjs';
import { importV2Json } from '../scripts/import-v2-json.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, 'fixtures/v2-sample.json');

describe('import-v2-json', () => {
  test('imports v2 sample and creates correct row counts', async () => {
    const db = await createTestDb();
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId: null });

    const ws = await db.execute({ sql: `SELECT * FROM work_session WHERE id = ?`, args: [raw.session.id] });
    assert.equal(ws.rows.length, 1);
    assert.equal(ws.rows[0].mode, 'full');
    assert.equal(ws.rows[0].team_kind, 'solo');
    assert.equal(ws.rows[0].topic, raw.session.topic);

    const slots = await db.execute({
      sql: `SELECT * FROM slot WHERE work_session_id = ? ORDER BY id`,
      args: [raw.session.id],
    });
    // intro/0, body/0, body/1, body/2, conclusion/0, title/0 = 6개
    assert.equal(slots.rows.length, 6);

    const drafts = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM draft d
            JOIN slot s ON s.id = d.slot_id WHERE s.work_session_id = ?`,
      args: [raw.session.id],
    });
    assert.equal(Number(drafts.rows[0].cnt), raw.drafts.length);

    const turns = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM turn t
            JOIN slot s ON s.id = t.slot_id WHERE s.work_session_id = ?`,
      args: [raw.session.id],
    });
    assert.equal(Number(turns.rows[0].cnt), raw.turns.length);

    const closures = await db.execute({
      sql: `SELECT * FROM closure WHERE work_session_id = ?`,
      args: [raw.session.id],
    });
    assert.equal(closures.rows.length, 1);
    assert.equal(closures.rows[0].scope, 'individual');
  });

  test('calibrations are merged into assistant turns', async () => {
    const db = await createTestDb();
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId: null });

    // v2의 calibrations.length 만큼의 assistant turn에 signals_json이 있어야 함
    const r = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM turn t
            JOIN slot s ON s.id = t.slot_id
            WHERE s.work_session_id = ? AND t.role = 'assistant' AND t.signals_json IS NOT NULL`,
      args: [raw.session.id],
    });
    assert.equal(Number(r.rows[0].cnt), raw.calibrations.length);
  });

  test('committed slots reference correct draft', async () => {
    const db = await createTestDb();
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId: null });

    // v2 phase_commits 만큼의 slot이 committed 상태
    const r = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM slot
            WHERE work_session_id = ? AND status = 'committed' AND committed_draft_id IS NOT NULL`,
      args: [raw.session.id],
    });
    assert.equal(Number(r.rows[0].cnt), raw.phase_commits.length);
  });
});
```

- [ ] **Step 7.3: 테스트 실행 — 실패 확인**

Run: `npm test`
Expected: `tests/import-v2.test.mjs` FAIL (`importV2Json` 미정의).

- [ ] **Step 7.4: import 스크립트 작성**

```javascript
// scripts/import-v2-json.mjs
// v2 JSON export를 v3 schema로 import.
// v2 → v3 변환 규칙:
//   - mode='full', team_kind='solo' (v2에는 모드/팀 개념 없음)
//   - drafts/turns/calibrations/phase_commits → 슬롯 단위로 재구성
//   - calibrations의 signals_json 등은 동일 phase·paragraph_idx의 assistant turn에 흡수
//   - closures → closure (scope='individual', member_id=opts.ownerMemberId)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');

/**
 * @param {import('@libsql/client').Client} db
 * @param {object} v2Doc — parsed v2 JSON
 * @param {object} opts
 * @param {string | null} opts.ownerMemberId — 매칭된 회원 ID (null이면 익명 임포트)
 */
export async function importV2Json(db, v2Doc, opts = { ownerMemberId: null }) {
  const session = v2Doc.session;
  const drafts = v2Doc.drafts ?? [];
  const turns = v2Doc.turns ?? [];
  const calibrations = v2Doc.calibrations ?? [];
  const phaseCommits = v2Doc.phase_commits ?? [];
  const closureV2 = v2Doc.closure;

  const ts = (v) => v ?? new Date().toISOString();

  // 1. work_session
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, title, status, current_phase, started_at, last_updated)
          VALUES (?, 'full', NULL, 'solo', ?, ?, ?, ?, ?, ?)`,
    args: [
      session.id,
      session.topic,
      session.title ?? null,
      session.status === 'completed' ? 'completed' : 'in_progress',
      session.current_phase ?? null,
      session.started_at,
      session.last_updated,
    ],
  });

  // 2. slot 생성 — drafts의 unique (phase, paragraph_idx) 조합
  const slotKey = (p, i) => `${p}/${i}`;
  /** @type {Map<string, {phase:string, paragraph_idx:number}>} */
  const slotMap = new Map();
  for (const d of drafts) {
    slotMap.set(slotKey(d.phase, d.paragraph_idx), { phase: d.phase, paragraph_idx: d.paragraph_idx });
  }

  /** @type {Map<string, number>} v2 phase/idx → v3 slot.id */
  const slotIds = new Map();
  for (const [key, { phase, paragraph_idx }] of slotMap) {
    const r = await db.execute({
      sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
            VALUES (?, ?, ?, ?, 'pending') RETURNING id`,
      args: [session.id, phase, paragraph_idx, opts.ownerMemberId],
    });
    slotIds.set(key, Number(r.rows[0].id));
  }

  // 3. drafts 삽입 — v2 draft.id → v3 draft.id 매핑 보관
  /** @type {Map<number, number>} */
  const draftIdMap = new Map();
  // v2 draft 시간순 정렬
  const sortedDrafts = [...drafts].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  for (const d of sortedDrafts) {
    const slotId = slotIds.get(slotKey(d.phase, d.paragraph_idx));
    if (!slotId) continue;
    const r = await db.execute({
      sql: `INSERT INTO draft(slot_id, content, content_hash, source, preceding_turn_id, timestamp)
            VALUES (?, ?, ?, ?, NULL, ?) RETURNING id`,
      args: [slotId, d.content, d.content_hash, d.source, d.timestamp],
    });
    draftIdMap.set(d.id, Number(r.rows[0].id));
  }

  // 4. calibrations index: (phase, paragraph_idx, draft_id) → signals/curriculum/weakest
  // v2 turns가 calibration_id로 연결되어 있으므로 그걸로 직접 매칭
  /** @type {Map<number, {signals: string|null, curriculum: string|null, weakest: string|null}>} */
  const calIndex = new Map();
  for (const c of calibrations) {
    calIndex.set(c.id, {
      signals: c.signals_json ?? null,
      curriculum: c.curriculum_signals_json ?? null,
      weakest: c.weakest_violation_label ?? null,
    });
  }

  // 5. turns 삽입 — calibration이 있으면 컬럼으로 흡수
  const sortedTurns = [...turns].sort((a, b) => a.idx - b.idx);
  for (const t of sortedTurns) {
    const slotId = slotIds.get(slotKey(t.phase, t.paragraph_idx ?? 0));
    if (!slotId) continue;
    const cal = t.calibration_id != null ? calIndex.get(t.calibration_id) : null;
    const relatedDraftV3 = t.related_draft_id != null ? draftIdMap.get(t.related_draft_id) ?? null : null;
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by,
                             help_domain, related_draft_id, tone, domain,
                             signals_json, curriculum_signals_json, weakest_violation_label, timestamp)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        slotId,
        t.idx,
        t.role,
        t.content,
        t.triggered_by ?? 'submit',
        t.help_domain ?? null,
        relatedDraftV3,
        t.tone ?? null,
        t.domain ?? null,
        cal?.signals ?? null,
        cal?.curriculum ?? null,
        cal?.weakest ?? null,
        t.timestamp,
      ],
    });
  }

  // 6. phase_commits → slot.committed_draft_id/committed_at + status='committed'
  for (const pc of phaseCommits) {
    const slotId = slotIds.get(slotKey(pc.phase, pc.paragraph_idx));
    const committedDraftV3 = draftIdMap.get(pc.committed_draft_id);
    if (!slotId || !committedDraftV3) continue;
    await db.execute({
      sql: `UPDATE slot SET status = 'committed', committed_draft_id = ?, committed_at = ? WHERE id = ?`,
      args: [committedDraftV3, pc.committed_at, slotId],
    });
  }

  // 7. closure → closures 배열 (v2는 단수 -> v3는 individual scope 1행)
  if (closureV2) {
    await db.execute({
      sql: `INSERT INTO closure(work_session_id, scope, member_id, closure_type,
                                persuasion_pct, agent_message, rationale_json, created_at)
            VALUES (?, 'individual', ?, ?, ?, ?, ?, ?)`,
      args: [
        session.id,
        opts.ownerMemberId,
        closureV2.closure_type,
        closureV2.persuasion_pct ?? 0,
        closureV2.agent_message,
        typeof closureV2.rationale_json === 'string'
          ? closureV2.rationale_json
          : JSON.stringify(closureV2.rationale_json ?? closureV2.rationale ?? {}),
        closureV2.created_at,
      ],
    });
  }

  return { workSessionId: session.id, slotCount: slotIds.size };
}

// CLI 진입점: node --env-file=.env.local scripts/import-v2-json.mjs path/to/file.json
if (import.meta.url === `file://${process.argv[1]}`) {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error('Usage: node scripts/import-v2-json.mjs <path-to-v2.json>');
    process.exit(1);
  }
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!url) {
    console.error('❌ TURSO_DATABASE_URL is not set.');
    process.exit(1);
  }
  const db = createClient({ url, authToken });
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const result = await importV2Json(db, raw, { ownerMemberId: null });
  console.log(`✅ Imported ${filePath} → work_session ${result.workSessionId} (${result.slotCount} slots)`);
}
```

**중요**: `closure` 행은 `member_id`가 필수일 수 있는데(scope='individual'에서) `opts.ownerMemberId`가 null이면 CHECK 위반. 임포트 시 ownerMemberId를 반드시 받아야 한다 — 기본값으로 null을 허용하면 scope='individual' CHECK가 막는다. **결정: 임포트 시 ownerMemberId가 null이면 closure scope를 'individual'로 만들 수 없으므로, 픽스처 테스트는 dummy member를 먼저 만들고 그 ID를 전달한다.**

- [ ] **Step 7.5: 테스트 보강 — dummy member로 임포트**

`tests/import-v2.test.mjs`의 모든 `await importV2Json(db, raw, { ownerMemberId: null })`를 다음으로 교체:

```javascript
// 임포트 전 dummy member 생성
await db.execute({
  sql: `INSERT INTO members(member_id, real_name, grade, status, created_at)
        VALUES ('20260001', '박재현', 6, 'active', '2026-05-11T00:00:00Z')`,
});
await importV2Json(db, raw, { ownerMemberId: '20260001' });
```

그리고 첫 테스트의 closure 검증 강화:

```javascript
const closures = await db.execute({
  sql: `SELECT * FROM closure WHERE work_session_id = ?`,
  args: [raw.session.id],
});
assert.equal(closures.rows.length, 1);
assert.equal(closures.rows[0].scope, 'individual');
assert.equal(closures.rows[0].member_id, '20260001');
```

- [ ] **Step 7.6: 테스트 재실행 — PASS 확인**

Run: `npm test`
Expected: 모든 테스트 PASS (smoke + schema + import 합쳐서).

- [ ] **Step 7.7: package.json에 import 스크립트 추가**

`"scripts"`에 추가:

```json
"db:import-v2-json": "node --env-file=.env.local scripts/import-v2-json.mjs"
```

- [ ] **Step 7.8: Commit**

```bash
git add scripts/import-v2-json.mjs tests/import-v2.test.mjs tests/fixtures/v2-sample.json package.json
git commit -m "feat(import): v2 JSON → v3 importer with roundtrip test"
```

---

## Task 8: 최종 검증 + README 메모

**Files:**
- Modify: `tests/_setup.mjs` (foreign_keys PRAGMA 확실히)
- Create: `docs/superpowers/notes/v3-migration-runbook.md`

- [ ] **Step 8.1: foreign_keys PRAGMA 확인**

`tests/_setup.mjs`의 `createTestDb`가 이미 `PRAGMA foreign_keys = ON`을 실행하는지 확인 (Step 1.1에서 작성됨). 없으면 추가.

- [ ] **Step 8.2: 마이그레이션 운영 메모 작성**

```markdown
<!-- docs/superpowers/notes/v3-migration-runbook.md -->
# v3 마이그레이션 운영 메모

## 실행 순서

1. 기존 v2 운영 데이터가 있다면 export 먼저:
   ```bash
   # 모든 세션 JSON으로 export (이미 운영 중인 endpoint)
   # GET /api/sessions/[id]/export 를 각 세션마다 호출
   ```

2. 마이그레이션 실행 (개발 DB부터):
   ```bash
   npm run db:migrate-v3
   ```
   - v2 테이블 모두 DROP되고 v3 6개 테이블 + trigger 생성됨
   - **운영 DB 적용 전 반드시 백업**

3. 회원 마스터 시드 (선택):
   - 학기 명단을 미리 INSERT하거나
   - 임포트 단계에서 매칭하면서 회원 등록

4. v2 JSON 일괄 임포트:
   ```bash
   for f in exports/*.json; do
     # ownerMemberId는 admin UI(Plan B)에서 매칭 — CLI는 익명 임포트 안 됨
     # 현재 CLI는 ownerMemberId=null로 동작하므로 closure가 CHECK에서 실패할 수 있음
     # 권장: Plan B의 admin import UI를 통해 매칭 + 임포트
     :
   done
   ```

## 알려진 제약

- `closure` 행은 `scope='individual'`이면 `member_id` 필수. v2 JSON 단독 임포트 시 dummy member 필요. **Plan B 권장**.
- v2 JSON에 `team_members`·`slots`·`closures` 배열이 없는 것은 v3로 변환 시 자동 채워짐 (mode='full', team_kind='solo', slot 생성).
- `regress_uncommit` source는 v3에도 유지 (호환).

## 롤백

스키마 롤백 방법:
1. 백업된 v2 DB로 복원
2. 또는 `git revert <plan-A commit>` 후 `npm run db:migrate-v2`
```

- [ ] **Step 8.3: 최종 테스트 실행**

Run: `npm test`
Expected: 모든 테스트 PASS. 총 약 8-10개 테스트.

- [ ] **Step 8.4: TypeScript 컴파일 확인 (informational)**

Run: `npx tsc --noEmit 2>&1 | head -30`
Expected: `lib/types_v3.ts` / `lib/queries_v3.ts`는 에러 없음. 기존 `lib/queries.ts`, `lib/calibrator.ts`, `lib/closure.ts` 등은 에러 가능 (v2 schema 참조). **Plan B에서 해소.**

- [ ] **Step 8.5: Plan A 완료 commit**

```bash
git add docs/superpowers/notes/v3-migration-runbook.md tests/_setup.mjs
git commit -m "docs: v3 migration runbook + Plan A complete"
```

---

## 완료 후 상태

- ✅ `data/schema.sql`: v3 6개 테이블 + C5 trigger
- ✅ `npm run db:migrate-v3`: 동작
- ✅ `npm test`: 모든 DB·임포트 테스트 PASS
- ✅ `lib/types_v3.ts`, `lib/queries_v3.ts`: 컴파일 가능
- ⚠️ 기존 API 라우트(`app/api/sessions/...`)는 컴파일은 되지만 v2 테이블(sessions/draft_revisions 등)을 참조하므로 **런타임에 실패** — **Plan B에서 v3 surface로 전환**
- ⚠️ Admin UI는 v2 화면 그대로 — **Plan E~G에서 갱신**

---

## Plan B에서 다룰 것 (다음 단계)

1. `lib/queries.ts` 폐기 / 새 v3 surface로 API 라우트 갱신
2. `lib/calibrator.ts`, `lib/closure.ts` v3 자료 흐름으로 갱신
3. `app/api/sessions/*` 라우트들 (create / draft / turn / commit / uncommit / closure / export) v3 동작
4. `app/write/[sessionId]` 학생 글쓰기 페이지 — slot 모델로 동작
5. JSON v3.0 export 형식
6. 기능 면에서 v2 동작과 동등 (모드/팀/타이머 등 새 기능은 Plan C+)

— Plan A 끝 —
