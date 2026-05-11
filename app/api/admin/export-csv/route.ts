import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

// CSV 안전 인코딩 — 큰따옴표 escape + 셀 내 줄바꿈 보존 (RFC 4180)
function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s: string;
  if (typeof v === 'string') s = v;
  else if (typeof v === 'object') s = JSON.stringify(v);
  else s = String(v);
  s = s.replace(/\r\n/g, '\n');
  if (/[",\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function rowsToCsv(headers: string[], rows: Record<string, unknown>[]): string {
  const lines: string[] = [];
  lines.push(headers.map(csvCell).join(','));
  for (const r of rows) {
    lines.push(headers.map((h) => csvCell(r[h])).join(','));
  }
  return lines.join('\n');
}

// GET /api/admin/export-csv?table=all  (v3 schema 기반)
//   table=all|sessions|drafts|turns|calibrations|closures|phase_commits|members|slots
//   ('calibrations'·'phase_commits'는 v3에서 별도 테이블 없음 — turn/slot에서 가공)
export async function GET(request: Request) {
  const url = new URL(request.url);
  const table = url.searchParams.get('table') ?? 'all';

  if (table === 'all') {
    const sql = `
      SELECT
        ws.id              AS session_id,
        COALESCE(m.nickname, m.real_name, '(미매핑)') AS persona_name,
        m.grade,
        ws.topic,
        ws.title,
        ws.started_at,
        ws.last_updated,
        CASE ws.status WHEN 'in_progress' THEN 'active' ELSE ws.status END AS status,
        ws.current_phase,
        c.closure_type,
        c.persuasion_pct,
        c.agent_message   AS closure_message,
        c.rationale_json  AS closure_rationale_json,
        c.created_at      AS closure_created_at,
        (SELECT COUNT(*) FROM draft d JOIN slot s2 ON s2.id = d.slot_id
         WHERE s2.work_session_id = ws.id) AS total_drafts,
        (SELECT COUNT(*) FROM turn t JOIN slot s2 ON s2.id = t.slot_id
         WHERE s2.work_session_id = ws.id) AS total_turns,
        (SELECT COUNT(*) FROM turn t JOIN slot s2 ON s2.id = t.slot_id
         WHERE s2.work_session_id = ws.id AND t.role = 'student') AS student_turns,
        (SELECT COUNT(*) FROM turn t JOIN slot s2 ON s2.id = t.slot_id
         WHERE s2.work_session_id = ws.id AND t.role = 'student' AND t.triggered_by = 'help') AS help_turns,
        (SELECT COUNT(*) FROM turn t JOIN slot s2 ON s2.id = t.slot_id
         WHERE s2.work_session_id = ws.id AND t.role = 'student' AND t.triggered_by = 'submit') AS submit_turns,
        (SELECT COUNT(*) FROM turn t JOIN slot s2 ON s2.id = t.slot_id
         WHERE s2.work_session_id = ws.id AND t.role = 'assistant' AND t.signals_json IS NOT NULL) AS total_calibrations
      FROM work_session ws
      LEFT JOIN slot s ON s.work_session_id = ws.id AND s.owner_member_id IS NOT NULL
      LEFT JOIN members m ON m.member_id = s.owner_member_id
      LEFT JOIN closure c ON c.work_session_id = ws.id AND c.scope = 'individual'
      GROUP BY ws.id
      ORDER BY ws.last_updated DESC
    `;
    const result = await db.execute(sql);
    const rows = result.rows.map((r) => r as unknown as Record<string, unknown>);
    const headers = [
      'session_id',
      'persona_name',
      'grade',
      'topic',
      'title',
      'started_at',
      'last_updated',
      'status',
      'current_phase',
      'closure_type',
      'persuasion_pct',
      'closure_message',
      'closure_rationale_json',
      'closure_created_at',
      'total_drafts',
      'total_turns',
      'student_turns',
      'help_turns',
      'submit_turns',
      'total_calibrations',
    ];
    const csv = rowsToCsv(headers, rows);
    return csvResponse(csv, 'sessions_summary');
  }

  // 단일 테이블 dump (v3 테이블명 기준)
  let sql = '';
  let baseFilename = table;
  switch (table) {
    case 'sessions':
      sql = 'SELECT * FROM work_session ORDER BY last_updated DESC';
      baseFilename = 'work_session';
      break;
    case 'drafts':
      sql = `SELECT d.*, s.phase AS slot_phase, s.paragraph_idx AS slot_paragraph_idx,
                    s.work_session_id
             FROM draft d JOIN slot s ON s.id = d.slot_id
             ORDER BY s.work_session_id, d.id`;
      baseFilename = 'draft';
      break;
    case 'turns':
      sql = `SELECT t.*, s.phase AS slot_phase, s.paragraph_idx AS slot_paragraph_idx,
                    s.work_session_id
             FROM turn t JOIN slot s ON s.id = t.slot_id
             ORDER BY s.work_session_id, t.idx_in_session`;
      baseFilename = 'turn';
      break;
    case 'calibrations':
      // v3에서는 assistant turn 중 signals_json 있는 행
      sql = `SELECT t.id, t.idx_in_session AS idx, s.work_session_id, s.phase, s.paragraph_idx,
                    t.triggered_by AS trigger, t.related_draft_id AS draft_id,
                    t.signals_json, t.curriculum_signals_json, t.tone AS next_tone,
                    t.domain AS next_domain, t.weakest_violation_label, t.timestamp
             FROM turn t JOIN slot s ON s.id = t.slot_id
             WHERE t.role = 'assistant' AND t.signals_json IS NOT NULL
             ORDER BY s.work_session_id, t.idx_in_session`;
      break;
    case 'closures':
      sql = 'SELECT * FROM closure ORDER BY created_at DESC';
      baseFilename = 'closure';
      break;
    case 'phase_commits':
      // v3에서는 slot.status='committed'인 행
      sql = `SELECT work_session_id AS session_id, phase, paragraph_idx,
                    committed_draft_id, committed_at
             FROM slot
             WHERE status = 'committed' AND committed_draft_id IS NOT NULL
             ORDER BY work_session_id, phase, paragraph_idx`;
      baseFilename = 'phase_paragraph_commits';
      break;
    case 'members':
      sql = 'SELECT * FROM members ORDER BY member_id';
      break;
    case 'slots':
      sql = 'SELECT * FROM slot ORDER BY work_session_id, id';
      baseFilename = 'slot';
      break;
    default:
      return NextResponse.json({ error: `Unknown table: ${table}` }, { status: 400 });
  }

  const result = await db.execute(sql);
  if (result.rows.length === 0) {
    return csvResponse('', baseFilename);
  }
  const rows = result.rows.map((r) => r as unknown as Record<string, unknown>);
  const headers = Object.keys(rows[0]);
  const csv = rowsToCsv(headers, rows);
  return csvResponse(csv, baseFilename);
}

function csvResponse(csv: string, baseFilename: string): NextResponse {
  const withBom = '\uFEFF' + csv;
  const ts = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const asciiName = `classmates_${baseFilename}_${ts}.csv`;
  const utf8Name = `어노잉친구_${baseFilename}_${ts}.csv`;
  const encoded = encodeURIComponent(utf8Name);

  return new NextResponse(withBom, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${encoded}`,
    },
  });
}
