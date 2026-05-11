import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

interface WeeklyAggregate {
  year: number;
  week_no: number;
  session_count: number;
  slot_count: number;
  draft_count: number;
  revision_count: number;
  help_count: number;
  // 5평가요소 평균
  avg_claim_clarity: number | null;
  avg_evidence_appropriateness: number | null;
  avg_evidence_relevance: number | null;
  avg_expression_appropriateness: number | null;
  avg_structural_coherence: number | null;
  // tone 분포
  tone_annoying: number;
  tone_less_annoying: number;
  // closure
  closure_avg_persuasion: number | null;
  closure_full: number;
  closure_partial: number;
  closure_impasse: number;
  // 총 작성 시간
  total_time_used_sec: number | null;
  total_overrun_sec: number | null;
}

// GET /api/admin/members/[memberId]/weekly — 회원의 주차별 활동 집계
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ memberId: string }> }
) {
  const { memberId } = await params;

  // 회원의 모든 슬롯/세션을 ISO week로 묶기
  // SQLite의 strftime('%W', ...) 또는 클라이언트 측 집계
  // libsql/SQLite: strftime('%Y', started_at), strftime('%W', started_at)
  const r = await db.execute({
    sql: `
      SELECT
        CAST(strftime('%Y', ws.started_at) AS INTEGER) AS year,
        CAST(strftime('%W', ws.started_at) AS INTEGER) AS week_no,
        COUNT(DISTINCT s.work_session_id) AS session_count,
        COUNT(s.id) AS slot_count,
        SUM(s.time_used_sec) AS total_time_used_sec,
        SUM(s.overrun_sec) AS total_overrun_sec,
        (SELECT COUNT(*) FROM draft d2
           JOIN slot s2 ON s2.id = d2.slot_id
          WHERE s2.owner_member_id = ?
            AND CAST(strftime('%Y', (SELECT started_at FROM work_session WHERE id = s2.work_session_id)) AS INTEGER) = CAST(strftime('%Y', ws.started_at) AS INTEGER)
            AND CAST(strftime('%W', (SELECT started_at FROM work_session WHERE id = s2.work_session_id)) AS INTEGER) = CAST(strftime('%W', ws.started_at) AS INTEGER)
        ) AS draft_count,
        (SELECT COUNT(*) FROM draft d2
           JOIN slot s2 ON s2.id = d2.slot_id
          WHERE s2.owner_member_id = ?
            AND d2.source = 'student_revise'
            AND CAST(strftime('%Y', (SELECT started_at FROM work_session WHERE id = s2.work_session_id)) AS INTEGER) = CAST(strftime('%Y', ws.started_at) AS INTEGER)
            AND CAST(strftime('%W', (SELECT started_at FROM work_session WHERE id = s2.work_session_id)) AS INTEGER) = CAST(strftime('%W', ws.started_at) AS INTEGER)
        ) AS revision_count,
        (SELECT COUNT(*) FROM turn t2
           JOIN slot s2 ON s2.id = t2.slot_id
          WHERE s2.owner_member_id = ?
            AND t2.role = 'student' AND t2.triggered_by = 'help'
            AND CAST(strftime('%Y', (SELECT started_at FROM work_session WHERE id = s2.work_session_id)) AS INTEGER) = CAST(strftime('%Y', ws.started_at) AS INTEGER)
            AND CAST(strftime('%W', (SELECT started_at FROM work_session WHERE id = s2.work_session_id)) AS INTEGER) = CAST(strftime('%W', ws.started_at) AS INTEGER)
        ) AS help_count
      FROM slot s
      JOIN work_session ws ON ws.id = s.work_session_id
      WHERE s.owner_member_id = ?
      GROUP BY year, week_no
      ORDER BY year DESC, week_no DESC
    `,
    args: [memberId, memberId, memberId, memberId],
  });

  // 주차별 5평가요소 평균 + tone 분포 (별도 쿼리 — 위 쿼리에 inline하면 너무 복잡)
  const aggregates: WeeklyAggregate[] = [];
  for (const row of r.rows) {
    const year = Number(row.year);
    const weekNo = Number(row.week_no);

    // 5평가요소 + tone 집계 (해당 주차의 assistant turn signals_json에서)
    const turnsR = await db.execute({
      sql: `SELECT t.signals_json, t.tone FROM turn t
            JOIN slot s ON s.id = t.slot_id
            JOIN work_session ws ON ws.id = s.work_session_id
            WHERE s.owner_member_id = ?
              AND t.role = 'assistant'
              AND CAST(strftime('%Y', ws.started_at) AS INTEGER) = ?
              AND CAST(strftime('%W', ws.started_at) AS INTEGER) = ?`,
      args: [memberId, year, weekNo],
    });

    let claimSum = 0, claimCnt = 0;
    let eaSum = 0, eaCnt = 0;
    let erSum = 0, erCnt = 0;
    let expSum = 0, expCnt = 0;
    let scSum = 0, scCnt = 0;
    let toneAnn = 0, toneLA = 0;

    for (const t of turnsR.rows) {
      if (t.tone === 'annoying') toneAnn++;
      else if (t.tone === 'less-annoying') toneLA++;
      if (t.signals_json) {
        try {
          const sig = JSON.parse(String(t.signals_json));
          if (typeof sig.claim_clarity === 'number') { claimSum += sig.claim_clarity; claimCnt++; }
          if (typeof sig.evidence_appropriateness === 'number') { eaSum += sig.evidence_appropriateness; eaCnt++; }
          if (typeof sig.evidence_relevance === 'number') { erSum += sig.evidence_relevance; erCnt++; }
          if (typeof sig.expression_appropriateness === 'number') { expSum += sig.expression_appropriateness; expCnt++; }
          if (typeof sig.structural_coherence === 'number') { scSum += sig.structural_coherence; scCnt++; }
        } catch { /* skip */ }
      }
    }

    // closure 집계
    const closureR = await db.execute({
      sql: `SELECT c.closure_type, c.persuasion_pct FROM closure c
            JOIN work_session ws ON ws.id = c.work_session_id
            JOIN slot s ON s.work_session_id = ws.id AND s.owner_member_id = ?
            WHERE c.scope = 'individual' AND c.member_id = ?
              AND CAST(strftime('%Y', ws.started_at) AS INTEGER) = ?
              AND CAST(strftime('%W', ws.started_at) AS INTEGER) = ?
            GROUP BY c.id`,
      args: [memberId, memberId, year, weekNo],
    });
    let pctSum = 0, pctCnt = 0;
    let cFull = 0, cPartial = 0, cImpasse = 0;
    for (const c of closureR.rows) {
      if (typeof c.persuasion_pct === 'number' || typeof c.persuasion_pct === 'bigint') {
        pctSum += Number(c.persuasion_pct);
        pctCnt++;
      }
      if (c.closure_type === 'full') cFull++;
      else if (c.closure_type === 'partial') cPartial++;
      else if (c.closure_type === 'impasse') cImpasse++;
    }

    aggregates.push({
      year,
      week_no: weekNo,
      session_count: Number(row.session_count),
      slot_count: Number(row.slot_count),
      draft_count: Number(row.draft_count),
      revision_count: Number(row.revision_count),
      help_count: Number(row.help_count),
      avg_claim_clarity: claimCnt > 0 ? claimSum / claimCnt : null,
      avg_evidence_appropriateness: eaCnt > 0 ? eaSum / eaCnt : null,
      avg_evidence_relevance: erCnt > 0 ? erSum / erCnt : null,
      avg_expression_appropriateness: expCnt > 0 ? expSum / expCnt : null,
      avg_structural_coherence: scCnt > 0 ? scSum / scCnt : null,
      tone_annoying: toneAnn,
      tone_less_annoying: toneLA,
      closure_avg_persuasion: pctCnt > 0 ? pctSum / pctCnt : null,
      closure_full: cFull,
      closure_partial: cPartial,
      closure_impasse: cImpasse,
      total_time_used_sec:
        row.total_time_used_sec !== null ? Number(row.total_time_used_sec) : null,
      total_overrun_sec:
        row.total_overrun_sec !== null ? Number(row.total_overrun_sec) : null,
    });
  }

  return NextResponse.json({ memberId, weekly: aggregates });
}
