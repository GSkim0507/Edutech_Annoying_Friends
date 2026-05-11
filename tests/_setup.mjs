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
  const stmts = splitSqlStatements(cleaned);

  for (const s of stmts) {
    await db.execute(s);
  }
  return db;
}

/**
 * SQL을 문장 단위로 쪼갠다. BEGIN...END 블록 안의 세미콜론은 무시 (TRIGGER 호환).
 */
export function splitSqlStatements(sql) {
  const stmts = [];
  let buf = '';
  let depth = 0;
  const lines = sql.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (/\bBEGIN\b/i.test(trimmed)) depth++;
    if (/\bEND\b/i.test(trimmed)) depth--;
    buf += line + '\n';
    if (depth === 0 && buf.trimEnd().endsWith(';')) {
      const s = buf.trim().replace(/;$/, '').trim();
      if (s.length > 0) stmts.push(s);
      buf = '';
    }
  }
  // 남은 buffer (세미콜론 없이 끝난 경우)
  const tail = buf.trim();
  if (tail.length > 0) stmts.push(tail);
  return stmts;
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
