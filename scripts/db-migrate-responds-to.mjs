import { createClient } from '@libsql/client';

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!url) {
  console.error('❌ TURSO_DATABASE_URL is not set. Run with --env-file=.env.local');
  process.exit(1);
}

const db = createClient({ url, authToken });

console.log(`\n⚠️  Adding turn.responds_to_turn_id on:\n   ${url}\n`);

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
