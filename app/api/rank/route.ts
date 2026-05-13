import { NextResponse } from 'next/server';
import { db } from '@/lib/db';

interface RankRow {
  member_id: string;
  display_name: string;
  grade: number;
  avg_persuasion: number;
  best_persuasion: number;
  session_count: number;
}

// GET /api/rank?year=2026&week_no=20
// 주간 설득률 랭킹 — opt-in한 회원의 본인 closure 평균/최고치 기준 정렬.
// 본인 closure 정의:
//   - solo session: scope='individual', member_id = self
//   - team session: scope='team_per_member', member_id = self
// 즉 각 학생이 "내 평가"를 어떻게 받았는지를 본다 (팀 전체 평가 아님).
export async function GET(request: Request) {
  const url = new URL(request.url);
  const now = new Date();
  const year = Number(
    url.searchParams.get('year') ?? String(now.getUTCFullYear())
  );
  // ISO week (대략) — strftime('%W')는 SQLite의 주 번호. 정확한 ISO 주는 아니지만 일관됨.
  const defaultWeek = Math.floor(
    (Date.UTC(year, now.getUTCMonth(), now.getUTCDate()) -
      Date.UTC(year, 0, 1)) /
      (7 * 24 * 60 * 60 * 1000)
  );
  const weekNo = Number(url.searchParams.get('week_no') ?? String(defaultWeek));

  const r = await db.execute({
    sql: `
      SELECT
        m.member_id,
        COALESCE(m.nickname, m.real_name) AS display_name,
        m.grade,
        AVG(c.persuasion_pct) AS avg_persuasion,
        MAX(c.persuasion_pct) AS best_persuasion,
        COUNT(DISTINCT c.work_session_id) AS session_count
      FROM members m
      JOIN closure c ON c.member_id = m.member_id
      JOIN work_session ws ON ws.id = c.work_session_id
      WHERE m.status = 'active'
        AND m.rank_opt_in = 1
        AND (c.scope = 'individual' OR c.scope = 'team_per_member')
        AND CAST(strftime('%Y', ws.started_at) AS INTEGER) = ?
        AND CAST(strftime('%W', ws.started_at) AS INTEGER) = ?
      GROUP BY m.member_id
      ORDER BY avg_persuasion DESC, best_persuasion DESC, session_count DESC
    `,
    args: [year, weekNo],
  });

  const ranks: (RankRow & { rank: number })[] = r.rows.map((row, i) => ({
    rank: i + 1,
    member_id: String(row.member_id),
    display_name: String(row.display_name),
    grade: Number(row.grade),
    avg_persuasion: Math.round(Number(row.avg_persuasion) * 10) / 10,
    best_persuasion: Number(row.best_persuasion),
    session_count: Number(row.session_count),
  }));

  return NextResponse.json({
    year,
    week_no: weekNo,
    ranks,
  });
}
