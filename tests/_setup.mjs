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
  if (!fs.existsSync(schemaPath)) return db;

  const raw = fs.readFileSync(schemaPath, 'utf-8');
  const cleaned = raw
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');
  const stmts = cleaned
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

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
  return r.rows.map((row) => row.name);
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
