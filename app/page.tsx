'use client';

import { useState, useEffect, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import FriendFace from '@/components/FriendFace';
import { showToast } from '@/components/Toast';

const RECENT_SESSIONS_STORAGE = 'annoying-classmate:recent-sessions';
const TEAM_ROSTER_STORAGE = 'annoying-classmate:team-roster';

type Mode = 'full' | 'focused';
type FocusPart = 'intro' | 'body' | 'conclusion';
type TeamKind = 'solo' | 'team';
type LobbyStep = 'mode' | 'focus' | 'team' | 'roster' | 'topic';

interface RecentSession {
  id: string;
  personaName: string;
  topic: string;
  startedAt: string;
}

export default function LobbyPage() {
  const router = useRouter();
  const [step, setStep] = useState<LobbyStep>('mode');
  const [mode, setMode] = useState<Mode>('full');
  const [focusPart, setFocusPart] = useState<FocusPart | null>(null);
  const [teamKind, setTeamKind] = useState<TeamKind>('solo');
  const [teamMembers, setTeamMembers] = useState<string[]>(['']);
  const [personaName, setPersonaName] = useState('');
  const [grade, setGrade] = useState<4 | 5 | 6>(5);
  const [topic, setTopic] = useState('');
  const [resumeId, setResumeId] = useState('');
  const [resumeModalOpen, setResumeModalOpen] = useState(false);
  const [recentSessions, setRecentSessions] = useState<RecentSession[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const recents = JSON.parse(
        localStorage.getItem(RECENT_SESSIONS_STORAGE) ?? '[]'
      );
      if (Array.isArray(recents)) setRecentSessions(recents.slice(0, 5));
    } catch {
      // ignore
    }
  }, []);

  function rememberSession(s: RecentSession) {
    const filtered = recentSessions.filter((r) => r.id !== s.id);
    const next = [s, ...filtered].slice(0, 5);
    setRecentSessions(next);
    localStorage.setItem(RECENT_SESSIONS_STORAGE, JSON.stringify(next));
  }

  function rememberTeamRoster(sessionId: string, memberIds: string[]) {
    try {
      const map = JSON.parse(localStorage.getItem(TEAM_ROSTER_STORAGE) ?? '{}');
      map[sessionId] = memberIds;
      localStorage.setItem(TEAM_ROSTER_STORAGE, JSON.stringify(map));
    } catch {
      // ignore
    }
  }

  // 단계 전이
  function pickMode(m: Mode) {
    setMode(m);
    setStep(m === 'focused' ? 'focus' : 'team');
  }
  function pickFocus(f: FocusPart) {
    setFocusPart(f);
    setStep('team');
  }
  function pickTeamKind(t: TeamKind) {
    setTeamKind(t);
    setStep(t === 'team' ? 'roster' : 'topic');
  }
  function rosterNext() {
    setStep('topic');
  }
  function back() {
    if (step === 'focus') setStep('mode');
    else if (step === 'team') setStep(mode === 'focused' ? 'focus' : 'mode');
    else if (step === 'roster') setStep('team');
    else if (step === 'topic') setStep(teamKind === 'team' ? 'roster' : 'team');
  }
  function resetWizard() {
    setStep('mode');
    setMode('full');
    setFocusPart(null);
    setTeamKind('solo');
    setTeamMembers(['']);
  }

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!personaName.trim() || !topic.trim()) {
      setError('별명이랑 주제를 같이 적어줘.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaName: personaName.trim(),
          grade,
          topic: topic.trim(),
          mode,
          focusPart: mode === 'focused' ? focusPart : null,
          teamKind,
          teamMembers:
            teamKind === 'team'
              ? teamMembers.map((n) => n.trim()).filter((n) => n.length > 0)
              : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? '세션 생성 실패');
      rememberSession({
        id: data.id,
        personaName: personaName.trim(),
        topic: topic.trim(),
        startedAt: new Date().toISOString(),
      });
      if (teamKind === 'team' && Array.isArray(data.teamMemberIds)) {
        rememberTeamRoster(data.id, data.teamMemberIds);
      }
      showToast('새 글쓰기를 시작할게!', { emoji: '✨' });
      router.push(`/write/${data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  async function handleResumeSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!resumeId.trim()) {
      setError('세션 번호를 입력해 줘.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch(`/api/sessions/${resumeId.trim()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? '세션을 못 찾았어. 번호를 확인해 줘.');
      rememberSession({
        id: data.session.id,
        personaName: data.session.persona_name,
        topic: data.session.topic,
        startedAt: data.session.started_at,
      });
      router.push(`/write/${data.session.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  function handleQuickResume(id: string) {
    setError(null);
    router.push(`/write/${id}`);
  }

  // 단계 라벨 (현재 선택 요약)
  const wizardSummary = (() => {
    const parts: string[] = [];
    if (step !== 'mode') parts.push(mode === 'full' ? '전체 글쓰기' : '골라서 연습');
    if (mode === 'focused' && step !== 'focus' && step !== 'mode') {
      parts.push(focusPart === 'intro' ? '서론' : focusPart === 'body' ? '본론' : '결론');
    }
    if (step === 'roster' || step === 'topic') {
      parts.push(teamKind === 'solo' ? '혼자' : '친구들이랑');
    }
    return parts;
  })();

  return (
    <main className="flex-1 flex items-center justify-center px-4 py-8 bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50">
      <div className="w-full max-w-xl">
        <header className="text-center mb-8 fade-in">
          <div className="flex justify-center mb-3 wiggle">
            <FriendFace mood="sharp" size={120} />
          </div>
          <h1 className="font-display text-4xl text-stone-800 mb-2">
            잘난척 까칠한 친구
          </h1>
          <p className="text-sm text-stone-500">
            나랑 같이 주장 글쓰기 해볼래? 답은 안 알려줄 거야 😏
          </p>
        </header>

        {/* 새 글쓰기 wizard */}
        <section className="bg-white rounded-3xl shadow-md border-2 border-amber-100 p-6 mb-5 fade-in">
          <h2 className="font-display text-2xl text-stone-800 mb-1 flex items-center gap-2">
            ✏️ 새 글쓰기
          </h2>
          {wizardSummary.length > 0 && (
            <div className="text-xs text-amber-600 font-bold mb-4">
              {wizardSummary.join(' · ')}
            </div>
          )}
          {wizardSummary.length === 0 && <div className="mb-4" />}

          {step === 'mode' && (
            <div>
              <p className="text-sm font-bold text-stone-700 mb-3">오늘 뭐 연습할 거야?</p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => pickMode('full')}
                  className="rounded-2xl border-2 border-stone-200 bg-white p-6 text-center hover:border-amber-400 hover:bg-amber-50 transition hover:scale-[1.02]"
                >
                  <div className="text-4xl mb-2">✍️</div>
                  <div className="font-bold text-stone-800">전체 글쓰기</div>
                  <div className="text-xs text-stone-500 mt-1">서론·본론·결론 다</div>
                </button>
                <button
                  type="button"
                  onClick={() => pickMode('focused')}
                  className="rounded-2xl border-2 border-stone-200 bg-white p-6 text-center hover:border-amber-400 hover:bg-amber-50 transition hover:scale-[1.02]"
                >
                  <div className="text-4xl mb-2">🎯</div>
                  <div className="font-bold text-stone-800">골라서 연습</div>
                  <div className="text-xs text-stone-500 mt-1">한 부분만 집중</div>
                </button>
              </div>
            </div>
          )}

          {step === 'focus' && (
            <div>
              <p className="text-sm font-bold text-stone-700 mb-3">어디 연습할 거야?</p>
              <div className="grid grid-cols-3 gap-3">
                {(['intro', 'body', 'conclusion'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => pickFocus(f)}
                    className="rounded-2xl border-2 border-stone-200 bg-white p-5 text-center hover:border-amber-400 hover:bg-amber-50 transition hover:scale-[1.02]"
                  >
                    <div className="text-3xl mb-1">
                      {f === 'intro' ? '🟡' : f === 'body' ? '🟠' : '🔴'}
                    </div>
                    <div className="font-bold text-stone-800">
                      {f === 'intro' ? '서론' : f === 'body' ? '본론' : '결론'}
                    </div>
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={back}
                className="mt-4 text-xs text-stone-500 hover:text-stone-700"
              >
                ← 뒤로
              </button>
            </div>
          )}

          {step === 'team' && (
            <div>
              <p className="text-sm font-bold text-stone-700 mb-3">이 글은 누가 쓸 거야?</p>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => pickTeamKind('solo')}
                  className="rounded-2xl border-2 border-stone-200 bg-white p-6 text-center hover:border-amber-400 hover:bg-amber-50 transition hover:scale-[1.02]"
                >
                  <div className="text-4xl mb-2">😊</div>
                  <div className="font-bold text-stone-800">혼자</div>
                </button>
                <button
                  type="button"
                  onClick={() => pickTeamKind('team')}
                  className="rounded-2xl border-2 border-stone-200 bg-white p-6 text-center hover:border-amber-400 hover:bg-amber-50 transition hover:scale-[1.02]"
                >
                  <div className="text-4xl mb-2">👥</div>
                  <div className="font-bold text-stone-800">친구들이랑</div>
                </button>
              </div>
              <button
                type="button"
                onClick={back}
                className="mt-4 text-xs text-stone-500 hover:text-stone-700"
              >
                ← 뒤로
              </button>
            </div>
          )}

          {step === 'roster' && (
            <div>
              <p className="text-sm font-bold text-stone-700">오늘 같이 쓸 친구</p>
              <p className="text-xs text-stone-500 mb-3">
                (너 자신은 다음 단계에서 적어. 여기엔 친구들 이름만)
              </p>
              <div className="space-y-2">
                {teamMembers.map((name, i) => (
                  <div key={i} className="flex gap-2">
                    <input
                      type="text"
                      value={name}
                      onChange={(e) => {
                        const next = [...teamMembers];
                        next[i] = e.target.value;
                        setTeamMembers(next);
                      }}
                      placeholder={`친구 ${i + 1} 이름`}
                      maxLength={20}
                      className="flex-1 rounded-2xl border-2 border-stone-200 px-4 py-2.5 text-base focus:outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                    />
                    {teamMembers.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setTeamMembers(teamMembers.filter((_, j) => j !== i))
                        }
                        className="px-3 text-stone-400 hover:text-rose-500"
                        aria-label="삭제"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => setTeamMembers([...teamMembers, ''])}
                  className="text-sm text-amber-600 font-bold hover:text-amber-700"
                >
                  + 친구 더 추가
                </button>
              </div>
              <div className="mt-5 flex gap-2 items-center">
                <button
                  type="button"
                  onClick={back}
                  className="text-xs text-stone-500 hover:text-stone-700"
                >
                  ← 뒤로
                </button>
                <button
                  type="button"
                  onClick={rosterNext}
                  className="ml-auto rounded-2xl bg-amber-500 hover:bg-amber-600 text-white px-6 py-2.5 font-bold text-sm shadow-md hover:scale-[1.02] transition"
                >
                  다음 →
                </button>
              </div>
            </div>
          )}

          {step === 'topic' && (
            <form onSubmit={handleStart} className="space-y-4">
              <label className="block">
                <span className="text-sm font-bold text-stone-700">별명</span>
                <input
                  type="text"
                  value={personaName}
                  onChange={(e) => setPersonaName(e.target.value)}
                  placeholder="예: 지수"
                  maxLength={20}
                  spellCheck={false}
                  autoCorrect="off"
                  className="mt-1 w-full rounded-2xl border-2 border-stone-200 px-4 py-3 text-base focus:outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                />
              </label>
              <div>
                <span className="text-sm font-bold text-stone-700">학년</span>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  {[4, 5, 6].map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setGrade(g as 4 | 5 | 6)}
                      className={`py-3 rounded-2xl text-base font-bold border-2 transition ${
                        grade === g
                          ? 'bg-amber-400 border-amber-500 text-white shadow-md scale-[1.02]'
                          : 'bg-white border-stone-200 text-stone-600 hover:border-amber-300'
                      }`}
                    >
                      {g}학년
                    </button>
                  ))}
                </div>
              </div>
              <label className="block">
                <span className="text-sm font-bold text-stone-700">글쓰기 주제</span>
                <input
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="예: 어린이는 매일 책을 읽어야 한다"
                  maxLength={80}
                  spellCheck={false}
                  autoCorrect="off"
                  className="mt-1 w-full rounded-2xl border-2 border-stone-200 px-4 py-3 text-base focus:outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
                />
              </label>
              <div className="flex gap-2 items-center">
                <button
                  type="button"
                  onClick={back}
                  className="text-xs text-stone-500 hover:text-stone-700"
                >
                  ← 뒤로
                </button>
                <button
                  type="button"
                  onClick={resetWizard}
                  className="text-xs text-stone-400 hover:text-stone-600"
                >
                  처음부터
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="ml-auto rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:bg-stone-300 text-white font-bold px-6 py-3 text-base shadow-lg hover:shadow-xl transition hover:scale-[1.02]"
                >
                  {submitting ? '시작 중...' : '🚀 시작하기'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* 이어서 쓰기 — 기존 그대로 */}
        <section className="bg-white rounded-3xl shadow-md border-2 border-sky-100 p-6 mb-5 fade-in">
          <h2 className="font-display text-2xl text-stone-800 mb-2 flex items-center gap-2">
            📂 이어서 쓰기
          </h2>
          <p className="text-sm text-stone-600 mb-4 leading-relaxed">
            이전에 쓰던 글을 이어서 작업합니다.
          </p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setResumeId('');
              setResumeModalOpen(true);
            }}
            disabled={submitting}
            className="w-full rounded-2xl bg-sky-500 hover:bg-sky-600 disabled:bg-stone-300 text-white font-bold py-3.5 text-base shadow-md transition hover:scale-[1.02]"
          >
            📖 이어서 쓰기
          </button>

          {recentSessions.length > 0 && (
            <div className="mt-5 pt-4 border-t-2 border-stone-100">
              <h3 className="text-xs font-bold text-stone-500 uppercase tracking-wide mb-3">
                이 기기에서 최근에 쓴 글
              </h3>
              <ul className="space-y-2">
                {recentSessions.map((s) => (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => handleQuickResume(s.id)}
                      className="w-full text-left rounded-2xl px-4 py-3 bg-sky-50 hover:bg-sky-100 border-2 border-sky-100 hover:border-sky-300 transition hover:scale-[1.01]"
                    >
                      <div className="text-base font-bold text-stone-800">
                        {s.personaName} · {s.topic}
                      </div>
                      <div className="text-xs text-stone-500 font-mono mt-0.5">
                        {s.id}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {error && (
          <div className="rounded-2xl bg-rose-50 border-2 border-rose-200 px-4 py-3 text-sm text-rose-700 font-bold pop-in">
            ⚠️ {error}
          </div>
        )}

        <footer className="text-center text-xs text-stone-400 mt-6">
          ICCE 2026 prototype · LC paradigm grounded in 2022 Korean National Curriculum
        </footer>
      </div>

      {/* 이어쓰기 모달 — 기존 그대로 */}
      {resumeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 fade-in">
          <button
            type="button"
            onClick={() => setResumeModalOpen(false)}
            aria-label="닫기"
            className="absolute inset-0 bg-stone-900/40 backdrop-blur-sm"
          />
          <form
            onSubmit={handleResumeSubmit}
            className="relative bg-white rounded-3xl shadow-2xl border-4 border-sky-100 max-w-md w-full p-6 pop-in"
          >
            <div className="text-5xl text-center mb-3">📂</div>
            <h2 className="font-display text-2xl text-center text-stone-800 mb-3">
              이어서 쓰기
            </h2>
            <p className="text-center text-stone-600 text-sm mb-5 leading-relaxed">
              <span className="font-bold text-sky-700">선생님께 본인의 별명을</span>
              <br />
              <span className="font-bold text-sky-700">말씀드리고 세션 번호를 요청하세요.</span>
            </p>
            <label className="block mb-4">
              <span className="text-sm font-bold text-stone-700">세션 번호</span>
              <input
                type="text"
                value={resumeId}
                onChange={(e) => setResumeId(e.target.value)}
                placeholder="예: aBc123XyZ4De"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoFocus
                className="mt-1 w-full rounded-2xl border-2 border-stone-200 px-4 py-3 text-base font-mono focus:outline-none focus:border-sky-400 focus:ring-4 focus:ring-sky-100"
              />
            </label>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setResumeModalOpen(false)}
                className="flex-1 py-3 rounded-2xl border-2 border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700 font-bold text-sm"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={submitting || !resumeId.trim()}
                className="flex-1 py-3 rounded-2xl bg-sky-500 hover:bg-sky-600 disabled:bg-stone-300 text-white font-bold text-sm shadow-md hover:scale-[1.02] transition"
              >
                {submitting ? '확인 중...' : '✅ 확인'}
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
