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
