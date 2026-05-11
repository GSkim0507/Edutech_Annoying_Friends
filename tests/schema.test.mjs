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
    for (const t of [
      'sessions',
      'draft_revisions',
      'turns',
      'calibrations',
      'phase_paragraph_commits',
      'closures',
    ]) {
      assert.equal(await tableExists(db, t), false, `${t} should NOT exist`);
    }
  });
});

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
    await db.execute({
      sql: `INSERT INTO members(member_id, real_name, grade, status, created_at)
            VALUES ('20260001', '박재현', 6, 'active', '2026-05-11T00:00:00Z')`,
    });
    await db.execute({
      sql: `INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
            VALUES ('s1', 'full', 'team', 't', 'in_progress', '2026-05-11T00:00:00Z', '2026-05-11T00:00:00Z')`,
    });
    // team_aggregate scope에 member_id가 있으면 거부
    await assert.rejects(
      db.execute({
        sql: `INSERT INTO closure(work_session_id, scope, member_id, closure_type, persuasion_pct, agent_message, rationale_json, created_at)
              VALUES ('s1', 'team_aggregate', '20260001', 'full', 80, 'msg', '{}', '2026-05-11T00:00:00Z')`,
      })
    );
    // individual scope에 member_id가 NULL이면 거부
    await assert.rejects(
      db.execute({
        sql: `INSERT INTO closure(work_session_id, scope, member_id, closure_type, persuasion_pct, agent_message, rationale_json, created_at)
              VALUES ('s1', 'individual', NULL, 'full', 80, 'msg', '{}', '2026-05-11T00:00:00Z')`,
      })
    );
  });
});
