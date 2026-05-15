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
    await db.execute(`INSERT INTO members(member_id, real_name, grade, status, created_at) VALUES('20260001','테스트',5,'active',datetime('now'))`);
    await db.execute(`INSERT INTO work_session(id, mode, team_kind, topic, status, current_phase, started_at, last_updated) VALUES('s1','full','solo','t','in_progress','intro',datetime('now'),datetime('now'))`);
    await db.execute(`INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status) VALUES('s1','intro',0,'20260001','active')`);
    const slotR = await db.execute(`SELECT id FROM slot WHERE work_session_id='s1'`);
    const slotId = Number(slotR.rows[0].id);
    await db.execute({
      sql: `INSERT INTO turn(slot_id, idx_in_session, role, content, triggered_by, responds_to_turn_id, timestamp) VALUES(?,?,?,?,?,?,datetime('now'))`,
      args: [slotId, 0, 'student', 'hello', 'submit', null],
    });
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
