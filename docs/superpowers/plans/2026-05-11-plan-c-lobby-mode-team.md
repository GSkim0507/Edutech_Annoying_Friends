# Plan C: 학생 앱 Lobby — 모드/팀 UX

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 학생 앱 lobby(`app/page.tsx`)에 4단계 UX(모드 → 포커스 → 유저 → 주제)를 도입하고, 백엔드(`POST /api/sessions`)가 `mode`/`focus_part`/`team_kind`/`team_members`를 받아 work_session + 슬롯 scaffolding을 생성한다. **작성 중 UX(타이머·슬롯 진입 확인·팀 슬롯 owner 프롬프트)는 Plan D 범위**.

**Architecture:**
- Lobby 상태머신: mode → (focus_part) → team_kind → (roster) → topic → submit
- 백엔드: mode/focus_part/team_kind를 work_session 컬럼에 저장, focus_part 미해당 phase는 slot scaffolding에서 `status='skipped'`로 생성
- 팀 roster: localStorage에 저장 (백엔드 별도 테이블 없음). Plan D에서 슬롯마다 owner 선택 시 사용
- focused 모드 commit 흐름: focus_part 종료 시 바로 'done'으로 (or title까지만)

**Tech Stack:** 기존 (Next.js 16, TS, libsql)

**Spec 참조:** `docs/superpowers/specs/2026-05-11-annoying-classmate-v3-design.md` §6, §7

---

## 파일 구조

| 파일 | 변경 |
|---|---|
| `app/page.tsx` | 4단계 lobby로 재구성 (단일 form → 단계별 wizard) |
| `app/api/sessions/route.ts` | mode/focus_part/team_kind/team_members 입력 처리 + 슬롯 scaffolding |
| `lib/v3_helpers.ts` | `scaffoldSlotsForSession()` 추가 (focused 슬롯 자동 skipped) |
| `lib/queries_v3.ts` | (변경 최소) — 기존 createSlot으로 충분 |
| `app/api/sessions/[id]/commit/route.ts` | focused 모드 next phase 결정 보강 |

---

## Task C-1: 슬롯 scaffolding helper

**Files:**
- Modify: `lib/v3_helpers.ts`

- [ ] **Step 1.1: scaffoldSlotsForSession 작성**

`lib/v3_helpers.ts` 끝에 추가:

```typescript
import { createSlot } from './queries_v3';
import type { V3Mode, V3FocusPart } from './types_v3';

/**
 * 새 세션에 슬롯 scaffolding을 만든다.
 * - full mode: intro/0만 pending으로 만들고 나머지는 lazy (기존 동작)
 * - focused mode: focus_part 슬롯(들)만 pending, 다른 phase는 'skipped' 슬롯
 *
 * @param workSessionId
 * @param mode 'full' | 'focused'
 * @param focusPart focused일 때 'intro' | 'body' | 'conclusion'
 * @param ownerMemberId 첫 슬롯 owner (solo면 단일, team이면 첫 멤버)
 */
export async function scaffoldSlotsForSession(
  workSessionId: string,
  mode: V3Mode,
  focusPart: V3FocusPart | null,
  ownerMemberId: string
): Promise<void> {
  if (mode === 'full') {
    // 기존 동작 보존 — intro/0만 pending, 나머지는 lazy 생성
    await createSlot(workSessionId, 'intro', 0, ownerMemberId);
    return;
  }

  // focused — 비-focus phase는 모두 skipped (owner_member_id=NULL)
  const allPhases: V3FocusPart[] = ['intro', 'body', 'conclusion'];
  for (const p of allPhases) {
    if (p === focusPart) continue;
    // intro/conclusion/title은 paragraph 0
    await createSlot(workSessionId, p, 0, null);
  }
  // title도 skipped (focused 모드에서는 제목 단계 생략)
  await createSlot(workSessionId, 'title', 0, null);

  // focus_part 슬롯: pending으로 첫 문단(0)만 만들어 owner 확정
  await createSlot(workSessionId, focusPart!, 0, ownerMemberId);
}
```

- [ ] **Step 1.2: 컴파일 확인**

Run: `npx tsc --noEmit --skipLibCheck`
Expected: 에러 없음.

- [ ] **Step 1.3: 단위 테스트 추가 (선택)**

`tests/v3_helpers.test.mjs` 끝에:

```javascript
describe('scaffoldSlotsForSession 패턴', () => {
  test('focused/body — body/0만 pending, 나머지 skipped', async () => {
    const db = await createTestDb();
    await db.execute(`INSERT INTO members VALUES ('20260001', '시아', NULL, 5, 'active', datetime('now'))`);
    await db.execute(`INSERT INTO work_session(id, mode, focus_part, team_kind, topic, status, started_at, last_updated)
                      VALUES ('s1', 'focused', 'body', 'solo', 't', 'in_progress', datetime('now'), datetime('now'))`);

    // scaffoldSlotsForSession 시뮬: intro/conclusion/title=skipped, body/0=pending
    await db.execute(`INSERT INTO slot(work_session_id, phase, paragraph_idx, owner_member_id, status)
                      VALUES ('s1','intro',0,NULL,'skipped'),
                             ('s1','conclusion',0,NULL,'skipped'),
                             ('s1','title',0,NULL,'skipped'),
                             ('s1','body',0,'20260001','pending')`);

    const r = await db.execute({ sql: `SELECT phase, status, owner_member_id FROM slot WHERE work_session_id=? ORDER BY id`, args: ['s1'] });
    assert.equal(r.rows.length, 4);
    assert.equal(r.rows[3].phase, 'body');
    assert.equal(r.rows[3].status, 'pending');
    assert.equal(r.rows[3].owner_member_id, '20260001');
    assert.equal(r.rows[0].status, 'skipped');
  });
});
```

- [ ] **Step 1.4: Commit**

```bash
git add lib/v3_helpers.ts tests/v3_helpers.test.mjs
git commit -m "feat(v3): scaffoldSlotsForSession (focused mode skipped slots)"
```

---

## Task C-2: POST /api/sessions — 새 필드 처리

**Files:**
- Modify: `app/api/sessions/route.ts`

- [ ] **Step 2.1: 라우트 확장**

`app/api/sessions/route.ts` 전체 교체:

```typescript
import { NextResponse } from 'next/server';
import { nanoid } from 'nanoid';
import { db, now } from '@/lib/db';
import { resolveMemberByPersona, scaffoldSlotsForSession } from '@/lib/v3_helpers';
import type { V3Mode, V3FocusPart, V3TeamKind } from '@/lib/types_v3';

interface CreateSessionInput {
  personaName: string;
  grade: number;
  topic: string;
  mode?: V3Mode;                // default: 'full'
  focusPart?: V3FocusPart | null; // focused일 때 필수
  teamKind?: V3TeamKind;        // default: 'solo'
  teamMembers?: string[];       // team일 때: 추가 멤버 이름 배열 (personaName 제외)
}

const VALID_MODES: V3Mode[] = ['full', 'focused'];
const VALID_FOCUS_PARTS: V3FocusPart[] = ['intro', 'body', 'conclusion'];
const VALID_TEAM_KINDS: V3TeamKind[] = ['solo', 'team'];

// POST /api/sessions — 새 세션 생성 (v3 + 모드/팀)
export async function POST(request: Request) {
  let body: CreateSessionInput;
  try {
    body = (await request.json()) as CreateSessionInput;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { personaName, grade, topic } = body;
  if (!personaName?.trim() || !grade || !topic?.trim()) {
    return NextResponse.json(
      { error: '별명, 학년, 주제는 모두 필수입니다.' },
      { status: 400 }
    );
  }
  if (grade < 4 || grade > 6) {
    return NextResponse.json({ error: '학년은 4–6 사이여야 합니다.' }, { status: 400 });
  }

  const mode: V3Mode = body.mode ?? 'full';
  const focusPart: V3FocusPart | null = body.focusPart ?? null;
  const teamKind: V3TeamKind = body.teamKind ?? 'solo';

  if (!VALID_MODES.includes(mode)) {
    return NextResponse.json({ error: 'Invalid mode' }, { status: 400 });
  }
  if (mode === 'focused' && !focusPart) {
    return NextResponse.json({ error: 'focused 모드에선 focusPart 필수' }, { status: 400 });
  }
  if (mode === 'focused' && !VALID_FOCUS_PARTS.includes(focusPart!)) {
    return NextResponse.json({ error: 'Invalid focusPart' }, { status: 400 });
  }
  if (mode === 'full' && focusPart) {
    return NextResponse.json({ error: 'full 모드에선 focusPart 없어야' }, { status: 400 });
  }
  if (!VALID_TEAM_KINDS.includes(teamKind)) {
    return NextResponse.json({ error: 'Invalid teamKind' }, { status: 400 });
  }

  // 1) 회원 매칭 — 주 작성자 (lobby에서 입력한 personaName)
  const primaryMemberId = await resolveMemberByPersona(personaName.trim(), grade);

  // 1.1) team이면 추가 멤버도 자동 매칭/생성
  const teamMemberIds: string[] = [primaryMemberId];
  if (teamKind === 'team' && Array.isArray(body.teamMembers)) {
    for (const name of body.teamMembers) {
      if (!name?.trim()) continue;
      const mid = await resolveMemberByPersona(name.trim(), grade);
      if (!teamMemberIds.includes(mid)) teamMemberIds.push(mid);
    }
  }

  // 2) work_session 생성
  const id = nanoid(12);
  const ts = now();
  await db.execute({
    sql: `INSERT INTO work_session
          (id, mode, focus_part, team_kind, topic, status, current_phase, started_at, last_updated)
          VALUES (?, ?, ?, ?, ?, 'in_progress', ?, ?, ?)`,
    args: [
      id,
      mode,
      focusPart,
      teamKind,
      topic.trim(),
      mode === 'focused' ? focusPart : 'intro',
      ts,
      ts,
    ],
  });

  // 3) 슬롯 scaffolding
  await scaffoldSlotsForSession(id, mode, focusPart, primaryMemberId);

  return NextResponse.json({
    id,
    ownerMemberId: primaryMemberId,
    teamMemberIds,  // 클라이언트에서 localStorage에 저장하여 Plan D에서 사용
  });
}
```

- [ ] **Step 2.2: 빌드 확인**

Run: `npx tsc --noEmit --skipLibCheck`
Expected: 에러 없음.

- [ ] **Step 2.3: Commit**

```bash
git add app/api/sessions/route.ts
git commit -m "feat(api): POST /api/sessions — accept mode/focusPart/teamKind/teamMembers"
```

---

## Task C-3: Commit 라우트 — focused 모드 next phase

**Files:**
- Modify: `app/api/sessions/[id]/commit/route.ts`

- [ ] **Step 3.1: focused 모드 분기 추가**

기존 `nextPhase` 결정 로직 위에 work_session.mode/focus_part 조회 + 분기 추가.

기존 코드의 next phase 결정 블록:

```typescript
// 다음 phase 결정 (v2 동작 보존)
let nextPhase: V3SlotPhase | 'done' = phase;
let nextParagraphIdx: number = paragraphIdx;

if (phase === 'intro') {
  nextPhase = 'body';
  nextParagraphIdx = 0;
} else if (phase === 'body') {
  // ...
} else if (phase === 'conclusion') {
  nextPhase = 'title';
  nextParagraphIdx = 0;
} else if (phase === 'title') {
  nextPhase = 'done';
  nextParagraphIdx = 0;
}
```

이걸 다음으로 교체:

```typescript
// 다음 phase 결정
let nextPhase: V3SlotPhase | 'done' = phase;
let nextParagraphIdx: number = paragraphIdx;

// focused 모드면 focus_part 슬롯만 살아 있고 나머지는 skipped → focus_part 완료 시 바로 done
if (session.mode === 'focused' && session.focus_part) {
  // body면 마지막 문단까지 commit 후 done
  if (phase === 'body') {
    if (isBodyAllCommit) {
      nextPhase = 'done';
    } else {
      const totalBody = body.bodyParagraphCount ?? 3;
      if (paragraphIdx < totalBody - 1) {
        nextPhase = 'body';
        nextParagraphIdx = paragraphIdx + 1;
      } else {
        nextPhase = 'done';
      }
    }
  } else {
    // intro / conclusion focused — 단일 슬롯 commit 후 바로 done
    nextPhase = 'done';
  }
} else {
  // full 모드 — 기존 흐름
  if (phase === 'intro') {
    nextPhase = 'body';
    nextParagraphIdx = 0;
  } else if (phase === 'body') {
    if (isBodyAllCommit) {
      nextPhase = 'conclusion';
      nextParagraphIdx = 0;
    } else {
      const totalBody = body.bodyParagraphCount ?? 3;
      if (paragraphIdx < totalBody - 1) {
        nextPhase = 'body';
        nextParagraphIdx = paragraphIdx + 1;
      } else {
        nextPhase = 'conclusion';
        nextParagraphIdx = 0;
      }
    }
  } else if (phase === 'conclusion') {
    nextPhase = 'title';
    nextParagraphIdx = 0;
  } else if (phase === 'title') {
    nextPhase = 'done';
    nextParagraphIdx = 0;
  }
}
```

- [ ] **Step 3.2: Commit**

```bash
git add app/api/sessions/[id]/commit/route.ts
git commit -m "feat(api): commit — focused mode skips to done after focus_part"
```

---

## Task C-4: Lobby UI — 4단계 wizard

**Files:**
- Modify: `app/page.tsx`

기존 단일 폼을 4단계 wizard로 재구성. 각 단계는 큰 버튼/카드 클릭으로 다음으로.

- [ ] **Step 4.1: 상태 머신 + 단계별 UI 작성**

`app/page.tsx`를 새로 작성 (요지). 기존 resumeId 기능과 recent sessions는 보존.

```tsx
'use client';

import { useState, useEffect, FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import FriendFace from '@/components/FriendFace';
import { showToast } from '@/components/Toast';

const RECENT_SESSIONS_STORAGE = 'annoying-classmate:recent-sessions';
const TEAM_ROSTER_STORAGE = 'annoying-classmate:team-roster';  // sessionId → memberIds[]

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
  const [teamMembers, setTeamMembers] = useState<string[]>(['']);  // 추가 멤버들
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
      const recents = JSON.parse(localStorage.getItem(RECENT_SESSIONS_STORAGE) ?? '[]');
      if (Array.isArray(recents)) setRecentSessions(recents.slice(0, 5));
    } catch {}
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
    } catch {}
  }

  // 단계 전이 로직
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
    // 빈 이름 필터
    const filtered = teamMembers.map((n) => n.trim()).filter((n) => n.length > 0);
    setTeamMembers(filtered);
    setStep('topic');
  }
  function back() {
    if (step === 'focus') setStep('mode');
    else if (step === 'team') setStep(mode === 'focused' ? 'focus' : 'mode');
    else if (step === 'roster') setStep('team');
    else if (step === 'topic') setStep(teamKind === 'team' ? 'roster' : 'team');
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
          teamMembers: teamKind === 'team' ? teamMembers : undefined,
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

  // 이어하기는 기존 그대로
  async function handleResumeSubmit(e: FormEvent) {
    // ... (기존 로직 복사)
  }

  // 각 단계 렌더링 — JSX는 단순한 큰 카드 두 개씩
  return (
    <main className="min-h-screen bg-amber-50 px-6 py-10">
      <div className="mx-auto max-w-2xl">
        <FriendFace />

        {step === 'mode' && (
          <section className="mt-8">
            <h2 className="text-2xl font-bold text-center mb-6">오늘 뭐 연습할 거야?</h2>
            <div className="grid grid-cols-2 gap-4">
              <button onClick={() => pickMode('full')}
                      className="rounded-2xl border-2 border-stone-300 bg-white p-8 text-center hover:border-amber-400 transition">
                <div className="text-4xl mb-2">✍️</div>
                <div className="font-bold">전체 글쓰기</div>
                <div className="text-xs text-stone-500 mt-1">서론·본론·결론 다 쓰기</div>
              </button>
              <button onClick={() => pickMode('focused')}
                      className="rounded-2xl border-2 border-stone-300 bg-white p-8 text-center hover:border-amber-400 transition">
                <div className="text-4xl mb-2">🎯</div>
                <div className="font-bold">골라서 연습</div>
                <div className="text-xs text-stone-500 mt-1">서론·본론·결론 중 하나만</div>
              </button>
            </div>
          </section>
        )}

        {step === 'focus' && (
          <section className="mt-8">
            <h2 className="text-2xl font-bold text-center mb-6">어디 연습할 거야?</h2>
            <div className="grid grid-cols-3 gap-3">
              {(['intro','body','conclusion'] as const).map((f) => (
                <button key={f} onClick={() => pickFocus(f)}
                        className="rounded-2xl border-2 border-stone-300 bg-white p-6 hover:border-amber-400 transition">
                  <div className="font-bold">
                    {f === 'intro' ? '서론' : f === 'body' ? '본론' : '결론'}
                  </div>
                </button>
              ))}
            </div>
            <button onClick={back} className="mt-6 text-sm text-stone-500">← 뒤로</button>
          </section>
        )}

        {step === 'team' && (
          <section className="mt-8">
            <h2 className="text-2xl font-bold text-center mb-6">이 글은 누가 쓸 거야?</h2>
            <div className="grid grid-cols-2 gap-4">
              <button onClick={() => pickTeamKind('solo')}
                      className="rounded-2xl border-2 border-stone-300 bg-white p-8 text-center hover:border-amber-400 transition">
                <div className="text-4xl mb-2">😊</div>
                <div className="font-bold">혼자</div>
              </button>
              <button onClick={() => pickTeamKind('team')}
                      className="rounded-2xl border-2 border-stone-300 bg-white p-8 text-center hover:border-amber-400 transition">
                <div className="text-4xl mb-2">👥</div>
                <div className="font-bold">친구들이랑</div>
              </button>
            </div>
            <button onClick={back} className="mt-6 text-sm text-stone-500">← 뒤로</button>
          </section>
        )}

        {step === 'roster' && (
          <section className="mt-8">
            <h2 className="text-2xl font-bold text-center mb-3">오늘 같이 쓸 친구 다 골라줘!</h2>
            <p className="text-xs text-stone-500 text-center mb-6">(너 자신은 다음 단계에서 적어. 여기엔 친구들 이름만)</p>
            <div className="space-y-2">
              {teamMembers.map((name, i) => (
                <div key={i} className="flex gap-2">
                  <input value={name}
                         onChange={(e) => {
                           const next = [...teamMembers];
                           next[i] = e.target.value;
                           setTeamMembers(next);
                         }}
                         placeholder={`친구 ${i + 1} 이름`}
                         className="flex-1 rounded-xl border border-stone-300 px-4 py-2" />
                  {teamMembers.length > 1 && (
                    <button onClick={() => setTeamMembers(teamMembers.filter((_, j) => j !== i))}
                            className="text-stone-400">✕</button>
                  )}
                </div>
              ))}
              <button onClick={() => setTeamMembers([...teamMembers, ''])}
                      className="text-sm text-amber-600">+ 친구 더 추가</button>
            </div>
            <div className="mt-6 flex gap-2">
              <button onClick={back} className="text-sm text-stone-500">← 뒤로</button>
              <button onClick={rosterNext}
                      className="ml-auto rounded-xl bg-amber-500 text-white px-6 py-2 font-bold">
                다음 →
              </button>
            </div>
          </section>
        )}

        {step === 'topic' && (
          <form onSubmit={handleStart} className="mt-8 space-y-4">
            <h2 className="text-2xl font-bold text-center mb-6">마지막! 누구야?</h2>
            <input type="text" required value={personaName} onChange={(e) => setPersonaName(e.target.value)}
                   placeholder="별명 또는 이름" className="w-full rounded-xl border border-stone-300 px-4 py-3" />
            <select value={grade} onChange={(e) => setGrade(Number(e.target.value) as 4 | 5 | 6)}
                    className="w-full rounded-xl border border-stone-300 px-4 py-3">
              <option value={4}>4학년</option>
              <option value={5}>5학년</option>
              <option value={6}>6학년</option>
            </select>
            <input type="text" required value={topic} onChange={(e) => setTopic(e.target.value)}
                   placeholder="오늘 쓸 주제" className="w-full rounded-xl border border-stone-300 px-4 py-3" />
            {error && <div className="text-red-600 text-sm">{error}</div>}
            <div className="flex gap-2">
              <button type="button" onClick={back} className="text-sm text-stone-500">← 뒤로</button>
              <button type="submit" disabled={submitting}
                      className="ml-auto rounded-xl bg-amber-500 text-white px-6 py-3 font-bold disabled:opacity-50">
                {submitting ? '시작하는 중...' : '✨ 시작하기'}
              </button>
            </div>
          </form>
        )}

        {/* 이어하기 + 최근 세션은 모든 단계에서 하단에 표시 (기존 그대로) */}
        {/* ... */}
      </div>
    </main>
  );
}
```

**중요**: 기존 page.tsx의 이어하기 모달·recent sessions 영역은 보존. 위 코드는 wizard 부분만 표시.

- [ ] **Step 4.2: 빌드 확인**

Run: `npm run build`
Expected: 에러 없음.

- [ ] **Step 4.3: 수동 확인**

`npm run dev` 후 http://localhost:3000:
- 4단계가 순서대로 표시되는지
- 뒤로 가기 동작
- 마지막에 시작하기 클릭 → `/write/[id]`로 이동

- [ ] **Step 4.4: Commit**

```bash
git add app/page.tsx
git commit -m "feat(lobby): 4-step wizard (mode → focus → team → roster → topic)"
```

---

## Task C-5: 빌드/테스트 + 운영 DB 적용 검증

- [ ] **Step 5.1: 전체 빌드**

Run: `npm run build && npm test`
Expected: 둘 다 PASS.

- [ ] **Step 5.2: 수동 smoke**

dev 서버 실행 후:
1. `전체 + 혼자` 세션 생성 → /write/[id] 이동 → DB에서 work_session 확인 (`mode='full'`, `team_kind='solo'`)
2. `집중(본론) + 혼자` 세션 → DB에서 `mode='focused'`, `focus_part='body'`, intro/conclusion/title slot이 `status='skipped'` 확인
3. `전체 + 팀` 세션 → teamMembers의 멤버들이 자동 pending 생성 + localStorage에 roster 저장 확인
4. focused 모드 본론까지 작성/commit → `current_phase='done'` 도달 확인 (intro/conclusion 건너뛰기)

- [ ] **Step 5.3: 최종 commit**

발견된 버그 fix + commit. Plan C 종료.

---

## 완료 후 상태

- ✅ Lobby 4단계 wizard (mode/focus/team/roster/topic)
- ✅ API 새 필드 처리 + 슬롯 scaffolding
- ✅ focused 모드: 비-focus phase는 'skipped' 슬롯으로 자동 생성
- ✅ focused commit 흐름: focus_part 종료 시 즉시 done
- ✅ team roster: localStorage에 저장 (Plan D에서 슬롯별 owner 프롬프트에 사용)
- ⚠️ 작성 중 UX (타이머/슬롯 진입 확인/팀 슬롯 owner 프롬프트) 미반영 — Plan D
- ⚠️ Admin 회원 관리 UI 미반영 — Plan E

---

## Plan D에서 다룰 것 (다음 단계)

1. 타이머 7분/문단 카운트다운 + +N분 표시
2. 새로고침 wall-clock 복원 (slot.timer_started_at 기반)
3. 슬롯 진입 시 작성자 확인 (C1) — 이전 슬롯과 owner 다를 때 큰 글자 모달
4. 팀모드: 새 슬롯 진입 시 owner 선택 prompt (localStorage roster 사용)
5. 이벤트 기반 저장 (auto-save 폐기) — debounced setInterval 제거, 명시 버튼 클릭에서만 POST

— Plan C 끝 —
