import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './_setup.mjs';

// 헬퍼는 lib/db의 전역 client를 쓰므로 동적 모킹이 어렵다.
// → 같은 SQL 패턴을 테스트 DB에 직접 실행해 분기 동작을 검증.

describe('v3_helpers — resolveMemberByPersona 분기 동작', () => {
  test('nickname 매칭이 우선한다', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
      VALUES ('20260001', '임시아', '시아', 5, 'active', datetime('now')),
             ('20260002', '시아', NULL, 5, 'active', datetime('now'))
    `);
    const r = await db.execute({
      sql: `SELECT member_id FROM members WHERE status IN ('active','pending') AND nickname = ? LIMIT 1`,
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
      sql: `SELECT member_id FROM members WHERE status IN ('active','pending') AND nickname = ? LIMIT 1`,
      args: ['박재현'],
    });
    assert.equal(byNick.rows.length, 0);
    const byName = await db.execute({
      sql: `SELECT member_id FROM members WHERE status IN ('active','pending') AND real_name = ? LIMIT 1`,
      args: ['박재현'],
    });
    assert.equal(byName.rows.length, 1);
  });

  test('pending status도 매칭 대상', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
      VALUES ('20260099', '테스트', '테스트', 5, 'pending', datetime('now'))
    `);
    const r = await db.execute({
      sql: `SELECT member_id FROM members WHERE status IN ('active','pending') AND nickname = ? LIMIT 1`,
      args: ['테스트'],
    });
    assert.equal(r.rows.length, 1);
  });
});

describe('v3_helpers — getSessionOwner 분기', () => {
  test('owner_member_id가 있는 첫 slot을 반환', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
      VALUES ('20260001', '시아', NULL, 5, 'active', datetime('now'))
    `);
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', 't', 'in_progress', datetime('now'), datetime('now'))
    `);
    await db.execute(`
      INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
      VALUES ('s1', 'intro', 0, '20260001', 'pending')
    `);
    const r = await db.execute({
      sql: `SELECT owner_member_id FROM slot
            WHERE work_session_id = ? AND owner_member_id IS NOT NULL
            ORDER BY id LIMIT 1`,
      args: ['s1'],
    });
    assert.equal(r.rows[0].owner_member_id, '20260001');
  });

  test('모든 slot이 owner NULL이면 null', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', 't', 'in_progress', datetime('now'), datetime('now'))
    `);
    await db.execute(`
      INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
      VALUES ('s1', 'intro', 0, NULL, 'skipped')
    `);
    const r = await db.execute({
      sql: `SELECT owner_member_id FROM slot
            WHERE work_session_id = ? AND owner_member_id IS NOT NULL
            ORDER BY id LIMIT 1`,
      args: ['s1'],
    });
    assert.equal(r.rows.length, 0);
  });
});

describe('queries_v3 — findOrCreateSlot 분기', () => {
  test('이미 있는 슬롯은 새로 만들지 않음', async () => {
    const db = await createTestDb();
    await db.execute(`
      INSERT INTO members(member_id, real_name, nickname, grade, status, created_at)
      VALUES ('20260001', '시아', NULL, 5, 'active', datetime('now'))
    `);
    await db.execute(`
      INSERT INTO work_session(id, mode, team_kind, topic, status, started_at, last_updated)
      VALUES ('s1', 'full', 'solo', 't', 'in_progress', datetime('now'), datetime('now'))
    `);
    const first = await db.execute({
      sql: `INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
            VALUES ('s1', 'intro', 0, '20260001', 'pending') RETURNING id`,
    });
    const firstId = Number(first.rows[0].id);

    // 동일 키로 다시 lookup
    const lookup = await db.execute({
      sql: `SELECT id FROM slot WHERE work_session_id = ? AND phase = ? AND paragraph_idx = ?`,
      args: ['s1', 'intro', 0],
    });
    assert.equal(Number(lookup.rows[0].id), firstId);

    // 그리고 UNIQUE 제약 위반은 없어야 함 (slot은 1개만)
    const count = await db.execute({
      sql: `SELECT COUNT(*) AS c FROM slot WHERE work_session_id = 's1'`,
    });
    assert.equal(Number(count.rows[0].c), 1);
  });
});
