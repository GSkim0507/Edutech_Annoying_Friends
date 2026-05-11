'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';

interface SessionRow {
  id: string;
  persona_name: string;
  topic: string;
  started_at: string;
}

type DangerAction = 'delete_session' | 'delete_all_sessions';

export default function DangerZonePage() {
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState<DangerAction | null>(null);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadSessions() {
    try {
      const res = await fetch('/api/admin/sessions');
      const data = await res.json();
      setSessions(
        (data.sessions ?? []).map((s: SessionRow) => ({
          id: s.id,
          persona_name: s.persona_name,
          topic: s.topic,
          started_at: s.started_at,
        }))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    loadSessions();
  }, []);

  async function execute() {
    if (!confirmOpen) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/danger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: confirmOpen,
          password,
          sessionId: confirmOpen === 'delete_session' ? selected : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? '실패');
        setSubmitting(false);
        return;
      }
      setResult(data.message ?? `삭제됨: ${data.deleted}`);
      setConfirmOpen(null);
      setPassword('');
      setSelected(null);
      setSubmitting(false);
      loadSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="bg-rose-50 border-b-2 border-rose-300 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-rose-700">⚠ Danger Zone</h1>
            <p className="text-xs text-rose-600 mt-0.5">되돌릴 수 없는 작업 — 비밀번호 2차 인증 필요</p>
          </div>
          <Link href="/admin" className="text-sm text-rose-700 hover:text-rose-900 font-bold">
            ← 안전한 곳으로
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-6 space-y-6">
        {result && (
          <div className="rounded-xl bg-emerald-50 border-2 border-emerald-200 px-4 py-3 text-sm text-emerald-700">
            ✅ {result}
          </div>
        )}
        {error && (
          <div className="rounded-xl bg-rose-50 border-2 border-rose-200 px-4 py-3 text-sm text-rose-700">
            ⚠️ {error}
          </div>
        )}

        {/* 선택 세션 삭제 */}
        <section className="bg-white rounded-2xl border-2 border-stone-200 p-5 shadow-sm">
          <h2 className="text-lg font-bold text-stone-800 mb-1">▸ 선택 세션 삭제</h2>
          <p className="text-xs text-stone-500 mb-4">
            선택한 세션의 모든 데이터(슬롯·draft·turn·closure)를 삭제합니다. 회원 기록은 보존됩니다.
          </p>
          <div className="space-y-1 mb-4 max-h-64 overflow-y-auto border border-stone-200 rounded-xl p-2">
            {sessions.length === 0 ? (
              <div className="text-sm text-stone-400 text-center py-4">세션 없음</div>
            ) : (
              sessions.map((s) => (
                <label
                  key={s.id}
                  className={`flex items-center gap-3 px-3 py-2 rounded-lg cursor-pointer transition ${
                    selected === s.id ? 'bg-rose-50 border-2 border-rose-200' : 'hover:bg-stone-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="session"
                    checked={selected === s.id}
                    onChange={() => setSelected(s.id)}
                  />
                  <span className="flex-1 text-sm">
                    <span className="font-bold text-stone-800">{s.persona_name}</span>
                    <span className="text-stone-500"> · {s.topic}</span>
                  </span>
                  <span className="text-xs font-mono text-stone-400">{s.id}</span>
                </label>
              ))
            )}
          </div>
          <button
            onClick={() => setConfirmOpen('delete_session')}
            disabled={!selected}
            className="rounded-xl bg-rose-500 hover:bg-rose-600 disabled:bg-stone-300 text-white font-bold px-4 py-2 text-sm"
          >
            선택한 세션 삭제
          </button>
        </section>

        {/* 전체 세션 삭제 */}
        <section className="bg-white rounded-2xl border-2 border-rose-300 p-5 shadow-sm">
          <h2 className="text-lg font-bold text-rose-700 mb-1">▸ 전체 세션 데이터 일괄 삭제</h2>
          <p className="text-xs text-stone-500 mb-1">
            모든 work_session과 하위 데이터(슬롯·draft·turn·closure)를 삭제합니다.
          </p>
          <p className="text-xs font-bold text-stone-700 mb-4">
            members(회원 명단)는 보존됩니다.
          </p>
          <button
            onClick={() => setConfirmOpen('delete_all_sessions')}
            className="rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold px-4 py-2 text-sm"
          >
            전체 세션 삭제
          </button>
        </section>
      </main>

      {/* 비밀번호 확인 모달 */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
          <button
            onClick={() => {
              setConfirmOpen(null);
              setPassword('');
            }}
            aria-label="닫기"
            className="absolute inset-0 bg-stone-900/60 backdrop-blur-sm"
          />
          <div className="relative bg-white rounded-2xl shadow-2xl border-4 border-rose-200 max-w-md w-full p-6">
            <div className="text-5xl text-center mb-3">⚠️</div>
            <h2 className="text-xl font-bold text-rose-700 text-center mb-2">
              이 작업은 되돌릴 수 없습니다.
            </h2>
            <p className="text-sm text-center text-stone-600 mb-5">
              {confirmOpen === 'delete_session'
                ? `세션 ${selected} + 하위 데이터 모두 삭제됩니다.`
                : '전체 세션이 삭제됩니다. members는 보존.'}
            </p>
            <label className="block mb-4">
              <span className="text-sm font-bold text-stone-700">비밀번호</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
                placeholder="2차 비밀번호 입력"
                className="mt-1 w-full rounded-xl border-2 border-rose-200 px-4 py-3 text-base focus:outline-none focus:border-rose-400"
              />
            </label>
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setConfirmOpen(null);
                  setPassword('');
                }}
                className="flex-1 py-2.5 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 font-bold text-sm"
              >
                취소
              </button>
              <button
                onClick={execute}
                disabled={submitting || !password}
                className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-stone-300 text-white font-bold text-sm"
              >
                {submitting ? '실행 중...' : '실행'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
