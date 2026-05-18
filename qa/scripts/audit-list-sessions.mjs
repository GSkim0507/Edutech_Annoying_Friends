// List recent sessions with key meta for selecting audit samples.
import { createClient } from '@libsql/client';
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

const r = await db.execute(`
  SELECT ws.id, ws.mode, ws.team_kind, ws.current_phase, ws.started_at, ws.last_updated, ws.topic,
         (SELECT COUNT(*) FROM slot s WHERE s.work_session_id = ws.id) as nslots,
         (SELECT COUNT(*) FROM turn t JOIN slot s ON s.id=t.slot_id WHERE s.work_session_id = ws.id) as nturns,
         (SELECT COUNT(*) FROM turn t JOIN slot s ON s.id=t.slot_id WHERE s.work_session_id=ws.id AND s.phase='body' AND t.role='assistant' AND t.triggered_by='submit') as body_assist,
         (SELECT COUNT(*) FROM closure c WHERE c.work_session_id = ws.id) as nclosures
  FROM work_session ws
  ORDER BY ws.started_at DESC
  LIMIT 60`);
console.log('id\tmode\tteam\tphase\tstarted\tbody_assist\tnturns\tnclosures\ttopic');
for (const row of r.rows) {
  console.log([row.id, row.mode, row.team_kind, row.current_phase, String(row.started_at).slice(0,16), row.body_assist, row.nturns, row.nclosures, String(row.topic||'').slice(0,40)].join('\t'));
}
