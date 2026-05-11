import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDb } from './_setup.mjs';
import { importV2Json } from '../scripts/import-v2-json.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(__dirname, 'fixtures/v2-sample.json');

async function seedMember(db) {
  await db.execute({
    sql: `INSERT INTO members(member_id, real_name, grade, status, created_at)
          VALUES ('20260001', '박재현', 6, 'active', '2026-05-11T00:00:00Z')`,
  });
  return '20260001';
}

describe('import-v2-json', () => {
  test('imports v2 sample and creates correct row counts', async () => {
    const db = await createTestDb();
    const ownerMemberId = await seedMember(db);
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId });

    const ws = await db.execute({
      sql: `SELECT * FROM work_session WHERE id = ?`,
      args: [raw.session.id],
    });
    assert.equal(ws.rows.length, 1);
    assert.equal(ws.rows[0].mode, 'full');
    assert.equal(ws.rows[0].team_kind, 'solo');
    assert.equal(ws.rows[0].topic, raw.session.topic);
    assert.equal(ws.rows[0].title, raw.session.title);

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
    assert.equal(closures.rows[0].member_id, ownerMemberId);
  });

  test('calibrations are merged into assistant turns', async () => {
    const db = await createTestDb();
    const ownerMemberId = await seedMember(db);
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId });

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
    const ownerMemberId = await seedMember(db);
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId });

    const r = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM slot
            WHERE work_session_id = ? AND status = 'committed' AND committed_draft_id IS NOT NULL`,
      args: [raw.session.id],
    });
    assert.equal(Number(r.rows[0].cnt), raw.phase_commits.length);
  });

  test('owner_member_id is set on every non-skipped slot', async () => {
    const db = await createTestDb();
    const ownerMemberId = await seedMember(db);
    const raw = JSON.parse(fs.readFileSync(FIXTURE, 'utf-8'));
    await importV2Json(db, raw, { ownerMemberId });

    const r = await db.execute({
      sql: `SELECT COUNT(*) AS cnt FROM slot
            WHERE work_session_id = ? AND owner_member_id = ?`,
      args: [raw.session.id, ownerMemberId],
    });
    assert.equal(Number(r.rows[0].cnt), 6);
  });
});
