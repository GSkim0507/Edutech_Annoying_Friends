'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

interface Member {
  member_id: string;
  real_name: string;
  nickname: string | null;
  grade: number;
  status: 'active' | 'pending' | 'archived';
  rank_opt_in: number;
  created_at: string;
  session_count: number;
  slot_count: number;
}

export default function MembersPage() {
  const router = useRouter();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'active' | 'pending' | 'archived'>('all');
  const [editing, setEditing] = useState<Member | null>(null);
  const [adding, setAdding] = useState(false);

  async function reload() {
    setLoading(true);
    try {
      const q = filter === 'all' ? '' : `?status=${filter}`;
      const res = await fetch(`/api/admin/members${q}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? '회원 목록 로드 실패');
      setMembers(data.members ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    reload();
  }, [filter]);

  async function activate(memberId: string) {
    await fetch(`/api/admin/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'active' }),
    });
    reload();
  }

  async function archive(memberId: string) {
    if (!confirm('정말 보관 처리할까요? 기록은 남고, 자동매칭 대상에서만 제외됩니다.')) return;
    await fetch(`/api/admin/members/${memberId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'archived' }),
    });
    reload();
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <header className="bg-white border-b-2 border-stone-200 px-6 py-4 shadow-sm">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-stone-800">회원 관리</h1>
            <p className="text-xs text-stone-500 mt-0.5">총 {members.length}명</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/admin"
              className="text-sm text-stone-500 hover:text-stone-800"
            >
              ← 세션 목록
            </Link>
            <button
              onClick={() => setAdding(true)}
              className="rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold px-4 py-2 text-sm shadow"
            >
              + 회원 추가
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-6">
        <div className="flex gap-2 mb-4">
          {(['all', 'active', 'pending', 'archived'] as const).map((s) => (
            <button
              key={s}
              onClick={() => setFilter(s)}
              className={`px-4 py-2 rounded-xl text-sm font-bold transition ${
                filter === s
                  ? 'bg-amber-500 text-white shadow'
                  : 'bg-white text-stone-600 hover:bg-stone-100 border-2 border-stone-200'
              }`}
            >
              {s === 'all'
                ? '전체'
                : s === 'active'
                  ? '활성'
                  : s === 'pending'
                    ? '대기'
                    : '보관'}
            </button>
          ))}
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border-2 border-rose-200 px-4 py-3 text-sm text-rose-700 mb-4">
            ⚠️ {error}
          </div>
        )}

        {loading ? (
          <div className="text-center text-stone-400 py-12">불러오는 중...</div>
        ) : members.length === 0 ? (
          <div className="text-center text-stone-400 py-12">회원이 없습니다.</div>
        ) : (
          <div className="bg-white rounded-2xl border-2 border-stone-200 overflow-hidden shadow-sm">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 border-b-2 border-stone-200">
                <tr>
                  <th className="px-4 py-3 text-left font-bold text-stone-600">ID</th>
                  <th className="px-4 py-3 text-left font-bold text-stone-600">이름</th>
                  <th className="px-4 py-3 text-left font-bold text-stone-600">별명</th>
                  <th className="px-4 py-3 text-left font-bold text-stone-600">학년</th>
                  <th className="px-4 py-3 text-left font-bold text-stone-600">상태</th>
                  <th className="px-4 py-3 text-center font-bold text-stone-600">랭킹</th>
                  <th className="px-4 py-3 text-right font-bold text-stone-600">세션 / 슬롯</th>
                  <th className="px-4 py-3 text-right font-bold text-stone-600">작업</th>
                </tr>
              </thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.member_id} className="border-b border-stone-100 hover:bg-stone-50">
                    <td className="px-4 py-3 font-mono text-xs text-stone-500">{m.member_id}</td>
                    <td className="px-4 py-3 font-bold text-stone-800">{m.real_name}</td>
                    <td className="px-4 py-3 text-stone-600">{m.nickname ?? '-'}</td>
                    <td className="px-4 py-3 text-stone-600">{m.grade}학년</td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-xs font-bold px-2 py-1 rounded-full ${
                          m.status === 'active'
                            ? 'bg-emerald-100 text-emerald-700'
                            : m.status === 'pending'
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-stone-100 text-stone-600'
                        }`}
                      >
                        {m.status === 'active'
                          ? '활성'
                          : m.status === 'pending'
                            ? '대기'
                            : '보관'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <button
                        onClick={async () => {
                          await fetch(`/api/admin/members/${m.member_id}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ rankOptIn: !m.rank_opt_in }),
                          });
                          reload();
                        }}
                        className={`text-xs font-bold px-2 py-1 rounded-full ${
                          m.rank_opt_in
                            ? 'bg-amber-100 text-amber-700 hover:bg-amber-200'
                            : 'bg-stone-100 text-stone-500 hover:bg-stone-200'
                        }`}
                        title={
                          m.rank_opt_in
                            ? '랭킹 공개 중 — 클릭하면 비공개로'
                            : '랭킹 비공개 — 클릭하면 공개로'
                        }
                      >
                        {m.rank_opt_in ? '🏆 공개' : '🚫 비공개'}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right text-stone-600">
                      {m.session_count} / {m.slot_count}
                    </td>
                    <td className="px-4 py-3 text-right space-x-2">
                      <button
                        onClick={() => router.push(`/admin/members/${m.member_id}`)}
                        className="text-xs bg-sky-500 hover:bg-sky-600 text-white font-bold px-3 py-1 rounded-lg"
                      >
                        상세
                      </button>
                      {m.status === 'pending' && (
                        <button
                          onClick={() => activate(m.member_id)}
                          className="text-xs bg-emerald-500 hover:bg-emerald-600 text-white font-bold px-3 py-1 rounded-lg"
                        >
                          활성화
                        </button>
                      )}
                      <button
                        onClick={() => setEditing(m)}
                        className="text-xs text-stone-500 hover:text-stone-800"
                      >
                        편집
                      </button>
                      {m.status !== 'archived' && (
                        <button
                          onClick={() => archive(m.member_id)}
                          className="text-xs text-stone-400 hover:text-rose-600"
                        >
                          보관
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>

      {editing && (
        <EditModal
          member={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload();
          }}
        />
      )}

      {adding && (
        <AddModal
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

function EditModal({
  member,
  onClose,
  onSaved,
}: {
  member: Member;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [realName, setRealName] = useState(member.real_name);
  const [nickname, setNickname] = useState(member.nickname ?? '');
  const [grade, setGrade] = useState(member.grade);
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    await fetch(`/api/admin/members/${member.member_id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ realName, nickname: nickname || null, grade }),
    });
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        onClick={onClose}
        aria-label="닫기"
        className="absolute inset-0 bg-stone-900/40 backdrop-blur-sm"
      />
      <div className="relative bg-white rounded-2xl shadow-2xl max-w-md w-full p-6">
        <h2 className="text-xl font-bold text-stone-800 mb-4">
          회원 편집 ({member.member_id})
        </h2>
        <div className="space-y-3">
          <label className="block">
            <span className="text-sm font-bold text-stone-700">이름</span>
            <input
              type="text"
              value={realName}
              onChange={(e) => setRealName(e.target.value)}
              className="mt-1 w-full rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-sm font-bold text-stone-700">별명 (선택)</span>
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              className="mt-1 w-full rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-sm font-bold text-stone-700">학년</span>
            <select
              value={grade}
              onChange={(e) => setGrade(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
            >
              <option value={4}>4학년</option>
              <option value={5}>5학년</option>
              <option value={6}>6학년</option>
            </select>
          </label>
        </div>
        <div className="flex gap-2 mt-6">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-xl bg-stone-100 text-stone-700 font-bold text-sm"
          >
            취소
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm"
          >
            {saving ? '저장 중...' : '저장'}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const [realName, setRealName] = useState('');
  const [nickname, setNickname] = useState('');
  const [grade, setGrade] = useState(5);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!realName.trim()) {
      setError('이름은 필수입니다');
      return;
    }
    setSaving(true);
    setError(null);
    const res = await fetch('/api/admin/members', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ realName, nickname: nickname || undefined, grade }),
    });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error ?? '저장 실패');
      setSaving(false);
      return;
    }
    onSaved();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        onClick={onClose}
        aria-label="닫기"
        className="absolute inset-0 bg-stone-900/40 backdrop-blur-sm"
      />
      <div className="relative bg-white rounded-2xl shadow-2xl max-w-md w-full p-6">
        <h2 className="text-xl font-bold text-stone-800 mb-4">회원 추가</h2>
        <div className="space-y-3">
          <label className="block">
            <span className="text-sm font-bold text-stone-700">이름 *</span>
            <input
              type="text"
              value={realName}
              onChange={(e) => setRealName(e.target.value)}
              autoFocus
              className="mt-1 w-full rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-sm font-bold text-stone-700">별명 (선택)</span>
            <input
              type="text"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              className="mt-1 w-full rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
            />
          </label>
          <label className="block">
            <span className="text-sm font-bold text-stone-700">학년</span>
            <select
              value={grade}
              onChange={(e) => setGrade(Number(e.target.value))}
              className="mt-1 w-full rounded-xl border-2 border-stone-200 px-3 py-2 text-sm"
            >
              <option value={4}>4학년</option>
              <option value={5}>5학년</option>
              <option value={6}>6학년</option>
            </select>
          </label>
          {error && (
            <div className="text-sm text-rose-600 font-bold">{error}</div>
          )}
        </div>
        <div className="flex gap-2 mt-6">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-xl bg-stone-100 text-stone-700 font-bold text-sm"
          >
            취소
          </button>
          <button
            onClick={save}
            disabled={saving}
            className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-sm"
          >
            {saving ? '추가 중...' : '추가'}
          </button>
        </div>
      </div>
    </div>
  );
}
