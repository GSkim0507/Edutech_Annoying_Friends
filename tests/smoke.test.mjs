import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb } from './_setup.mjs';

test('libsql in-memory client works', async () => {
  const db = await createTestDb();
  const r = await db.execute('SELECT 1 AS n');
  assert.equal(r.rows[0].n, 1);
});
