'use client';

import { useState, useEffect } from 'react';
import { use } from 'react';
import Link from 'next/link';

interface WeeklyAggregate {
  year: number;
  week_no: number;
  session_count: number;
  slot_count: number;
  draft_count: number;
  revision_count: number;
  help_count: number;
  avg_claim_clarity: number | null;
  avg_evidence_appropriateness: number | null;
  avg_evidence_relevance: number | null;
  avg_expression_appropriateness: number | null;
  avg_structural_coherence: number | null;
  tone_annoying: number;
  tone_less_annoying: number;
  closure_avg_persuasion: number | null;
  closure_full: number;
  closure_partial: number;
  closure_impasse: number;
  total_time_used_sec: number | null;
  total_overrun_sec: number | null;
}

interface Member {
  member_id: string;
  real_name: string;
  nickname: string | null;
  grade: number;
}

interface SessionSummary {
  id: string;
  mode: string;
  focus_part: string | null;
  team_kind: 'solo' | 'team';
  topic: string;
  title: string | null;
  status: string;
  current_phase: string | null;
  started_at: string;
  last_updated: string;
  owned_slot_count: number;
  total_slot_count: number;
  my_closure_type: string | null;
  my_persuasion_pct: number | null;
  my_agent_message: string | null;
  team_aggregate_pct: number | null;
}

export default function MemberDetailPage({
  params,
}: {
  params: Promise<{ memberId: string }>;
}) {
  const { memberId } = use(params);
  const [member, setMember] = useState<Member | null>(null);
  const [weekly, setWeekly] = useState<WeeklyAggregate[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [memRes, weeklyRes, sessionsRes] = await Promise.all([
          fetch(`/api/sessions/dummy/members?ids=${memberId}`),
          fetch(`/api/admin/members/${memberId}/weekly`),
          fetch(`/api/admin/members/${memberId}/sessions`),
        ]);
        const memData = await memRes.json();
        const weeklyData = await weeklyRes.json();
        const sessionsData = await sessionsRes.json();
        if (cancelled) return;
        if (Array.isArray(memData.members) && memData.members.length > 0) {
          const m = memData.members[0];
          setMember({
            member_id: m.memberId,
            real_name: m.realName,
            nickname: m.name !== m.realName ? m.name : null,
            grade: m.grade,
          });
        }
        setWeekly(weeklyData.weekly ?? []);
        setSessions(sessionsData.sessions ?? []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [memberId]);

  function fmtDelta(curr: number | null, prev: number | null): string {
    if (curr === null || prev === null) return '';
    const delta = curr - prev;
    if (Math.abs(delta) < 0.01) return '→';
    return delta > 0 ? `↑ +${delta.toFixed(2)}` : `↓ ${delta.toFixed(2)}`;
  }

  function fmtScore(v: number | null): string {
    return v === null ? '-' : v.toFixed(2);
  }

  function fmtMin(sec: number | null): string {
    if (sec === null) return '-';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}분 ${s}초`;
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="bg-white border-b-2 border-stone-200 px-6 py-4 shadow-sm">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-stone-800">
              {member ? `${member.real_name}${member.nickname ? ` (${member.nickname})` : ''}` : memberId}
            </h1>
            <p className="text-xs text-stone-500 mt-0.5">
              {member ? `${member.grade}학년 · ${member.member_id}` : ''}
            </p>
          </div>
          <Link href="/admin/members" className="text-sm text-stone-500 hover:text-stone-800">
            ← 회원 목록
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-6">
        {error && (
          <div className="rounded-xl bg-rose-50 border-2 border-rose-200 px-4 py-3 text-sm text-rose-700 mb-4">
            ⚠️ {error}
          </div>
        )}

        {loading ? (
          <div className="text-center text-stone-400 py-12">불러오는 중...</div>
        ) : weekly.length === 0 && sessions.length === 0 ? (
          <div className="text-center text-stone-400 py-12">활동 기록이 없습니다.</div>
        ) : (
          <div className="space-y-4">
            {/* 세션 리스트 — 개인 vs 팀 분리 */}
            {sessions.length > 0 && (
              <SessionsCard sessions={sessions} memberName={member?.real_name ?? memberId} />
            )}

            <div className="bg-white rounded-2xl border-2 border-stone-200 p-5 shadow-sm">
              <h2 className="text-lg font-bold text-stone-800 mb-3">주차별 활동</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-stone-50 border-b-2 border-stone-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-bold text-stone-600">주차</th>
                      <th className="px-3 py-2 text-right font-bold text-stone-600">세션</th>
                      <th className="px-3 py-2 text-right font-bold text-stone-600">슬롯</th>
                      <th className="px-3 py-2 text-right font-bold text-stone-600">수정</th>
                      <th className="px-3 py-2 text-right font-bold text-stone-600">도움</th>
                      <th className="px-3 py-2 text-right font-bold text-stone-600">시간</th>
                      <th className="px-3 py-2 text-right font-bold text-stone-600">설득률</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weekly.map((w, i) => {
                      const prev = weekly[i + 1];
                      return (
                        <tr key={`${w.year}-${w.week_no}`} className="border-b border-stone-100">
                          <td className="px-3 py-2 font-bold text-stone-800">
                            {w.year}-W{String(w.week_no).padStart(2, '0')}
                          </td>
                          <td className="px-3 py-2 text-right text-stone-700">{w.session_count}</td>
                          <td className="px-3 py-2 text-right text-stone-700">{w.slot_count}</td>
                          <td className="px-3 py-2 text-right text-stone-700">{w.revision_count}</td>
                          <td className="px-3 py-2 text-right text-stone-700">{w.help_count}</td>
                          <td className="px-3 py-2 text-right text-stone-700 font-mono text-xs">
                            {fmtMin(w.total_time_used_sec)}
                            {w.total_overrun_sec && w.total_overrun_sec > 0 ? (
                              <span className="text-rose-600 ml-1">
                                (+{fmtMin(w.total_overrun_sec)})
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-right font-bold text-stone-800">
                            {w.closure_avg_persuasion !== null
                              ? `${Math.round(w.closure_avg_persuasion)}%`
                              : '-'}
                            <span className="text-xs text-stone-400 ml-1">
                              {fmtDelta(w.closure_avg_persuasion, prev?.closure_avg_persuasion ?? null)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* 5평가요소 변화 (delta) */}
            <div className="bg-white rounded-2xl border-2 border-stone-200 p-5 shadow-sm">
              <h2 className="text-lg font-bold text-stone-800 mb-3">5평가요소 평균</h2>
              <table className="w-full text-sm">
                <thead className="bg-stone-50 border-b-2 border-stone-200">
                  <tr>
                    <th className="px-3 py-2 text-left font-bold text-stone-600">주차</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">주장 명확</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">근거 적절</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">근거 관련</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">표현 적절</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">짜임 완성</th>
                  </tr>
                </thead>
                <tbody>
                  {weekly.map((w) => (
                    <tr key={`s-${w.year}-${w.week_no}`} className="border-b border-stone-100">
                      <td className="px-3 py-2 font-bold text-stone-800">
                        {w.year}-W{String(w.week_no).padStart(2, '0')}
                      </td>
                      <td className="px-3 py-2 text-right text-stone-700 font-mono text-xs">
                        {fmtScore(w.avg_claim_clarity)}
                      </td>
                      <td className="px-3 py-2 text-right text-stone-700 font-mono text-xs">
                        {fmtScore(w.avg_evidence_appropriateness)}
                      </td>
                      <td className="px-3 py-2 text-right text-stone-700 font-mono text-xs">
                        {fmtScore(w.avg_evidence_relevance)}
                      </td>
                      <td className="px-3 py-2 text-right text-stone-700 font-mono text-xs">
                        {fmtScore(w.avg_expression_appropriateness)}
                      </td>
                      <td className="px-3 py-2 text-right text-stone-700 font-mono text-xs">
                        {fmtScore(w.avg_structural_coherence)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Closure & Tone 분포 */}
            <div className="bg-white rounded-2xl border-2 border-stone-200 p-5 shadow-sm">
              <h2 className="text-lg font-bold text-stone-800 mb-3">Closure & Tone</h2>
              <table className="w-full text-sm">
                <thead className="bg-stone-50 border-b-2 border-stone-200">
                  <tr>
                    <th className="px-3 py-2 text-left font-bold text-stone-600">주차</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">Full</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">Partial</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">Impasse</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">덜 깐깐</th>
                    <th className="px-3 py-2 text-right font-bold text-stone-600">깐깐</th>
                  </tr>
                </thead>
                <tbody>
                  {weekly.map((w) => (
                    <tr key={`t-${w.year}-${w.week_no}`} className="border-b border-stone-100">
                      <td className="px-3 py-2 font-bold text-stone-800">
                        {w.year}-W{String(w.week_no).padStart(2, '0')}
                      </td>
                      <td className="px-3 py-2 text-right text-emerald-700 font-bold">
                        {w.closure_full}
                      </td>
                      <td className="px-3 py-2 text-right text-amber-700 font-bold">
                        {w.closure_partial}
                      </td>
                      <td className="px-3 py-2 text-right text-rose-700 font-bold">
                        {w.closure_impasse}
                      </td>
                      <td className="px-3 py-2 text-right text-sky-700">{w.tone_less_annoying}</td>
                      <td className="px-3 py-2 text-right text-stone-700">{w.tone_annoying}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

// ─── 세션 카드 — 개인 / 팀 분리 ───
function SessionsCard({
  sessions,
  memberName,
}: {
  sessions: SessionSummary[];
  memberName: string;
}) {
  const soloSessions = sessions.filter((s) => s.team_kind === 'solo');
  const teamSessions = sessions.filter((s) => s.team_kind === 'team');

  function modeLabel(s: SessionSummary): string {
    if (s.mode === 'focused') {
      const part =
        s.focus_part === 'intro'
          ? '서론'
          : s.focus_part === 'body'
            ? '본론'
            : s.focus_part === 'conclusion'
              ? '결론'
              : s.focus_part;
      return `골라서 연습 · ${part ?? ''}`;
    }
    return '전체 글쓰기';
  }

  return (
    <div className="bg-white rounded-2xl border-2 border-stone-200 p-5 shadow-sm">
      <h2 className="text-lg font-bold text-stone-800 mb-1">
        {memberName} 학생 세션 ({sessions.length}건)
      </h2>
      <p className="text-xs text-stone-500 mb-4">
        본인이 작성한 슬롯만 집계. 팀 세션은 본인 part 평가만 표시.
      </p>

      {soloSessions.length > 0 && (
        <section className="mb-5">
          <h3 className="text-sm font-bold text-stone-600 uppercase tracking-wide mb-2">
            🧑 개인 활동 ({soloSessions.length})
          </h3>
          <SessionTable sessions={soloSessions} modeLabel={modeLabel} variant="solo" />
        </section>
      )}

      {teamSessions.length > 0 && (
        <section>
          <h3 className="text-sm font-bold text-stone-600 uppercase tracking-wide mb-2">
            👥 팀 활동 ({teamSessions.length})
          </h3>
          <SessionTable sessions={teamSessions} modeLabel={modeLabel} variant="team" />
        </section>
      )}
    </div>
  );
}

function SessionTable({
  sessions,
  modeLabel,
  variant,
}: {
  sessions: SessionSummary[];
  modeLabel: (s: SessionSummary) => string;
  variant: 'solo' | 'team';
}) {
  return (
    <div className="overflow-x-auto rounded-xl border border-stone-200">
      <table className="w-full text-sm">
        <thead className="bg-stone-50 border-b border-stone-200">
          <tr>
            <th className="px-3 py-2 text-left font-bold text-stone-600">주제</th>
            <th className="px-3 py-2 text-left font-bold text-stone-600">모드</th>
            <th className="px-3 py-2 text-right font-bold text-stone-600">
              {variant === 'team' ? '본인 슬롯' : '슬롯'}
            </th>
            <th className="px-3 py-2 text-right font-bold text-stone-600">
              {variant === 'team' ? '본인 평가' : '평가'}
            </th>
            {variant === 'team' && (
              <th className="px-3 py-2 text-right font-bold text-stone-600">
                팀 평균
              </th>
            )}
            <th className="px-3 py-2 text-right font-bold text-stone-600">날짜</th>
            <th className="px-3 py-2 text-right font-bold text-stone-600"></th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id} className="border-b border-stone-100 hover:bg-stone-50">
              <td className="px-3 py-2 max-w-xs truncate text-stone-800" title={s.topic}>
                {s.topic}
              </td>
              <td className="px-3 py-2 text-xs text-stone-600">{modeLabel(s)}</td>
              <td className="px-3 py-2 text-right text-stone-700 tabular-nums">
                {variant === 'team'
                  ? `${s.owned_slot_count} / ${s.total_slot_count}`
                  : s.total_slot_count}
              </td>
              <td className="px-3 py-2 text-right font-bold text-stone-800 tabular-nums">
                {s.my_persuasion_pct !== null ? `${s.my_persuasion_pct}%` : '—'}
              </td>
              {variant === 'team' && (
                <td className="px-3 py-2 text-right text-stone-500 tabular-nums">
                  {s.team_aggregate_pct !== null
                    ? `${s.team_aggregate_pct}%`
                    : '—'}
                </td>
              )}
              <td className="px-3 py-2 text-right text-xs text-stone-500 whitespace-nowrap">
                {s.started_at.slice(0, 10)}
              </td>
              <td className="px-3 py-2 text-right">
                <div className="flex items-center justify-end gap-2 flex-wrap">
                  <Link
                    href={`/admin/sessions/${s.id}`}
                    className="text-xs text-stone-500 hover:text-stone-800"
                  >
                    상세
                  </Link>
                  {s.status === 'completed' && (
                    <Link
                      href={`/result/${s.id}?from=admin`}
                      className="text-xs text-amber-700 hover:text-amber-900 font-bold"
                    >
                      결과 🎯
                    </Link>
                  )}
                  <a
                    href={`/result/${s.id}/details`}
                    target="_blank"
                    rel="noopener"
                    className="rounded-lg bg-sky-100 hover:bg-sky-200 text-sky-900 px-3 py-1 text-xs font-bold"
                  >
                    상세 분석
                  </a>
                  <a
                    href={`/admin/sessions/${s.id}/report`}
                    target="_blank"
                    rel="noopener"
                    className="rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 px-3 py-1 text-xs font-bold"
                  >
                    보고서 PDF
                  </a>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
