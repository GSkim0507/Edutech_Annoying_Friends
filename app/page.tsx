'use client';

import { useState, useEffect, FormEvent, ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import FriendFace from '@/components/FriendFace';
import { showToast } from '@/components/Toast';

const RECENT_SESSIONS_STORAGE = 'annoying-classmate:recent-sessions';
const TEAM_ROSTER_STORAGE = 'annoying-classmate:team-roster';

type Mode = 'full' | 'focused';
type FocusPart = 'intro' | 'body' | 'conclusion';
type TeamKind = 'solo' | 'team';

interface RecentSession {
  id: string;
  personaName: string;
  topic: string;
  startedAt: string;
}

interface ActiveMember {
  memberId: string;
  realName: string;
  nickname: string | null;
  grade: number;
  displayName: string;
}

type PersonSlot =
  | { kind: 'existing'; memberId: string; displayName: string; grade: number }
  | { kind: 'new'; name: string; grade: number }
  | { kind: 'empty' };

export default function LobbyPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode | null>(null);
  const [focusPart, setFocusPart] = useState<FocusPart | null>(null);
  const [teamKind, setTeamKind] = useState<TeamKind | null>(null);
  const [topic, setTopic] = useState('');
  const [activeMembers, setActiveMembers] = useState<ActiveMember[]>([]);
  const [leader, setLeader] = useState<PersonSlot>({ kind: 'empty' });
  const [members, setMembers] = useState<PersonSlot[]>([]);

  const [resumeId, setResumeId] = useState('');
  const [resumeModalOpen, setResumeModalOpen] = useState(false);
  const [recentSessions, setRecentSessions] = useState<RecentSession[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch('/api/members');
        const data = await res.json();
        if (Array.isArray(data.members)) setActiveMembers(data.members);
      } catch {
        // ignore
      }
    })();
  }, []);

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

  function resetAll() {
    setMode(null);
    setFocusPart(null);
    setTeamKind(null);
    setLeader({ kind: 'empty' });
    setMembers([]);
    setTopic('');
    setError(null);
  }

  // mode 변경 시 focusPart 정리
  function handleModeChange(m: Mode) {
    setMode(m);
    if (m === 'full') setFocusPart(null);
  }

  // teamKind 변경 시 members 정리
  function handleTeamKindChange(t: TeamKind) {
    setTeamKind(t);
    if (t === 'solo') setMembers([]);
    else if (members.length === 0) setMembers([{ kind: 'empty' }]);
  }

  function extractName(slot: PersonSlot): string {
    if (slot.kind === 'existing') return slot.displayName;
    if (slot.kind === 'new') return slot.name.trim();
    return '';
  }
  function extractGrade(slot: PersonSlot, fallback: number): number {
    if (slot.kind === 'existing') return slot.grade;
    if (slot.kind === 'new') return slot.grade;
    return fallback;
  }

  const leaderName = extractName(leader);
  const leaderGrade = extractGrade(leader, 5);
  const memberNames = members
    .map((m) => extractName(m))
    .filter((n) => n.length > 0);

  // 진행 상태 — 각 섹션의 enabled 여부 결정
  const status = {
    modeDone: mode !== null,
    focusDone: mode === 'full' || (mode === 'focused' && focusPart !== null),
    teamDone: teamKind !== null,
    whoDone:
      leaderName.length > 0 && (teamKind === 'solo' || memberNames.length > 0),
    topicDone: topic.trim().length > 0,
  };
  const canStart =
    status.modeDone &&
    status.focusDone &&
    status.teamDone &&
    status.whoDone &&
    status.topicDone;

  async function handleStart(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!canStart) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          personaName: leaderName,
          grade: leaderGrade,
          topic: topic.trim(),
          mode,
          focusPart: mode === 'focused' ? focusPart : null,
          teamKind,
          teamMembers: teamKind === 'team' ? memberNames : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? '세션 생성 실패');
      rememberSession({
        id: data.id,
        personaName: leaderName,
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

  return (
    <main className="flex-1 px-4 py-8 bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50">
      <div className="w-full max-w-4xl mx-auto">
        {/* 상단 헤더 — 마스코트 + 타이틀 (중앙 정렬, 크게) */}
        <header className="text-center mb-8 fade-in">
          <div className="flex justify-center mb-4 wiggle">
            <FriendFace mood="sharp" size={140} />
          </div>
          <h1 className="font-display text-4xl sm:text-5xl text-stone-800 mb-2">
            잘난척 까칠한 친구
          </h1>
          <p className="text-base text-stone-600">
            나랑 주장 글쓰기 해볼래? 😏
          </p>
        </header>

        {/* 새 글쓰기 — progressive disclosure 폼 */}
        <form
          onSubmit={handleStart}
          className="bg-white rounded-3xl shadow-md border-2 border-amber-100 px-5 sm:px-8 py-8 mb-5 fade-in"
        >
          <div className="flex items-center justify-between mb-1">
            <h2 className="font-display text-3xl text-stone-800 flex items-center gap-2">
              ✏️ 새 글쓰기
            </h2>
            {(mode !== null || teamKind !== null || topic.length > 0) && (
              <button
                type="button"
                onClick={resetAll}
                className="text-sm text-stone-400 hover:text-stone-600"
              >
                처음부터 ↻
              </button>
            )}
          </div>
          <p className="text-sm text-stone-500 mb-6">
            아래로 내려가면서 하나씩 골라줘
          </p>

          {/* 섹션 1 — 모드 */}
          <FormSection label="오늘 뭐 연습할 거야?" active={true}>
            <div className="grid grid-cols-2 gap-3">
              <ChoiceCard
                emoji="✍️"
                title="전체 글쓰기"
                desc="서론·본론·결론 다"
                selected={mode === 'full'}
                onClick={() => handleModeChange('full')}
              />
              <ChoiceCard
                emoji="🎯"
                title="골라서 연습"
                desc="한 부분만 집중"
                selected={mode === 'focused'}
                onClick={() => handleModeChange('focused')}
              />
            </div>
          </FormSection>

          {/* 섹션 2 — focus (focused 모드만) */}
          {mode === 'focused' && (
            <FormSection label="어디 연습할 거야?" active={status.modeDone}>
              <div className="grid grid-cols-3 gap-2">
                {(['intro', 'body', 'conclusion'] as const).map((f) => (
                  <ChoiceCard
                    key={f}
                    emoji={f === 'intro' ? '🟡' : f === 'body' ? '🟠' : '🔴'}
                    title={f === 'intro' ? '서론' : f === 'body' ? '본론' : '결론'}
                    selected={focusPart === f}
                    onClick={() => setFocusPart(f)}
                    compact
                  />
                ))}
              </div>
            </FormSection>
          )}

          {/* 섹션 3 — 팀 종류 */}
          <FormSection
            label="혼자 쓸 거야, 친구들이랑이야?"
            active={status.modeDone && status.focusDone}
          >
            <div className="grid grid-cols-2 gap-3">
              <ChoiceCard
                emoji="😊"
                title="혼자"
                desc="나 한 명"
                selected={teamKind === 'solo'}
                onClick={() => handleTeamKindChange('solo')}
              />
              <ChoiceCard
                emoji="👥"
                title="친구들이랑"
                desc="팀 만들기"
                selected={teamKind === 'team'}
                onClick={() => handleTeamKindChange('team')}
              />
            </div>
          </FormSection>

          {/* 섹션 4 — 누가 쓸 거야 (팀모드: 친구들 평등 등록, 팀장 개념 없음) */}
          <FormSection
            label={teamKind === 'team' ? '누가누가 함께 쓸 거야?' : '너 누구야?'}
            active={status.teamDone}
          >
            <PersonRow
              label={teamKind === 'team' ? '친구 1' : '나'}
              slot={leader}
              onChange={setLeader}
              activeMembers={activeMembers}
              excludeMemberIds={members
                .filter(
                  (m): m is Extract<PersonSlot, { kind: 'existing' }> =>
                    m.kind === 'existing'
                )
                .map((m) => m.memberId)}
              showGradePicker={true}
            />

            {teamKind === 'team' && (
              <div className="mt-3 space-y-3">
                {members.map((m, idx) => (
                  <PersonRow
                    key={idx}
                    label={`친구 ${idx + 2}`}
                    slot={m}
                    onChange={(next) =>
                      setMembers((prev) =>
                        prev.map((p, i) => (i === idx ? next : p))
                      )
                    }
                    onRemove={() =>
                      setMembers((prev) => prev.filter((_, i) => i !== idx))
                    }
                    activeMembers={activeMembers}
                    excludeMemberIds={[
                      ...(leader.kind === 'existing' ? [leader.memberId] : []),
                      ...members
                        .filter(
                          (s, i): s is Extract<PersonSlot, { kind: 'existing' }> =>
                            i !== idx && s.kind === 'existing'
                        )
                        .map((s) => s.memberId),
                    ]}
                    showGradePicker={false}
                    defaultGrade={leaderGrade}
                  />
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setMembers((prev) => [...prev, { kind: 'empty' }])
                  }
                  className="text-base text-amber-600 font-bold hover:text-amber-700"
                >
                  + 친구 더 추가
                </button>
                <p className="text-xs text-stone-500">
                  💡 한 명이 먼저 글쓰기를 시작해도 돼. 문단별로 친구가 직접 도전!
                </p>
              </div>
            )}
          </FormSection>

          {/* 섹션 5 — 주제 */}
          <FormSection label="오늘 쓸 주제는 뭐야?" active={status.whoDone}>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="예: 어린이는 매일 책을 읽어야 한다"
              maxLength={80}
              spellCheck={false}
              autoCorrect="off"
              className="w-full rounded-2xl border-2 border-stone-200 px-5 py-4 text-lg focus:outline-none focus:border-amber-400 focus:ring-4 focus:ring-amber-100"
            />
          </FormSection>

          {/* 제출 버튼 */}
          <div className="mt-8 flex justify-end">
            <button
              type="submit"
              disabled={submitting || !canStart}
              className="rounded-2xl bg-amber-500 hover:bg-amber-600 disabled:bg-stone-300 disabled:cursor-not-allowed text-white font-bold px-9 py-4 text-lg shadow-lg hover:shadow-xl transition hover:scale-[1.02]"
            >
              {submitting ? '시작 중...' : '🚀 시작하기'}
            </button>
          </div>
        </form>

        {/* 최근 세션 */}
        {recentSessions.length > 0 && (
          <section className="bg-white rounded-3xl shadow-md border-2 border-sky-100 px-4 sm:px-5 py-5 mb-5 fade-in">
            <h3 className="text-sm font-bold text-stone-500 uppercase tracking-wide mb-3">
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
          </section>
        )}

        {error && (
          <div className="rounded-2xl bg-rose-50 border-2 border-rose-200 px-4 py-3 text-sm text-rose-700 font-bold pop-in">
            ⚠️ {error}
          </div>
        )}

        {/* 이어서 쓰기 — 하단 (읽기 쉬운 텍스트 버튼) */}
        <div className="text-center mt-8">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setResumeId('');
              setResumeModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-2xl border-2 border-sky-200 bg-white hover:bg-sky-50 hover:border-sky-400 text-sky-700 font-bold text-base px-5 py-2.5 transition"
          >
            📂 이전 글 이어서 쓰기
          </button>
        </div>

        <footer className="text-center text-xs text-stone-400 mt-4">
          ICCE 2026 prototype · LC paradigm grounded in 2022 Korean National Curriculum
        </footer>
      </div>

      {/* 이어쓰기 모달 */}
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

// ─── 폼 섹션 (progressive disclosure) ───
function FormSection({
  label,
  active,
  children,
}: {
  label: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`mt-7 pt-7 border-t border-stone-100 first:border-t-0 first:pt-0 first:mt-0 transition-opacity ${
        active ? 'opacity-100' : 'opacity-40 pointer-events-none select-none'
      }`}
    >
      <p className="text-lg font-bold text-stone-700 mb-4">{label}</p>
      {children}
    </div>
  );
}

// ─── 선택 카드 (모드/포커스/팀 종류 공용) ───
function ChoiceCard({
  emoji,
  title,
  desc,
  selected,
  onClick,
  compact = false,
}: {
  emoji: string;
  title: string;
  desc?: string;
  selected: boolean;
  onClick: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-2xl border-2 ${
        compact ? 'p-4' : 'p-7'
      } text-center transition hover:scale-[1.02] ${
        selected
          ? 'bg-amber-50 border-amber-400 shadow-md'
          : 'bg-white border-stone-200 hover:border-amber-300 hover:bg-amber-50/40'
      }`}
    >
      <div className={compact ? 'text-4xl mb-2' : 'text-6xl mb-3'}>{emoji}</div>
      <div className={`font-bold text-stone-800 ${compact ? 'text-base' : 'text-xl'}`}>
        {title}
      </div>
      {desc && !compact && (
        <div className="text-sm text-stone-500 mt-1.5">{desc}</div>
      )}
    </button>
  );
}

// ─── 사람 선택 (팀장/팀원/혼자 공용) ───
function PersonRow({
  label,
  slot,
  onChange,
  onRemove,
  activeMembers,
  excludeMemberIds,
  showGradePicker,
  defaultGrade = 5,
}: {
  label: string;
  slot: PersonSlot;
  onChange: (next: PersonSlot) => void;
  onRemove?: () => void;
  activeMembers: ActiveMember[];
  excludeMemberIds: string[];
  showGradePicker: boolean;
  defaultGrade?: number;
}) {
  const available = activeMembers.filter(
    (m) => !excludeMemberIds.includes(m.memberId)
  );

  function handleSelectChange(value: string) {
    if (value === '') {
      onChange({ kind: 'empty' });
    } else if (value === '__new__') {
      onChange({ kind: 'new', name: '', grade: defaultGrade });
    } else {
      const m = activeMembers.find((mm) => mm.memberId === value);
      if (m) {
        onChange({
          kind: 'existing',
          memberId: m.memberId,
          displayName: m.displayName,
          grade: m.grade,
        });
      }
    }
  }

  const selectedValue =
    slot.kind === 'existing'
      ? slot.memberId
      : slot.kind === 'new'
        ? '__new__'
        : '';

  return (
    <div className="rounded-2xl border-2 border-stone-200 bg-stone-50/60 p-4">
      <div className="flex items-center gap-2 mb-3">
        <span className="text-base font-bold text-stone-700">{label}</span>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            className="ml-auto text-sm text-stone-400 hover:text-rose-600"
            aria-label="삭제"
          >
            ✕
          </button>
        )}
      </div>
      <select
        value={selectedValue}
        onChange={(e) => handleSelectChange(e.target.value)}
        className="w-full rounded-xl border-2 border-stone-200 bg-white px-4 py-3 text-lg focus:outline-none focus:border-amber-400"
      >
        <option value="">— 골라줘 —</option>
        {available.map((m) => (
          <option key={m.memberId} value={m.memberId}>
            {m.realName}
            {m.nickname && m.nickname !== m.realName ? ` (${m.nickname})` : ''} ·{' '}
            {m.grade}학년
          </option>
        ))}
        <option value="__new__">✏️ 처음 보는 친구</option>
      </select>

      {slot.kind === 'new' && (
        <div className="mt-3 space-y-2 rounded-xl bg-white border border-stone-200 p-3">
          <input
            type="text"
            value={slot.name}
            onChange={(e) => onChange({ ...slot, name: e.target.value })}
            placeholder="이름 또는 별명"
            maxLength={20}
            className="w-full rounded-xl border-2 border-stone-200 px-4 py-3 text-base focus:outline-none focus:border-amber-400"
            autoFocus
          />
          {showGradePicker && (
            <div className="grid grid-cols-3 gap-2">
              {[4, 5, 6].map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => onChange({ ...slot, grade: g })}
                  className={`py-2.5 rounded-xl text-base font-bold border-2 transition ${
                    slot.grade === g
                      ? 'bg-amber-400 border-amber-500 text-white shadow-sm'
                      : 'bg-white border-stone-200 text-stone-600 hover:border-amber-300'
                  }`}
                >
                  {g}학년
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {slot.kind === 'existing' && (
        <div className="mt-3 text-sm text-emerald-600 font-bold">
          ✓ {slot.displayName} · {slot.grade}학년
        </div>
      )}
    </div>
  );
}
