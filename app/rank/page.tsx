'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

interface RankEntry {
  rank: number;
  member_id: string;
  display_name: string;
  grade: number;
  avg_persuasion: number;
  best_persuasion: number;
  session_count: number;
}

const MEDAL = ['🥇', '🥈', '🥉'];

function isoWeekDefault(): { year: number; weekNo: number } {
  const d = new Date();
  const year = d.getUTCFullYear();
  const start = Date.UTC(year, 0, 1);
  const todayUtc = Date.UTC(year, d.getUTCMonth(), d.getUTCDate());
  const weekNo = Math.floor((todayUtc - start) / (7 * 24 * 60 * 60 * 1000));
  return { year, weekNo };
}

export default function RankPage() {
  const [{ year, weekNo }, setWeek] = useState(isoWeekDefault());
  const [ranks, setRanks] = useState<RankEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch(`/api/rank?year=${year}&week_no=${weekNo}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) throw new Error(data.error ?? '랭킹 로드 실패');
        setRanks(data.ranks ?? []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [year, weekNo]);

  function prevWeek() {
    setWeek((w) =>
      w.weekNo > 1 ? { year: w.year, weekNo: w.weekNo - 1 } : { year: w.year - 1, weekNo: 52 }
    );
  }
  function nextWeek() {
    setWeek((w) =>
      w.weekNo < 52 ? { year: w.year, weekNo: w.weekNo + 1 } : { year: w.year + 1, weekNo: 1 }
    );
  }

  return (
    <main className="flex-1 px-4 py-8 bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50">
      <div className="w-full max-w-3xl mx-auto">
        <header className="text-center mb-8 fade-in">
          <div className="text-6xl mb-3">🏆</div>
          <h1 className="font-display text-4xl text-stone-800 mb-2">
            주간 설득력 랭킹
          </h1>
          <p className="text-sm text-stone-600">
            친구가 가장 많이 설득된 친구는?
          </p>
          <p className="text-xs text-stone-400 mt-1">
            랭킹은 본인이 공개를 동의한 경우에만 표시돼.
          </p>
        </header>

        <section className="bg-white rounded-3xl shadow-md border-2 border-amber-100 px-5 sm:px-7 py-6 mb-5 fade-in">
          <div className="flex items-center justify-between mb-4">
            <button
              type="button"
              onClick={prevWeek}
              className="text-sm text-stone-600 hover:text-stone-900 font-bold"
            >
              ← 이전 주
            </button>
            <div className="font-display text-2xl text-amber-700">
              {year}년 {weekNo}주차
            </div>
            <button
              type="button"
              onClick={nextWeek}
              className="text-sm text-stone-600 hover:text-stone-900 font-bold"
            >
              다음 주 →
            </button>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 border-2 border-rose-200 px-4 py-3 text-sm text-rose-700 mb-3">
              ⚠️ {error}
            </div>
          )}

          {loading ? (
            <div className="text-center text-stone-400 py-10">불러오는 중...</div>
          ) : ranks.length === 0 ? (
            <div className="text-center text-stone-500 py-10 space-y-2">
              <div className="text-5xl">📭</div>
              <p className="font-bold">이번 주는 아직 랭킹이 없어</p>
              <p className="text-xs text-stone-400">
                글쓰기를 마치면 친구가 평가해줘. 공개에 동의한 친구만 여기에 나와.
              </p>
            </div>
          ) : (
            <ol className="space-y-2">
              {ranks.map((r) => (
                <li
                  key={r.member_id}
                  className={`flex items-center gap-4 rounded-2xl border-2 px-4 py-3 transition ${
                    r.rank <= 3
                      ? 'border-amber-300 bg-amber-50/60'
                      : 'border-stone-200 bg-white'
                  }`}
                >
                  <div className="w-12 text-center">
                    {r.rank <= 3 ? (
                      <span className="text-3xl">{MEDAL[r.rank - 1]}</span>
                    ) : (
                      <span className="font-display text-2xl text-stone-500">
                        {r.rank}
                      </span>
                    )}
                  </div>
                  <div className="flex-1">
                    <div className="font-bold text-lg text-stone-800">
                      {r.display_name}{' '}
                      <span className="text-xs text-stone-400 font-normal">
                        {r.grade}학년
                      </span>
                    </div>
                    <div className="text-xs text-stone-500">
                      세션 {r.session_count}건 · 최고 {r.best_persuasion}%
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-display text-2xl text-amber-700 tabular-nums">
                      {r.avg_persuasion}%
                    </div>
                    <div className="text-[10px] text-stone-400">평균 설득력</div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="text-center">
          <Link
            href="/"
            className="text-sm text-stone-500 hover:text-stone-800 underline"
          >
            ← 로비로
          </Link>
        </div>

        <footer className="text-center text-xs text-stone-400 mt-6">
          공개 동의는 관리자(선생님)에게 요청해서 켜고 끌 수 있어.
        </footer>
      </div>
    </main>
  );
}
